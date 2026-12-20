import {
  parseHeading,
  parsePlanning,
  parseCheckbox,
  parseDate,
  parseSrcBlockBegin,
  isSrcBlockEnd,
  type TodoConfig,
} from '../org.ts';
import { isTableLine, isTableSeparator } from '../table.ts';
import { chars, strWidth } from '../text.ts';
import { THEME, headingColor } from './theme.ts';
import type { Style } from './spans.ts';

export interface StyledChar {
  ch: string;
  style: Style;
}

export interface TokenRange {
  type: 'todo' | 'checkbox' | 'fold' | 'priority';
  start: number; // codepoint index inclusive
  end: number; // codepoint index exclusive
  hint: string;
}

export interface CodeLineInfo {
  kind: 'begin' | 'body' | 'end';
  lang: string;
}

export function computeCodeMap(lines: string[]): Map<number, CodeLineInfo> {
  const map = new Map<number, CodeLineInfo>();
  let inBlock = false;
  let lang = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!inBlock) {
      const begin = parseSrcBlockBegin(line);
      if (begin) {
        lang = begin.lang;
        map.set(i, { kind: 'begin', lang });
        inBlock = true;
      }
    } else {
      if (isSrcBlockEnd(line)) {
        map.set(i, { kind: 'end', lang });
        inBlock = false;
      } else {
        map.set(i, { kind: 'body', lang });
      }
    }
  }
  return map;
}

function codePointIndexAt(line: string, utf16Index: number): number {
  return chars(line.slice(0, utf16Index)).length;
}

function applyRange(charsArr: StyledChar[], start: number, end: number, style: Style): void {
  const s = Math.max(0, start);
  const e = Math.min(charsArr.length, end);
  for (let i = s; i < e; i++) {
    charsArr[i].style = { ...charsArr[i].style, ...style };
  }
}

export function styleEditorLine(
  line: string,
  opts: {
    keywords: string[];
    todoCfg: TodoConfig;
    codeInfo?: CodeLineInfo;
    now: Date;
  },
): { chars: StyledChar[]; tokens: TokenRange[] } {
  const arr = chars(line);
  const styled: StyledChar[] = arr.map((ch) => ({ ch, style: {} }));
  const tokens: TokenRange[] = [];
  if (arr.length === 0) return { chars: styled, tokens };

  // Code blocks
  if (opts.codeInfo) {
    const info = opts.codeInfo;
    if (info.kind === 'begin') {
      const m = /^(\s*)(#\+begin_src)\b(.*)$/i.exec(line);
      if (m) {
        const dirStart = codePointIndexAt(line, m[1].length);
        const dirEnd = codePointIndexAt(line, m[1].length + m[2].length);
        applyRange(styled, dirStart, dirEnd, { color: THEME.codeHeader, bold: true });
        const restOffset = m[1].length + m[2].length;
        const rest = m[3];
        const tokenRe = /\S+/g;
        let tm: RegExpExecArray | null;
        let first = true;
        while ((tm = tokenRe.exec(rest))) {
          const startCp = codePointIndexAt(line, restOffset + tm.index);
          const endCp = startCp + chars(tm[0]).length;
          if (tm[0].startsWith(':')) {
            applyRange(styled, startCp, endCp, { color: THEME.purple });
          } else if (first) {
            applyRange(styled, startCp, endCp, { color: THEME.yellow, bold: true });
            first = false;
          } else {
            applyRange(styled, startCp, endCp, { color: THEME.muted });
          }
        }
      } else {
        applyRange(styled, 0, arr.length, { color: THEME.codeHeader, bold: true });
      }
    } else if (info.kind === 'end') {
      const m = /^(\s*)(#\+end_src)\b/i.exec(line);
      if (m) {
        const dirStart = codePointIndexAt(line, m[1].length);
        const dirEnd = codePointIndexAt(line, m[1].length + m[2].length);
        applyRange(styled, dirStart, dirEnd, { color: THEME.codeHeader, bold: true });
      } else {
        applyRange(styled, 0, arr.length, { color: THEME.codeHeader, bold: true });
      }
    } else {
      applyRange(styled, 0, arr.length, { color: THEME.code });
    }
    return { chars: styled, tokens };
  }

  // Headings
  const info = parseHeading(line, opts.keywords);
  if (info) {
    const color = headingColor(info.level);
    const starMatch = /^(\*+)/.exec(line);
    const starsLen = starMatch ? starMatch[1].length : 0;
    applyRange(styled, 0, starsLen, { color, bold: true });
    let idx = starsLen;
    while (idx < arr.length && /[ \t]/.test(arr[idx])) idx++;
    if (info.todo) {
      const end = idx + info.todo.length;
      const isDone = opts.todoCfg.done.has(info.todo);
      applyRange(styled, idx, end, {
        color: isDone ? THEME.greenDim : THEME.orange,
        bold: true,
        strikethrough: isDone,
      });
      tokens.push({ type: 'todo', start: idx, end, hint: 'Click to cycle TODO' });
      idx = end;
      while (idx < arr.length && /[ \t]/.test(arr[idx])) idx++;
    }
    if (info.priority) {
      const ptext = `[#${info.priority}]`;
      if (arr.slice(idx, idx + ptext.length).join('') === ptext) {
        applyRange(styled, idx, idx + ptext.length, {
          color: info.priority === 'A' ? THEME.red : info.priority === 'B' ? THEME.yellow : THEME.cyan,
          bold: true,
        });
        idx += ptext.length;
        while (idx < arr.length && /[ \t]/.test(arr[idx])) idx++;
      }
    }
    const tagIdx = info.tagText ? line.lastIndexOf(info.tagText) : -1;
    const titleEnd = tagIdx >= 0 ? codePointIndexAt(line, tagIdx) : arr.length;
    // Top-level headings get an extra underline; each outline level has its own hue.
    applyRange(styled, idx, titleEnd, { color, bold: true, underline: info.level === 1 });
    if (tagIdx >= 0) {
      const tstart = codePointIndexAt(line, tagIdx);
      applyRange(styled, tstart, arr.length, { color: THEME.purple });
    }
    return { chars: styled, tokens };
  }

  // Planning lines
  const planning = /\b(SCHEDULED|DEADLINE|CLOSED):\s*(<[^>]+>|\[[^\]]+\])/g;
  let pm: RegExpExecArray | null;
  let planningFound = false;
  while ((pm = planning.exec(line))) {
    planningFound = true;
    const kwStart = codePointIndexAt(line, pm.index);
    const kwEnd = kwStart + pm[1].length + 1;
    applyRange(styled, kwStart, kwEnd, { color: THEME.cyan, bold: true });
    const rawIdx = pm.index + pm[0].indexOf(pm[2]);
    const dStart = codePointIndexAt(line, rawIdx);
    const dEnd = dStart + pm[2].length;
    let color: string = THEME.yellow;
    const parsed = parseDate(pm[2]);
    if (pm[1] === 'DEADLINE' && parsed) {
      const todayStart = new Date(opts.now.getFullYear(), opts.now.getMonth(), opts.now.getDate()).getTime();
      if (parsed.date.getTime() < todayStart) color = THEME.red;
    }
    applyRange(styled, dStart, dEnd, { color, bold: true });
  }
  if (planningFound) return { chars: styled, tokens };

  // Tables
  if (isTableLine(line)) {
    if (isTableSeparator(line)) {
      applyRange(styled, 0, arr.length, { color: THEME.dim });
    } else {
      for (let i = 0; i < arr.length; i++) {
        if (arr[i] === '|' || arr[i] === '+') styled[i].style = { color: THEME.brand, bold: true };
      }
      // header row (first row after a separator? approximate: row before separator) not tracked here
    }
    return { chars: styled, tokens };
  }

  // Checkbox / list item
  const cb = parseCheckbox(line);
  if (cb) {
    const bullet = /^(\s*)([-+*]|\d+[.)])(\s+)/.exec(line);
    if (bullet) {
      const bStart = codePointIndexAt(line, bullet.index + bullet[1].length);
      const bEnd = bStart + bullet[2].length;
      applyRange(styled, bStart, bEnd, { color: THEME.orange, bold: true });
    }
    const stateStart = cb.stateIndex;
    const state = arr[stateStart];
    applyRange(styled, stateStart - 1, stateStart + 2, {
      color: state === 'X' ? THEME.green : state === '-' ? THEME.yellow : THEME.dim,
      bold: state === 'X',
    });
    tokens.push({
      type: 'checkbox',
      start: stateStart - 1,
      end: stateStart + 2,
      hint: 'Click to toggle checkbox',
    });
  }

  // `#+` directives: keyword by category + value highlighting
  if (/^\s*#\+/.test(line)) {
    const lead = /^(\s*)/.exec(line)?.[1].length ?? 0;
    const rest = line.slice(lead);
    const m = /^(#\+)([A-Za-z0-9_-]+)(:?)(.*)$/.exec(rest);
    if (!m) {
      applyRange(styled, 0, arr.length, { color: THEME.cyan, bold: true });
      return { chars: styled, tokens };
    }
    const hash = m[1];
    const rawName = m[2];
    const colon = m[3];
    const value = m[4];
    const name = rawName.toLowerCase();
    let kwColor = THEME.cyan;
    if (name === 'results') kwColor = THEME.green;
    else if (name === 'tblfm') kwColor = THEME.brandBright;
    else if (name === 'title' || name === 'subtitle' || name === 'author' || name === 'date')
      kwColor = THEME.brandBright;
    else if (name === 'todo' || name === 'seq_todo' || name === 'typ_todo' || name === 'tags' || name === 'filetags')
      kwColor = THEME.purple;
    else if (name === 'name' || name === 'caption' || name === 'header' || name === 'label' || name.startsWith('attr_'))
      kwColor = THEME.yellow;
    else if (
      name === 'options' ||
      name === 'startup' ||
      name === 'columns' ||
      name === 'property' ||
      name.startsWith('property_')
    )
      kwColor = THEME.blue;
    else if (name.startsWith('begin_') || name.startsWith('end_')) kwColor = THEME.cyan;
    const kwStart = codePointIndexAt(line, lead);
    const kwEnd = codePointIndexAt(line, lead + hash.length + rawName.length + colon.length);
    applyRange(styled, kwStart, kwEnd, { color: kwColor, bold: true });

    if (value) {
      const valOffset = lead + hash.length + rawName.length + colon.length;
      const valStart = codePointIndexAt(line, valOffset);
      if (name === 'title' || name === 'subtitle' || name === 'author' || name === 'date') {
        applyRange(styled, valStart, arr.length, { bold: true });
      } else if (name === 'tblfm') {
        applyRange(styled, valStart, arr.length, { color: THEME.yellow });
      } else if (name === 'todo' || name === 'seq_todo' || name === 'typ_todo') {
        let afterBar = false;
        const tokenRe = /\S+/g;
        let tm: RegExpExecArray | null;
        while ((tm = tokenRe.exec(value))) {
          if (tm[0] === '|') {
            afterBar = true;
            continue;
          }
          const s = codePointIndexAt(line, valOffset + tm.index);
          const e = s + chars(tm[0]).length;
          applyRange(styled, s, e, {
            color: afterBar ? THEME.greenDim : THEME.orange,
            bold: true,
          });
        }
      } else if (name === 'tags' || name === 'filetags') {
        applyRange(styled, valStart, arr.length, { color: THEME.purple });
      } else if (name === 'results') {
        applyRange(styled, valStart, arr.length, { color: THEME.greenDim });
      } else if (name.startsWith('begin_') || name.startsWith('end_')) {
        const tokenRe = /\S+/g;
        let tm: RegExpExecArray | null;
        while ((tm = tokenRe.exec(value))) {
          const s = codePointIndexAt(line, valOffset + tm.index);
          const e = s + chars(tm[0]).length;
          applyRange(styled, s, e, {
            color: tm[0].startsWith(':') ? THEME.purple : THEME.muted,
          });
        }
      } else {
        applyRange(styled, valStart, arr.length, { color: THEME.muted });
        // Inline keyword arguments such as `:python` / `:results` in metadata lines.
        const argRe = /(^|\s)(:[A-Za-z0-9_+-]+)/g;
        let am: RegExpExecArray | null;
        while ((am = argRe.exec(value))) {
          const s = codePointIndexAt(line, valOffset + am.index + am[1].length);
          const e = s + chars(am[2]).length;
          applyRange(styled, s, e, { color: THEME.purple });
        }
      }
    }
    return { chars: styled, tokens };
  }
  if (/^:\s?/.test(line)) {
    applyRange(styled, 0, arr.length, { color: THEME.code });
    return { chars: styled, tokens };
  }

  // Links and URLs
  const linkRe = /\[\[[^\]]+\](?:\[[^\]]*\])?\]|https?:\/\/[^\s)>\]"]+/g;
  let lm: RegExpExecArray | null;
  while ((lm = linkRe.exec(line))) {
    const s = codePointIndexAt(line, lm.index);
    const e = s + chars(lm[0]).length;
    applyRange(styled, s, e, { color: THEME.blue, underline: true });
  }

  // Emphasis (simple *bold* /word/)
  const boldRe = /(^|\s)\*([^*\s][^*]*)\*/g;
  let bm: RegExpExecArray | null;
  while ((bm = boldRe.exec(line))) {
    const start = codePointIndexAt(line, bm.index + bm[1].length);
    applyRange(styled, start, start + bm[0].length - bm[1].length, { bold: true });
  }

  return { chars: styled, tokens };
}

export function screenXOfCodepoint(line: string, cpIndex: number): number {
  const a = chars(line);
  let w = 0;
  for (let i = 0; i < Math.min(cpIndex, a.length); i++) w += strWidth(a[i]);
  return w;
}
