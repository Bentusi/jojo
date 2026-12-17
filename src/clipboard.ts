import { spawnSync } from 'node:child_process';

function has(cmd: string): boolean {
  try {
    const r = spawnSync('which', [cmd], { timeout: 150, encoding: 'utf8' });
    return r.status === 0 && !!r.stdout.trim();
  } catch {
    return false;
  }
}

function env(name: string): boolean {
  return !!process.env[name];
}

/** Best-effort write to the system clipboard (Wayland/X11/macOS). */
export function copyToSystemClipboard(text: string): boolean {
  const attempts: { cmd: string; args: string[] }[] = [];
  if (process.platform === 'darwin') attempts.push({ cmd: 'pbcopy', args: [] });
  if (env('WAYLAND_DISPLAY')) attempts.push({ cmd: 'wl-copy', args: [] });
  if (env('DISPLAY')) {
    attempts.push({ cmd: 'xclip', args: ['-selection', 'clipboard'] });
    attempts.push({ cmd: 'xsel', args: ['--clipboard', '--input'] });
  }
  for (const a of attempts) {
    try {
      const r = spawnSync(a.cmd, a.args, { input: text, timeout: 250, stdio: ['pipe', 'ignore', 'ignore'] });
      if (r.status === 0) return true;
    } catch {
      // try next
    }
  }
  return false;
}

/** Best-effort read from the system clipboard. */
export function readSystemClipboard(): string | null {
  const attempts: { cmd: string; args: string[] }[] = [];
  if (process.platform === 'darwin') attempts.push({ cmd: 'pbpaste', args: [] });
  if (env('WAYLAND_DISPLAY')) attempts.push({ cmd: 'wl-paste', args: ['--no-newline'] });
  if (env('DISPLAY')) {
    attempts.push({ cmd: 'xclip', args: ['-o', '-selection', 'clipboard'] });
    attempts.push({ cmd: 'xsel', args: ['--clipboard', '--output'] });
  }
  for (const a of attempts) {
    try {
      const r = spawnSync(a.cmd, a.args, { timeout: 250, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      if (r.status === 0 && typeof r.stdout === 'string' && r.stdout.length > 0) return r.stdout;
    } catch {
      // try next
    }
  }
  return null;
}
