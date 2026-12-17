import { readOrgLines, listOrgFiles } from './storage.ts';
import {
  parseHeading,
  parsePlanning,
  type TodoConfig,
} from './org.ts';

export type AgendaKind = 'SCHEDULED' | 'DEADLINE' | 'TODO';

export interface AgendaEntry {
  file: string;
  line: number;
  level: number;
  title: string;
  todo?: string;
  priority?: string;
  tags: string[];
  kind: AgendaKind;
  date: Date | null;
  dateStr?: string;
  overdue: boolean;
  isToday: boolean;
}

export interface AgendaGroup {
  title: string;
  tone: 'overdue' | 'today' | 'soon' | 'later' | 'none';
  entries: AgendaEntry[];
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function dayDiff(a: Date, b: Date): number {
  const da = startOfDay(a).getTime();
  const db = startOfDay(b).getTime();
  return Math.round((da - db) / 86400000);
}

export function gatherAgenda(
  currentFile: string | null,
  currentLines: string[] | null,
  cfg: TodoConfig,
  forceFiles?: string[],
): AgendaEntry[] {
  const files: { path: string; lines: string[] }[] = [];
  const seen = new Set<string>();
  if (currentFile && currentLines) {
    files.push({ path: currentFile, lines: currentLines });
    seen.add(currentFile);
  }
  const otherFiles = forceFiles ?? listOrgFiles().map((f) => f.path);
  for (const path of otherFiles) {
    if (seen.has(path)) continue;
    try {
      const lines = readOrgLines(path);
      files.push({ path, lines });
      seen.add(path);
    } catch {
      // skip unreadable
    }
  }
  const entries: AgendaEntry[] = [];
  const now = new Date();
  for (const f of files) {
    const { path, lines } = f;
    for (let i = 0; i < lines.length; i++) {
      const h = parseHeading(lines[i], cfg.keywords);
      if (!h) continue;
      const isDone = h.todo ? cfg.done.has(h.todo) : false;
      // find planning line in the heading body
      let planLine = lines[i];
      for (let j = i + 1; j < lines.length; j++) {
        if (parseHeading(lines[j], cfg.keywords)) break;
        if (/^\s*(SCHEDULED|DEADLINE|CLOSED):/.test(lines[j])) {
          planLine = lines[j];
          break;
        }
        if (lines[j].trim() !== '') break;
      }
      const plan = parsePlanning(planLine);
      const title = h.title || '(untitled)';
      const base = {
        file: path,
        line: i,
        level: h.level,
        title,
        todo: h.todo,
        priority: h.priority,
        tags: h.tags,
      };
      if (isDone) continue;
      let produced = false;
      if (plan?.scheduled) {
        const diff = dayDiff(plan.scheduled, now);
        entries.push({
          ...base,
          kind: 'SCHEDULED',
          date: plan.scheduled,
          dateStr: plan.scheduledRaw,
          overdue: diff < 0,
          isToday: diff === 0,
        });
        produced = true;
      }
      if (plan?.deadline) {
        const diff = dayDiff(plan.deadline, now);
        entries.push({
          ...base,
          kind: 'DEADLINE',
          date: plan.deadline,
          dateStr: plan.deadlineRaw,
          overdue: diff < 0,
          isToday: diff === 0,
        });
        produced = true;
      }
      if (!produced && h.todo && cfg.active.includes(h.todo)) {
        entries.push({
          ...base,
          kind: 'TODO',
          date: null,
          overdue: false,
          isToday: false,
        });
      }
    }
  }
  return entries;
}

export function groupAgenda(entries: AgendaEntry[], now = new Date()): AgendaGroup[] {
  const overdue: AgendaEntry[] = [];
  const today: AgendaEntry[] = [];
  const soon: AgendaEntry[] = [];
  const later: AgendaEntry[] = [];
  const undated: AgendaEntry[] = [];
  for (const e of entries) {
    if (!e.date) {
      undated.push(e);
      continue;
    }
    const diff = dayDiff(e.date, now);
    if (diff < 0) overdue.push(e);
    else if (diff === 0) today.push(e);
    else if (diff <= 7) soon.push(e);
    else later.push(e);
  }
  const byDate = (a: AgendaEntry, b: AgendaEntry) => {
    const da = a.date?.getTime() ?? Infinity;
    const db = b.date?.getTime() ?? Infinity;
    if (da !== db) return da - db;
    if (a.kind !== b.kind) return a.kind === 'DEADLINE' ? -1 : 1;
    return a.title.localeCompare(b.title);
  };
  overdue.sort(byDate);
  today.sort(byDate);
  soon.sort(byDate);
  later.sort(byDate);
  const priorityRank = (p?: string) => (p ? p.charCodeAt(0) - 65 : 9);
  undated.sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || a.title.localeCompare(b.title));
  const groups: AgendaGroup[] = [];
  if (overdue.length) groups.push({ title: 'Overdue', tone: 'overdue', entries: overdue });
  if (today.length) groups.push({ title: 'Today', tone: 'today', entries: today });
  if (soon.length) groups.push({ title: 'Next 7 days', tone: 'soon', entries: soon });
  if (later.length) groups.push({ title: 'Later', tone: 'later', entries: later });
  if (undated.length) groups.push({ title: 'Unscheduled TODOs', tone: 'none', entries: undated });
  return groups;
}

export function formatAgendaDate(e: AgendaEntry): string {
  if (!e.date) return '  —  ';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(e.date.getMonth() + 1)}-${pad(e.date.getDate())}`;
}

export function shortDayName(d: Date): string {
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
}
