import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

export interface JojoMouseEvent {
  type: 'click' | 'move' | 'wheel';
  x: number; // 0-based column
  y: number; // 0-based row
  button?: number;
  delta?: number; // +1 down, -1 up
  shift?: boolean;
  alt?: boolean;
  ctrl?: boolean;
}

export interface InputBridge {
  /** Stream handed to Ink as stdin (keyboard bytes only). */
  stdin: NodeJS.ReadableStream & { isTTY?: boolean; setRawMode?: (mode: boolean) => unknown };
  mouse: EventEmitter;
  enableMouse(): void;
  disableMouse(): void;
  dispose(): void;
}

const ENABLE_MOUSE = '\x1b[?1000h\x1b[?1003h\x1b[?1006h';
const DISABLE_MOUSE = '\x1b[?1006l\x1b[?1003l\x1b[?1000l';

/** Parse one SGR mouse sequence body (`<b;x;y` + terminator). */
export function parseSgrMouse(params: string, final: string): JojoMouseEvent | null {
  const nums = params.split(';').map((n) => Number(n));
  if (nums.length < 3 || nums.some((n) => !Number.isFinite(n))) return null;
  const b = nums[0];
  const x = Math.max(0, nums[1] - 1);
  const y = Math.max(0, nums[2] - 1);
  const shift = (b & 4) !== 0;
  const alt = (b & 8) !== 0;
  const ctrl = (b & 16) !== 0;
  const motion = (b & 32) !== 0;
  const wheel = (b & 64) !== 0;
  const button = b & 3;
  if (wheel) {
    if (final !== 'M') return null;
    // 64 = wheel up, 65 = wheel down
    if (button === 0) return { type: 'wheel', x, y, delta: -1, shift, alt, ctrl };
    if (button === 1) return { type: 'wheel', x, y, delta: 1, shift, alt, ctrl };
    return null;
  }
  if (motion) {
    // Hover move (no button held is encoded as button 3)
    return { type: 'move', x, y, button: button === 3 ? undefined : button, shift, alt, ctrl };
  }
  if (final === 'M' && (button === 0 || button === 1)) {
    // Left click activates, middle click closes the tab under the cursor.
    return { type: 'click', x, y, button, shift, alt, ctrl };
  }
  return null;
}

/**
 * Split a raw stdin chunk into keyboard bytes and mouse events.
 * Keeps partial mouse sequences buffered across chunks.
 */
export class MouseSequenceSplitter {
  private pending = '';
  private mouse: EventEmitter;
  private onFlush?: (unit: string) => void;
  private timer: NodeJS.Timeout | null = null;

  constructor(mouse: EventEmitter, onFlush?: (unit: string) => void) {
    this.mouse = mouse;
    this.onFlush = onFlush;
  }

  private scheduleFlush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      const p = this.pending;
      this.pending = '';
      if (p) this.onFlush?.(p);
    }, 30);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  push(chunk: string): string {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    let buf = this.pending + chunk;
    this.pending = '';
    let out = '';
    let i = 0;
    while (i < buf.length) {
      const rest = buf.slice(i);
      if (rest.startsWith('\x1b[<')) {
        const m = /^\x1b\[<([0-9;]+)([Mm])/.exec(rest);
        if (m) {
          const ev = parseSgrMouse(m[1], m[2]);
          if (ev) this.mouse.emit('mouse', ev);
          i += m[0].length;
          continue;
        }
        // incomplete mouse sequence: buffer it for the next chunk
        if (rest.length < 48) {
          this.pending = rest;
          this.scheduleFlush();
          break;
        }
        // malformed: drop ESC and continue
        i++;
        continue;
      }
      // Fast-skip normal characters until next ESC
      const nextEsc = buf.indexOf('\x1b', i + 1);
      if (nextEsc < 0) {
        out += buf.slice(i);
        break;
      }
      out += buf.slice(i, nextEsc);
      i = nextEsc;
    }
    if (this.pending.length > 64 && !this.pending.startsWith('\x1b[<')) {
      out += this.pending;
      this.pending = '';
    }
    return out;
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pending = '';
  }
}

/**
 * Ink treats any multi-byte chunk that is not an escape sequence as pasted
 * text. Terminals routinely deliver several keypresses in one read (tmux
 * send-keys, fast typing, C-x C-f chords), so we split keyboard input into
 * single key events while keeping escape sequences and bracketed pastes
 * intact.
 */
export class KeyboardChunkSplitter {
  private pending = '';
  private timer: NodeJS.Timeout | null = null;
  private emit: (unit: string) => void;
  private flushDelayMs: number;

  constructor(emit: (unit: string) => void, flushDelayMs = 35) {
    this.emit = emit;
    this.flushDelayMs = flushDelayMs;
  }

  private scheduleFlush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.pending) {
        const out = this.pending;
        this.pending = '';
        this.emit(out);
      }
    }, this.flushDelayMs);
    // do not keep the process alive solely for an escape flush
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  push(chunk: string): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    let buf = this.pending + chunk;
    this.pending = '';
    let i = 0;
    while (i < buf.length) {
      const rest = buf.slice(i);
      // Bracketed paste: keep the whole sequence for Ink's usePaste handler.
      if (rest.startsWith('\x1b[200~')) {
        const end = buf.indexOf('\x1b[201~', i + 6);
        if (end < 0) {
          this.pending = rest;
          this.scheduleFlush();
          return;
        }
        const unit = buf.slice(i, end + 6);
        this.emit(unit);
        i = end + 6;
        continue;
      }
      const cp = rest.codePointAt(0)!;
      const ch = String.fromCodePoint(cp);
      if (ch === '\x1b') {
        // Try to parse a complete escape sequence at the start of rest.
        const parsed = parseEscapeUnit(rest);
        if (parsed === 'pending') {
          this.pending = rest;
          this.scheduleFlush();
          return;
        }
        this.emit(parsed);
        i += parsed.length;
        continue;
      }
      // Single control byte or printable code point
      // Terminals collapse Ctrl+H into 0x08 and Ctrl+/ into 0x1f; rewrite them
      // as Kitty CSI-u sequences so Ink preserves Ctrl and the key identity.
      if (ch === '\x08') {
        this.emit('\x1b[104;5u');
      } else if (ch === '\x1f') {
        this.emit('\x1b[47;5u');
      } else {
        this.emit(ch);
      }
      i += ch.length;
    }
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pending = '';
  }
}

/** Return a complete escape sequence at the start of `s`, or 'pending' if more bytes are needed. */
function parseEscapeUnit(s: string): string | 'pending' {
  if (s.length === 1) return 'pending';
  const second = s[1];
  if (second === '[') {
    // CSI: ESC [ parameters/intermediates final byte 0x40-0x7e
    let idx = 2;
    if (s[idx] === '[') idx++; // legacy ESC[[A
    for (; idx < s.length; idx++) {
      const code = s.charCodeAt(idx);
      if (code >= 0x40 && code <= 0x7e) {
        // xterm modifyOtherKeys / kitty special key forms end with ~ or letter
        return s.slice(0, idx + 1);
      }
      if (code === 0x24 && idx === 3 && '235678'.includes(s[2])) {
        return s.slice(0, idx + 1);
      }
      if ((code >= 0x20 && code <= 0x3f) || (code >= 0x30 && code <= 0x39) || code === 0x3b) continue;
      // malformed; emit ESC alone then let caller process the rest
      return s.slice(0, 1);
    }
    return 'pending';
  }
  if (second === 'O') {
    // SS3: ESC O <final>
    if (s.length < 3) return 'pending';
    return s.slice(0, 3);
  }
  if (second === '\x1b') {
    // Double escape: ESC ESC
    return s.slice(0, 2);
  }
  // Alt/Meta + character (possibly multi-codepoint character)
  const cp = s.codePointAt(1)!;
  const len = cp > 0xffff ? 2 : 1;
  if (s.length < 1 + len) return 'pending';
  return s.slice(0, 1 + len);
}

export function createInputBridge(): InputBridge {
  const mouse = new EventEmitter();
  const pass = new PassThrough() as PassThrough & { isTTY?: boolean; setRawMode?: (mode: boolean) => unknown };
  // Control keys must reach Ink one at a time (two control bytes in one chunk
  // look like a paste to Ink's parser), but consecutive CSI/SS3 escape
  // sequences (arrow keys, function keys) are split back into individual
  // events by Ink's input parser, so we can flush a burst of key repeats in a
  // single write. That avoids holding a key building up a long backlog.
  const queue: string[] = [];
  let pumping = false;
  const isBatchableEscape = (unit: string): boolean =>
    (unit.startsWith('\x1b[') || unit.startsWith('\x1bO')) && !unit.startsWith('\x1b[200~');
  const pump = () => {
    if (pumping) return;
    pumping = true;
    const step = () => {
      const unit = queue.shift();
      if (unit === undefined) {
        pumping = false;
        return;
      }
      let chunk = unit;
      if (isBatchableEscape(unit)) {
        while (queue.length > 0 && isBatchableEscape(queue[0])) {
          chunk += queue.shift()!;
        }
      }
      pass.write(chunk);
      if (queue.length > 0) setImmediate(step);
      else pumping = false;
    };
    setImmediate(step);
  };
  const keys = new KeyboardChunkSplitter((unit) => {
    queue.push(unit);
    pump();
  });
  const splitter = new MouseSequenceSplitter(mouse, (unit) => keys.push(unit));
  pass.isTTY = true;
  let rawMode = false;
  const stdin = process.stdin;
  const origSetRawMode = stdin.isTTY && typeof stdin.setRawMode === 'function' ? stdin.setRawMode.bind(stdin) : null;

  pass.setRawMode = (mode: boolean) => {
    rawMode = mode;
    try {
      if (origSetRawMode) origSetRawMode(mode);
    } catch {
      // ignore terminals without raw mode
    }
    if (mode) stdin.resume();
    return pass;
  };

  const onData = (data: Buffer | string) => {
    const text = typeof data === 'string' ? data : data.toString('utf8');
    const keyboard = splitter.push(text);
    if (keyboard) keys.push(keyboard);
  };

  let disposed = false;
  stdin.on('data', onData);
  // If stdin is not a TTY (piped input), still allow reading input.
  if (!stdin.isTTY) stdin.resume();

  return {
    stdin: pass as unknown as InputBridge['stdin'],
    mouse,
    enableMouse() {
      if (disposed) return;
      try {
        process.stdout.write(ENABLE_MOUSE);
      } catch {
        // ignore
      }
    },
    disableMouse() {
      try {
        process.stdout.write(DISABLE_MOUSE);
      } catch {
        // ignore
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      keys.dispose();
      splitter.dispose();
      queue.length = 0;
      stdin.off('data', onData);
      try {
        if (origSetRawMode && rawMode) origSetRawMode(false);
      } catch {
        // ignore
      }
      this.disableMouse();
      try {
        if (typeof (stdin as NodeJS.ReadStream).pause === 'function') stdin.pause();
      } catch {
        // ignore
      }
      pass.end();
    },
  };
}
