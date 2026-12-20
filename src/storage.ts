import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';

export interface PersistentState {
  recentFiles: string[];
  lastFile?: string;
}

export function homeDir(): string {
  return homedir();
}

export function orgDir(): string {
  const env = process.env.JOJO_DIR;
  if (env && env.trim()) return expandPath(env.trim());
  return join(homeDir(), 'org');
}

export function configDir(): string {
  const xdg = process.env.XDG_CONFIG_HOME;
  return join(xdg && xdg.trim() ? xdg : join(homeDir(), '.config'), 'jojo');
}

export function statePath(): string {
  return join(configDir(), 'state.json');
}

export function expandPath(input: string): string {
  let p = input.trim();
  if (!p) return p;
  if (p === '~') return homeDir();
  if (p.startsWith('~/')) return join(homeDir(), p.slice(2));
  if (p.startsWith('~')) {
    // ~user not supported; keep as-is
    return p;
  }
  return p;
}

export function resolveUserPath(input: string, base = process.cwd()): string {
  let p = expandPath(input);
  if (!p) return p;
  if (!isAbsolute(p)) p = resolve(base, p);
  return resolve(p);
}

export function displayPath(abs: string): string {
  const home = homeDir();
  if (abs === home) return '~';
  if (abs.startsWith(home + '/')) return '~/' + abs.slice(home.length + 1);
  return abs;
}

export function loadState(): PersistentState {
  try {
    const raw = readFileSync(statePath(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistentState>;
    const recent = Array.isArray(parsed.recentFiles)
      ? parsed.recentFiles.filter((x): x is string => typeof x === 'string')
      : [];
    return {
      recentFiles: recent.filter((p) => existsSync(p)).slice(0, 12),
      lastFile: typeof parsed.lastFile === 'string' ? parsed.lastFile : undefined,
    };
  } catch {
    return { recentFiles: [] };
  }
}

export function saveState(state: PersistentState): void {
  try {
    mkdirSync(configDir(), { recursive: true });
    writeFileSync(statePath(), JSON.stringify(state, null, 2) + '\n', 'utf8');
  } catch {
    // non-fatal: JOJO still works without persisted recents
  }
}

export function touchRecent(state: PersistentState, file: string): PersistentState {
  const abs = resolve(file);
  const recentFiles = [abs, ...state.recentFiles.filter((p) => p !== abs)].slice(0, 12);
  const next = { recentFiles, lastFile: abs };
  saveState(next);
  return next;
}

export function readOrgLines(path: string): string[] {
  const raw = readFileSync(path, 'utf8')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n');
  const lines = raw.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

export function writeOrgLines(path: string, lines: string[]): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, lines.join('\n') + (lines.length ? '\n' : ''), 'utf8');
}

export interface OrgFileInfo {
  path: string;
  name: string;
  mtimeMs: number;
  size: number;
}

export function listOrgFiles(root = orgDir(), limit = 200): OrgFileInfo[] {
  const out: OrgFileInfo[] = [];
  const walk = (dir: string, depth: number) => {
    if (out.length >= limit || depth > 4) return;
    let entries: import('node:fs').Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (out.length >= limit) break;
      if (ent.name.startsWith('.') || ent.name === 'node_modules') continue;
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.org')) {
        try {
          const st = statSync(full);
          out.push({ path: full, name: ent.name, mtimeMs: st.mtimeMs, size: st.size });
        } catch {
          // ignore unreadable file
        }
      }
    }
  };
  walk(root, 0);
  out.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return out;
}
