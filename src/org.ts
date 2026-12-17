export const DEFAULT_TODO_KEYWORDS = ['TODO', 'NEXT', 'WAITING', 'DONE', 'CANCELLED'];
export const DEFAULT_DONE_KEYWORDS = new Set(['DONE', 'CANCELLED']);

export interface TodoConfig {
  keywords: string[];
  active: string[];
  done: Set<string>;
}

export function defaultTodoConfig(): TodoConfig {
  return {
    keywords: [...DEFAULT_TODO_KEYWORDS],
    active: ['TODO', 'NEXT', 'WAITING'],
    done: new Set(['DONE', 'CANCELLED']),
  };
}

/** Parse `#+TODO: TODO(t) NEXT | DONE(d) CANCELLED` style configuration. */
export function parseTodoConfigFromLines(lines: string[]): TodoConfig {
  const cfg = defaultTodoConfig();
  const line = lines.find((l) => /^\s*#\+TODO:/i.test(l));
  if (!line) return cfg;
  const body = line.replace(/^\s*#\+TODO:\s*/i, '');
  const tokens = body.split(/\s+/).filter(Boolean);
  const active: string[] = [];
  const done: string[] = [];
  let inDone = false;
  for (const tok of tokens) {
    if (tok === '|') {
      inDone = true;
      continue;
    }
    const kw = tok.replace(/\([^)]*\)$/g, '').trim();
    if (!kw) continue;
    if (inDone) done.push(kw);
    else active.push(kw);
  }
  if (active.length + done.length === 0) return cfg;
  if (done.length === 0 && active.length > 0) {
    // `#+TODO: TODO DONE` without separator: last one behaves as done only if it looks done-ish
    return { keywords: active, active, done: new Set() };
  }
  return { keywords: [...active, ...done], active, done: new Set(done) };
}

export interface HeadingInfo {
  level: number;
  todo?: string;
  priority?: string;
  title: string;
  tags: string[];
  tagText: string;
}

export function parseHeading(line: string, keywords: string[] = DEFAULT_TODO_KEYWORDS): HeadingInfo | null {
  const m = /^(\*+)(?:[ \t]+(.*))?$/.exec(line);
  if (!m) return null;
  const level = m[1].length;
  let rest = (m[2] ?? '').trimEnd();
  let tagText = '';
  let tags: string[] = [];
  const tm = /(?:^|[ \t])(:[A-Za-z0-9_@#%:]+:)[ \t]*$/.exec(rest);
  if (tm) {
    tagText = tm[1];
    const inner = tagText.slice(1, -1);
    tags = inner.split(':').filter(Boolean);
    rest = rest.slice(0, tm.index).trimEnd();
  }
  let todo: string | undefined;
  const km = /^(\S+)(?:[ \t]+|$)/.exec(rest);
  if (km && keywords.includes(km[1])) {
    todo = km[1];
    rest = rest.slice(km[0].length);
  }
  let priority: string | undefined;
  const pm = /^\[#([A-Z0-9])\](?:[ \t]+|$)/.exec(rest);
  if (pm) {
    priority = pm[1];
    rest = rest.slice(pm[0].length);
  }
  return { level, todo, priority, title: rest, tags, tagText };
}

export function formatHeading(
  level: number,
  todo: string | undefined,
  priority: string | undefined,
  title: string,
  tags: string[],
): string {
  let s = '*'.repeat(level) + ' ';
  if (todo) s += todo + ' ';
  if (priority) s += `[#${priority}] `;
  s += title;
  if (tags.length) s += ' :' + tags.join(':') + ':';
  return s.trimEnd();
}

export function rebuildHeading(
  info: HeadingInfo,
  patch: Partial<Pick<HeadingInfo, 'todo' | 'priority' | 'title' | 'tags'>>,
): string {
  const todo = 'todo' in patch ? patch.todo : info.todo;
  const priority = 'priority' in patch ? patch.priority : info.priority;
  const title = 'title' in patch ? patch.title! : info.title;
  const tags = 'tags' in patch ? patch.tags! : info.tags;
  return formatHeading(info.level, todo, priority, title, tags);
}

export function lineHeading(line: string, keywords: string[] = DEFAULT_TODO_KEYWORDS): HeadingInfo | null {
  return parseHeading(line, keywords);
}

/** Fast heading-level check (avoids full regex parsing for non-heading lines). */
export function headingLevelFast(line: string): number {
  const len = line.length;
  if (len === 0 || line.charCodeAt(0) !== 42) return 0;
  let i = 1;
  while (i < len && line.charCodeAt(i) === 42) i++;
  if (i === len) return i;
  const c = line.charCodeAt(i);
  return c === 32 || c === 9 ? i : 0;
}

/** Find the inclusive-exclusive end of the subtree rooted at headingLine. */
export function subtreeEnd(lines: string[], headingLine: number, keywords: string[] = DEFAULT_TODO_KEYWORDS): number {
  const level = headingLevelFast(lines[headingLine] ?? '');
  let i = headingLine + 1;
  while (i < lines.length) {
    const lvl = headingLevelFast(lines[i] ?? '');
    if (lvl > 0 && lvl <= level) break;
    i++;
  }
  return i;
}

/** Nearest heading at or above `line`. */
export function findHeadingAtOrBefore(
  lines: string[],
  line: number,
  keywords: string[] = DEFAULT_TODO_KEYWORDS,
): { line: number; info: HeadingInfo } | null {
  for (let i = Math.min(line, lines.length - 1); i >= 0; i--) {
    if (headingLevelFast(lines[i] ?? '') === 0) continue;
    const info = parseHeading(lines[i] ?? '', keywords);
    if (info) return { line: i, info };
  }
  return null;
}

/** Indices of enclosing ancestor headings for `line`. */
export function findAncestors(
  lines: string[],
  line: number,
  keywords: string[] = DEFAULT_TODO_KEYWORDS,
): number[] {
  const out: number[] = [];
  let bestLevel = Infinity;
  for (let i = Math.min(line, lines.length - 1); i >= 0; i--) {
    if (headingLevelFast(lines[i] ?? '') === 0) continue;
    const info = parseHeading(lines[i] ?? '', keywords);
    if (!info) continue;
    if (info.level < bestLevel) {
      out.push(i);
      bestLevel = info.level;
      if (bestLevel === 1) break;
    }
  }
  return out;
}

export interface Planning {
  scheduled?: Date;
  scheduledRaw?: string;
  deadline?: Date;
  deadlineRaw?: string;
  closed?: Date;
  closedRaw?: string;
}

export interface ParsedDate {
  date: Date;
  y: number;
  m: number;
  d: number;
  hh: number;
  mm: number;
  hasTime: boolean;
}

export function parseDate(raw: string): ParsedDate | null {
  const m = /[<[](\d{4})-(\d{2})-(\d{2})(?:\s+[^\s\d>\]]+)?(?:\s+(\d{1,2}):(\d{2}))?[>\]]/.exec(raw);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const hh = m[4] !== undefined ? Number(m[4]) : 0;
  const mm = m[5] !== undefined ? Number(m[5]) : 0;
  const date = new Date(y, mo - 1, d, hh, mm, 0, 0);
  if (Number.isNaN(date.getTime())) return null;
  return { date, y, m: mo, d, hh, mm, hasTime: m[4] !== undefined };
}

export function parsePlanning(line: string): Planning | null {
  const out: Planning = {};
  let found = false;
  const re = /\b(SCHEDULED|DEADLINE|CLOSED):\s*(<[^>]+>|\[[^\]]+\])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    const kind = m[1];
    const raw = m[2];
    const p = parseDate(raw);
    if (!p) continue;
    found = true;
    if (kind === 'SCHEDULED') {
      out.scheduled = p.date;
      out.scheduledRaw = raw;
    } else if (kind === 'DEADLINE') {
      out.deadline = p.date;
      out.deadlineRaw = raw;
    } else {
      out.closed = p.date;
      out.closedRaw = raw;
    }
  }
  return found ? out : null;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function formatOrgDate(date: Date, kind: 'active' | 'inactive' = 'active'): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const base = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${DAY_NAMES[date.getDay()]}`;
  return kind === 'active' ? `<${base}>` : `[${base}]`;
}

export function formatOrgDateTime(date: Date, kind: 'active' | 'inactive' = 'active'): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const base = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${DAY_NAMES[date.getDay()]} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return kind === 'active' ? `<${base}>` : `[${base}]`;
}

export function formatClockTimestamp(date: Date): string {
  return formatOrgDateTime(date, 'inactive');
}

export function formatHM(ms: number): string {
  const totalMin = Math.max(0, Math.floor(ms / 60000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${h}:${String(m).padStart(2, '0')}`;
}

export function formatHMS(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function parseDateInput(input: string, now = new Date()): Date | null {
  const s = input.trim().toLowerCase();
  if (!s) return null;
  if (s === 'today') return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (s === 'tomorrow') {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    d.setDate(d.getDate() + 1);
    return d;
  }
  if (s === 'yesterday') {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    d.setDate(d.getDate() - 1);
    return d;
  }
  const wd = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(s.slice(0, 3));
  if (wd >= 0 && s.length <= 9) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let add = (wd - d.getDay() + 7) % 7;
    if (add === 0) add = 7;
    d.setDate(d.getDate() + add);
    return d;
  }
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?$/.exec(s);
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), m[4] ? Number(m[4]) : 0, m[5] ? Number(m[5]) : 0);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const m2 = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (m2) {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate(), Number(m2[1]), Number(m2[2]));
  }
  const m3 = /^\+(\d+)([dwmy])$/.exec(s);
  if (m3) {
    const n = Number(m3[1]);
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (m3[2] === 'd') d.setDate(d.getDate() + n);
    else if (m3[2] === 'w') d.setDate(d.getDate() + n * 7);
    else if (m3[2] === 'm') d.setMonth(d.getMonth() + n);
    else d.setFullYear(d.getFullYear() + n);
    return d;
  }
  return null;
}

/** Visible lines according to a set of folded heading line indices. */
export function visibleLineIndices(
  lines: string[],
  folds: ReadonlySet<number>,
  keywords: string[] = DEFAULT_TODO_KEYWORDS,
): number[] {
  const out: number[] = [];
  let skipUntil = -1;
  for (let i = 0; i < lines.length; i++) {
    if (i < skipUntil) continue;
    out.push(i);
    if (folds.has(i)) {
      if (headingLevelFast(lines[i] ?? '') > 0) {
        skipUntil = Math.max(skipUntil, subtreeEnd(lines, i, keywords));
      }
    }
  }
  return out;
}

export function headingHasChildren(
  lines: string[],
  line: number,
  keywords: string[] = DEFAULT_TODO_KEYWORDS,
): boolean {
  if (headingLevelFast(lines[line] ?? '') === 0) return false;
  return subtreeEnd(lines, line, keywords) > line + 1;
}

export function cycleTodo(info: HeadingInfo, cfg: TodoConfig, reverse = false): string | undefined {
  const seq: (string | undefined)[] = [...cfg.active, ...cfg.keywords.filter((k) => cfg.done.has(k)), undefined];
  const idx = seq.indexOf(info.todo);
  if (idx < 0) return reverse ? seq[seq.length - 2] : seq[0];
  return seq[(idx + (reverse ? -1 : 1) + seq.length) % seq.length];
}

export function parseCheckbox(line: string): { prefixLen: number; state: string; stateIndex: number } | null {
  const m = /^(\s*(?:[-+*]|\d+[.)])\s+\[)([ X-])(\])/.exec(line);
  if (!m) return null;
  const prefixChars = Array.from(m[1]).length;
  return { prefixLen: prefixChars, state: m[2], stateIndex: prefixChars };
}

export function toggleCheckbox(line: string): string {
  const cb = parseCheckbox(line);
  if (!cb) return line;
  const a = Array.from(line);
  const cur = a[cb.stateIndex];
  const next = cur === ' ' ? 'X' : cur === 'X' ? ' ' : ' ';
  a[cb.stateIndex] = next;
  return a.join('');
}

export function isCheckboxLine(line: string): boolean {
  return parseCheckbox(line) !== null;
}

export interface CodeBlockInfo {
  startLine: number;
  endLine: number;
  lang: string;
  bodyStart: number;
  bodyEnd: number;
  headerExtra: string;
}

const SRC_BEGIN_RE = /^\s*#\+begin_src\b\s*(.*)$/i;
const SRC_END_RE = /^\s*#\+end_src\b/i;

/** Parse a `#+begin_src` / `#+BEGIN_SRC` header line (case-insensitive). */
export function parseSrcBlockBegin(line: string): { lang: string; headerExtra: string } | null {
  const m = SRC_BEGIN_RE.exec(line);
  if (!m) return null;
  const headerExtra = m[1].trim();
  const lang = headerExtra.split(/\s+/)[0] ?? '';
  return { lang, headerExtra };
}

export function isSrcBlockEnd(line: string): boolean {
  return SRC_END_RE.test(line);
}

export function findCodeBlockAt(
  lines: string[],
  line: number,
): CodeBlockInfo | null {
  let start = -1;
  for (let i = line; i >= 0; i--) {
    if (isSrcBlockEnd(lines[i] ?? '')) {
      // If we start inside a previous block's END, keep scanning? The nearest BEGIN before line wins.
      continue;
    }
    if (parseSrcBlockBegin(lines[i] ?? '')) {
      start = i;
      break;
    }
  }
  if (start < 0) return null;
  let end = -1;
  for (let i = start + 1; i < lines.length; i++) {
    if (isSrcBlockEnd(lines[i] ?? '')) {
      end = i;
      break;
    }
    if (parseSrcBlockBegin(lines[i] ?? '')) return null;
  }
  if (end < 0 || line > end) return null;
  const begin = parseSrcBlockBegin(lines[start] ?? '')!;
  const { lang, headerExtra } = begin;
  return { startLine: start, endLine: end, lang, bodyStart: start + 1, bodyEnd: end, headerExtra };
}

/** Insert or replace a `#+RESULTS:` block right after a source block. */
export function replaceResults(
  lines: string[],
  blockEndLine: number,
  outputLines: string[],
): { lines: string[]; start: number; end: number } {
  const next = [...lines];
  let insertAt = blockEndLine + 1;
  let resultsPrefix = '#+RESULTS:';
  // find existing immediate results block after optional existing results
  if (next[insertAt] !== undefined && /^\s*#\+RESULTS:/i.test(next[insertAt])) {
    const pm = /^\s*#\+RESULTS:/i.exec(next[insertAt]);
    if (pm) resultsPrefix = pm[0];
    let end = insertAt + 1;
    if (next[end] !== undefined && /^\s*#\+BEGIN_EXAMPLE/i.test(next[end])) {
      while (end < next.length && !/^\s*#\+END_EXAMPLE/i.test(next[end])) end++;
      if (end < next.length) end++;
    } else {
      while (end < next.length && /^:\s?/.test(next[end])) end++;
    }
    next.splice(insertAt, end - insertAt);
  }
  const block = [resultsPrefix, ...outputLines.map((l) => (l.length ? `: ${l}` : ': '))];
  next.splice(insertAt, 0, ...block);
  return { lines: next, start: insertAt, end: insertAt + block.length };
}
