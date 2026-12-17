export interface InkKey {
  upArrow: boolean;
  downArrow: boolean;
  leftArrow: boolean;
  rightArrow: boolean;
  pageDown: boolean;
  pageUp: boolean;
  home: boolean;
  end: boolean;
  return: boolean;
  escape: boolean;
  ctrl: boolean;
  shift: boolean;
  tab: boolean;
  backspace: boolean;
  delete: boolean;
  meta: boolean;
  super?: boolean;
}

export interface NormalizedKey {
  /** Canonical token used for the keymap, e.g. `C-x`, `M-x`, `TAB`, `a`. */
  token: string;
  /** Printable text (typed/pasted) or null for non-text keys. */
  printable: string | null;
  /** Multi-character paste (rare via useInput); handled as text insertion. */
  isPaste?: boolean;
}

function specialName(key: InkKey): string | null {
  if (key.upArrow) return 'UP';
  if (key.downArrow) return 'DOWN';
  if (key.leftArrow) return 'LEFT';
  if (key.rightArrow) return 'RIGHT';
  if (key.pageUp) return 'PGUP';
  if (key.pageDown) return 'PGDN';
  if (key.home) return 'HOME';
  if (key.end) return 'END';
  if (key.return) return 'RET';
  if (key.tab) return key.shift ? 'S-TAB' : 'TAB';
  if (key.backspace) return 'BS';
  if (key.delete) return 'DEL';
  if (key.escape) return 'ESC';
  return null;
}

/**
 * Normalize Ink's (input, key) pair into a canonical key token.
 * Examples: `C-x`, `M-x`, `S-LEFT`, `C-SPC`, `TAB`, `S-TAB`, `RET`, `a`, `中`.
 */
export function normalizeKey(input: string, key: InkKey): NormalizedKey {
  const special = specialName(key);
  const ctrl = key.ctrl;
  const meta = key.meta;
  const shift = key.shift;

  if (ctrl || meta) {
    let base = '';
    if (special) {
      base = special;
      if (base === 'TAB' && shift) base = 'TAB';
    } else if (input === ' ' || input === '\x00') {
      base = 'SPC';
    } else if (input.length === 1) {
      base = input.toLowerCase();
    } else if (input.length > 1) {
      base = input;
    }
    if (!base) base = input;
    let prefix = '';
    if (ctrl) prefix += 'C-';
    if (meta) prefix += 'M-';
    if (readyControlToken(prefix, base)) {
      return { token: prefix + base, printable: null };
    }
  }

  if (special) {
    if (shift && !special.startsWith('S-')) {
      return { token: 'S-' + special, printable: null };
    }
    return { token: special, printable: null };
  }

  // Printable text (including multi-codepoint input from paste or IME)
  if (input.length > 0) {
    if (input.length > 1) {
      if (input === '\r' || input === '\n') return { token: 'RET', printable: null };
      return { token: 'TEXT', printable: input, isPaste: true };
    }
    const display = input === '\x7f' ? 'BS' : input;
    if (display === 'BS') return { token: 'BS', printable: null };
    if (input === '\t') return { token: 'TAB', printable: null };
    return { token: shift && /[a-z]/i.test(input) ? input : input, printable: input };
  }
  return { token: '', printable: null };
}

function readyControlToken(prefix: string, base: string): boolean {
  if (!base) return false;
  // Ctrl + non-ASCII should remain printable/ignored; only allow ASCII/latin keys and named keys.
  if (base.length === 1 && base.charCodeAt(0) > 127) return false;
  return true;
}

export function isCtrlToken(token: string, letter: string): boolean {
  return token.toLowerCase() === `c-${letter.toLowerCase()}`;
}

export function isMetaToken(token: string, letter: string): boolean {
  return token.toLowerCase() === `m-${letter.toLowerCase()}`;
}
