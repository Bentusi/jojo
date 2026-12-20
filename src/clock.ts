import {
  findHeadingAtOrBefore,
  formatClockTimestamp,
  formatHM,
  parseDate,
  parseHeading,
  type TodoConfig,
} from './org.ts';

export interface ActiveClock {
  line: number;
  headingLine: number;
  startMs: number;
}

export interface ClockInterval {
  line: number;
  start: Date;
  end?: Date;
  durationMs: number;
  open: boolean;
}

export function parseClockLine(line: string, nowMs = Date.now()): ClockInterval | null {
  const closed = /^\s*CLOCK:\s*\[([^\]]+)\]--\[([^\]]+)\](?:\s*=>\s*(\d+):(\d{2}))?/.exec(line);
  if (closed) {
    const s = parseDate('[' + closed[1] + ']');
    const e = parseDate('[' + closed[2] + ']');
    if (!s || !e) return null;
    const durationMs = Math.max(0, e.date.getTime() - s.date.getTime());
    return { line: 0, start: s.date, end: e.date, durationMs, open: false };
  }
  const open = /^\s*CLOCK:\s*\[([^\]]+)\]\s*$/.exec(line);
  if (open) {
    const s = parseDate('[' + open[1] + ']');
    if (!s) return null;
    return { line: 0, start: s.date, durationMs: Math.max(0, nowMs - s.date.getTime()), open: true };
  }
  return null;
}

export function formatClosedClock(start: Date, end: Date): string {
  const dur = Math.max(0, end.getTime() - start.getTime());
  const totalMin = Math.floor(dur / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `CLOCK: ${formatClockTimestamp(start)}--${formatClockTimestamp(end)} =>  ${h}:${String(m).padStart(2, '0')}`;
}

export function formatOpenClock(start: Date): string {
  return `CLOCK: ${formatClockTimestamp(start)}`;
}

export function findOpenClock(lines: string[]): { line: number; startMs: number; start: Date } | null {
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*CLOCK:\s*\[([^\]]+)\]\s*$/.exec(lines[i]);
    if (m) {
      const p = parseDate('[' + m[1] + ']');
      if (p) return { line: i, startMs: p.date.getTime(), start: p.date };
    }
  }
  return null;
}

export function clockIn(
  lines: string[],
  atLine: number,
  now: Date,
  cfg: TodoConfig,
): { ok: true; lines: string[]; clock: ActiveClock } | { ok: false; error: string } {
  const heading = findHeadingAtOrBefore(lines, atLine, cfg.keywords);
  if (!heading) return { ok: false, error: 'Clock-in needs a heading on or above the cursor' };
  // remove any existing open clock first
  let work = [...lines];
  const existingOpen = findOpenClock(work);
  if (existingOpen) {
    const closed = formatClosedClock(existingOpen.start, now);
    work[existingOpen.line] = closed;
  }
  // insertion point: after heading, planning lines, and existing CLOCK lines
  let idx = heading.line + 1;
  while (
    idx < work.length &&
    (/^\s*(SCHEDULED|DEADLINE|CLOSED):/.test(work[idx]) || /^\s*CLOCK:\s*\[/.test(work[idx]))
  ) {
    idx++;
  }
  const openLine = formatOpenClock(now);
  work.splice(idx, 0, openLine);
  // recompute heading line if insertion happened before it? insertion is after heading, so heading line stays
  return {
    ok: true,
    lines: work,
    clock: { line: idx, headingLine: heading.line, startMs: now.getTime() },
  };
}

export function clockOut(lines: string[], clock: ActiveClock, now: Date): { lines: string[]; durationMs: number } {
  const next = [...lines];
  const start = new Date(clock.startMs);
  const text = formatClosedClock(start, now);
  if (next[clock.line] !== undefined && /^\s*CLOCK:/.test(next[clock.line])) {
    next[clock.line] = text;
  } else {
    // locate an open clock line if indices drifted
    const open = findOpenClock(next);
    if (open) next[open.line] = text;
    else {
      const idx = Math.min(clock.line, next.length);
      next.splice(idx, 0, text);
    }
  }
  return { lines: next, durationMs: Math.max(0, now.getTime() - clock.startMs) };
}

export interface ClockReportRow {
  headingLine: number;
  level: number;
  title: string;
  durationMs: number;
  clockCount: number;
}

export interface ClockReport {
  rows: ClockReportRow[];
  totalMs: number;
  intervals: ClockInterval[];
}

export function buildClockReport(lines: string[], now = new Date(), keywords: string[] = []): ClockReport {
  const rows = new Map<number, ClockReportRow>();
  const intervals: ClockInterval[] = [];
  let current: { line: number; level: number; title: string } | null = null;
  let totalMs = 0;
  for (let i = 0; i < lines.length; i++) {
    const h = parseHeading(lines[i], keywords);
    if (h) {
      current = { line: i, level: h.level, title: h.title || '(untitled)' };
    }
    if (/^\s*CLOCK:/.test(lines[i])) {
      const ci = parseClockLine(lines[i], now.getTime());
      if (!ci) continue;
      ci.line = i;
      intervals.push(ci);
      const key = current ? current.line : -1;
      const existing = rows.get(key) ?? {
        headingLine: key,
        level: current?.level ?? 0,
        title: current?.title ?? '(no heading)',
        durationMs: 0,
        clockCount: 0,
      };
      existing.durationMs += ci.open ? Math.max(0, now.getTime() - ci.start.getTime()) : ci.durationMs;
      existing.clockCount++;
      rows.set(key, existing);
      totalMs += ci.open ? Math.max(0, now.getTime() - ci.start.getTime()) : ci.durationMs;
    }
  }
  const sortedRows = [...rows.values()].sort((a, b) => a.headingLine - b.headingLine);
  return { rows: sortedRows, totalMs, intervals };
}

/** Total time clocked on local day `day` (includes a running clock up to now). */
export function clockTotalForDay(intervals: ClockInterval[], day: Date, now: Date): number {
  const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const dayEnd = dayStart + 24 * 3600 * 1000;
  let total = 0;
  for (const iv of intervals) {
    const s = iv.start.getTime();
    const e = iv.open ? now.getTime() : (iv.end?.getTime() ?? s);
    const from = Math.max(s, dayStart);
    const to = Math.min(e, dayEnd);
    if (to > from) total += to - from;
  }
  return total;
}

export function formatClockReport(report: ClockReport): string[] {
  if (report.rows.length === 0) return ['No clocked time yet. Use C-c C-x C-i to clock in.'];
  const maxTitle = Math.min(40, Math.max(...report.rows.map((r) => r.title.length)));
  const lines: string[] = [];
  lines.push('Clock report');
  lines.push('─'.repeat(Math.min(60, maxTitle + 22)));
  const overall = Math.max(report.totalMs, 1);
  for (const r of report.rows) {
    const hm = formatHM(r.durationMs);
    const pct = Math.round((r.durationMs / overall) * 100);
    const barLen = Math.round((r.durationMs / overall) * 12);
    const bar = '█'.repeat(barLen) + '░'.repeat(12 - barLen);
    lines.push(
      `${'  '.repeat(Math.max(0, r.level - 1))}${r.title.padEnd(maxTitle).slice(0, maxTitle)}  ${hm.padStart(6)}  ${pct.toString().padStart(3)}%  ${bar}`,
    );
  }
  lines.push('─'.repeat(Math.min(60, maxTitle + 22)));
  lines.push(`Total: ${formatHM(report.totalMs)} over ${report.intervals.length} clock line(s)`);
  return lines;
}
