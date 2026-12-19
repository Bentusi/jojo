import { strWidth } from '../text.ts';

export interface Style {
  color?: string;
  bg?: string;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
  inverse?: boolean;
  strikethrough?: boolean;
}

export interface Span {
  text: string;
  style?: Style;
}

export type RenderLine = Span[];

export interface HitRegion {
  x: number;
  y: number;
  w: number;
  h: number;
  hint?: string;
  /** Index into the welcome screen's recent-file list, when applicable. */
  welcomeIndex?: number;
  /** `button` is the SGR button index (0 left, 1 middle); undefined for a plain click path. */
  onClick: (x: number, y: number, button?: number) => void;
}

export interface View {
  lines: RenderLine[];
  regions: HitRegion[];
  /** 0-based terminal cell for the real cursor (used as the IME candidate anchor). */
  cursor?: { x: number; y: number };
}

export function styleKey(s: Style | undefined): string {
  if (!s) return '';
  return `${s.color ?? ''}|${s.bg ?? ''}|${s.bold ? 'b' : ''}${s.dim ? 'd' : ''}${s.italic ? 'i' : ''}${s.underline ? 'u' : ''}${s.inverse ? 'v' : ''}${s.strikethrough ? 's' : ''}`;
}

export function mergeSpans(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const sp of spans) {
    if (!sp.text) continue;
    const last = out[out.length - 1];
    if (last && styleKey(last.style) === styleKey(sp.style)) {
      last.text += sp.text;
    } else {
      out.push({ text: sp.text, style: sp.style });
    }
  }
  return out;
}

export function spansWidth(spans: Span[]): number {
  let w = 0;
  for (const sp of spans) w += strWidth(sp.text);
  return w;
}

/** Truncate spans to at most `width` display columns. */
export function clipSpans(spans: Span[], width: number): Span[] {
  if (width <= 0) return [];
  const out: Span[] = [];
  let w = 0;
  for (const sp of spans) {
    if (w >= width) break;
    let text = '';
    for (const ch of Array.from(sp.text)) {
      const cw = strWidth(ch);
      if (w + cw > width) {
        // wide character at the edge: fill with a space to keep alignment
        if (w < width) text += ' '.repeat(width - w);
        w = width;
        break;
      }
      text += ch;
      w += cw;
    }
    if (text) out.push({ text, style: sp.style });
    if (w >= width) break;
  }
  return mergeSpans(out);
}

/** Clip spans and pad with spaces (optionally styled) to exactly `width` columns. */
export function fitSpans(spans: Span[], width: number, padStyle?: Style): Span[] {
  const clipped = clipSpans(spans, width);
  const w = spansWidth(clipped);
  if (w < width) clipped.push({ text: ' '.repeat(width - w), style: padStyle });
  return mergeSpans(clipped);
}

export function textSpan(text: string, style?: Style): Span {
  return { text, style };
}

/** Wrap a plain string (hard wrap by display width, preserving words when possible). */
export function wrapText(text: string, width: number): string[] {
  if (width <= 1) return [text];
  const out: string[] = [];
  for (const raw of text.split('\n')) {
    if (raw === '') {
      out.push('');
      continue;
    }
    let line = '';
    let w = 0;
    const tokens = raw.match(/\s+|\S+/g) ?? [raw];
    for (const tok of tokens) {
      const tw = strWidth(tok);
      if (w + tw <= width) {
        line += tok;
        w += tw;
      } else if (strWidth(tok) > width) {
        // break long token by characters
        if (line) {
          out.push(line.replace(/\s+$/, ''));
          line = '';
          w = 0;
        }
        let chunk = '';
        let cw = 0;
        for (const ch of Array.from(tok)) {
          const c = strWidth(ch);
          if (cw + c > width) {
            out.push(chunk);
            chunk = '';
            cw = 0;
          }
          chunk += ch;
          cw += c;
        }
        line = chunk;
        w = cw;
      } else {
        if (line.trim()) out.push(line.replace(/\s+$/, ''));
        line = tok.replace(/^\s+/, '');
        w = strWidth(line);
      }
    }
    if (line || out.length === 0) out.push(line);
  }
  return out;
}

/** Apply a background (and optional forced foreground) to every span. */
export function restyleSpans(spans: Span[], override: Style): Span[] {
  return spans.map((s) => ({ text: s.text, style: { ...s.style, ...override } }));
}

/** Build a full-width bar line with left and right content. */
export function barLine(
  left: Span[],
  right: Span[],
  width: number,
  bg: string,
  fg: string,
): Span[] {
  const leftW = spansWidth(left);
  const rightW = spansWidth(right);
  if (leftW + rightW + 1 <= width) {
    const gap = width - leftW - rightW;
    const spans: Span[] = [
      ...left.map((s) => ({ text: s.text, style: { ...s.style, bg, color: s.style?.color ?? fg } })),
      { text: ' '.repeat(gap), style: { bg, color: fg } },
      ...right.map((s) => ({ text: s.text, style: { ...s.style, bg, color: s.style?.color ?? fg } })),
    ];
    return fitSpans(spans, width, { bg, color: fg });
  }
  const combined = [...left, ...right];
  return fitSpans(
    combined.map((s) => ({ text: s.text, style: { ...s.style, bg, color: s.style?.color ?? fg } })),
    width,
    { bg, color: fg },
  );
}
