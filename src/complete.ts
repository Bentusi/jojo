import { readdirSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { displayPath, expandPath } from './storage.ts';

/** Longest common prefix of a list of strings (case-preserving). */
export function longestCommonPrefix(items: string[]): string {
  if (items.length === 0) return '';
  let prefix = items[0];
  for (let i = 1; i < items.length && prefix.length > 0; i++) {
    const s = items[i];
    let j = 0;
    while (j < prefix.length && j < s.length && prefix[j].toLowerCase() === s[j].toLowerCase()) j++;
    prefix = prefix.slice(0, j);
  }
  return prefix;
}

/** Prefix-filter a fixed candidate list (case-insensitive). */
export function completeFromList(input: string, candidates: string[], max = 50): string[] {
  const q = input.toLowerCase();
  const out: string[] = [];
  for (const c of candidates) {
    if (out.length >= max) break;
    if (!q || c.toLowerCase().startsWith(q)) out.push(c);
  }
  return out;
}

export function completePriority(input: string): string[] {
  return completeFromList(input.trim().toUpperCase(), ['A', 'B', 'C']);
}

const DATE_SUGGESTIONS = [
  'today',
  'tomorrow',
  'yesterday',
  '+1d',
  '+2d',
  '+3d',
  '+7d',
  '+1w',
  '+1m',
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat',
  'sun',
];

export function completeDate(input: string): string[] {
  return completeFromList(input.trim(), DATE_SUGGESTIONS);
}

/**
 * Complete a date-like token at the end of a colon/space separated tag value.
 * `tag1:wo` + known `work` -> `tag1:work`.
 */
export function completeTags(input: string, knownTags: string[], max = 50): string[] {
  const tags = [...new Set(knownTags.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  if (tags.length === 0) return [];
  const endsWithSeparator = /[:\s]$/.test(input);
  const parts = input.split(/[:\s]+/).filter(Boolean);
  const last = endsWithSeparator ? '' : (parts[parts.length - 1] ?? '');
  const completed = endsWithSeparator ? parts : parts.slice(0, -1);
  const q = last.toLowerCase();
  const out: string[] = [];
  for (const tag of tags) {
    if (out.length >= max) break;
    if (completed.includes(tag)) continue;
    if (!q || tag.toLowerCase().startsWith(q)) {
      out.push([...completed, tag].join(':'));
    }
  }
  return out;
}

/**
 * Filesystem path completion.
 * Returns full replacement strings formatted with `~` for paths under $HOME.
 * Directories end with `/` so the caller can descend into them.
 */
export function completePath(input: string, baseDir: string, max = 60): string[] {
  const raw = input;
  const expanded = expandPath(raw);
  let dir: string;
  let prefix: string;
  if (!expanded) {
    dir = baseDir;
    prefix = '';
  } else if (isAbsolute(expanded)) {
    if (expanded.endsWith('/')) {
      dir = expanded;
      prefix = '';
    } else {
      dir = dirname(expanded);
      prefix = basename(expanded);
    }
  } else if (expanded.includes('/')) {
    const abs = resolve(baseDir, expanded);
    if (expanded.endsWith('/')) {
      dir = abs;
      prefix = '';
    } else {
      dir = dirname(abs);
      prefix = basename(abs);
    }
  } else {
    dir = baseDir;
    prefix = expanded;
  }

  interface Entry {
    name: string;
    path: string;
    dir: boolean;
  }
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const showHidden = prefix.startsWith('.');
  const exact: Entry[] = [];
  const ci: Entry[] = [];
  for (const name of names) {
    if (!showHidden && name.startsWith('.')) continue;
    let isDir = false;
    const full = join(dir, name);
    try {
      isDir = statSync(full).isDirectory();
    } catch {
      // broken symlink / unreadable: treat as file entry anyway
    }
    if (!name.startsWith(prefix)) {
      if (prefix && name.toLowerCase().startsWith(prefix.toLowerCase())) {
        ci.push({ name, path: full, dir: isDir });
      }
      continue;
    }
    exact.push({ name, path: full, dir: isDir });
  }
  const chosen = exact.length > 0 ? exact : ci;
  chosen.sort((a, b) => {
    if (a.dir !== b.dir) return a.dir ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return chosen.slice(0, max).map((e) => displayPath(e.path) + (e.dir ? '/' : ''));
}
