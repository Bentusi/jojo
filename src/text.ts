import stringWidth from 'string-width';

export type Cursor = { line: number; col: number };

export function chars(line: string): string[] {
  return Array.from(line);
}

export function charWidth(ch: string): number {
  return stringWidth(ch);
}

export function strWidth(s: string): number {
  return stringWidth(s);
}

export function displayWidthBefore(line: string, col: number): number {
  const a = Array.from(line);
  let w = 0;
  for (let i = 0; i < Math.min(col, a.length); i++) w += stringWidth(a[i]);
  return w;
}

/** Convert a display cell offset (0-based) into a codepoint column index. */
export function colFromDisplayX(line: string, x: number): number {
  const a = Array.from(line);
  if (x <= 0) return 0;
  let w = 0;
  for (let i = 0; i < a.length; i++) {
    const cw = stringWidth(a[i]);
    if (w + cw > x) return i;
    w += cw;
  }
  return a.length;
}

/** Truncate/pad a plain string to exact terminal columns. */
export function fitWidth(s: string, width: number): string {
  if (width <= 0) return '';
  let out = '';
  let w = 0;
  for (const ch of Array.from(s)) {
    const cw = stringWidth(ch);
    if (w + cw > width) break;
    out += ch;
    w += cw;
  }
  if (w < width) out += ' '.repeat(width - w);
  return out;
}

export function truncateWidth(s: string, width: number, ellipsis = '…'): string {
  if (width <= 0) return '';
  if (stringWidth(s) <= width) return s;
  const ew = stringWidth(ellipsis);
  let out = '';
  let w = 0;
  for (const ch of Array.from(s)) {
    const cw = stringWidth(ch);
    if (w + cw > width - ew) break;
    out += ch;
    w += cw;
  }
  return out + ellipsis;
}

export function isWordChar(ch: string): boolean {
  if (!ch) return false;
  return /[A-Za-z0-9_\u4e00-\u9fff]/.test(ch) || /[^\s\p{P}\p{S}]/u.test(ch);
}

export function wordForward(line: string, col: number): number {
  const a = Array.from(line);
  let i = col;
  while (i < a.length && !isWordChar(a[i])) i++;
  while (i < a.length && isWordChar(a[i])) i++;
  return i;
}

export function wordBackward(line: string, col: number): number {
  const a = Array.from(line);
  let i = col;
  while (i > 0 && !isWordChar(a[i - 1])) i--;
  while (i > 0 && isWordChar(a[i - 1])) i--;
  return i;
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

export function nextTick(ms = 0): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
