import { spawn } from 'node:child_process';

export interface CodeResult {
  ok: boolean;
  output: string;
  exitCode: number | null;
  error?: string;
  durationMs: number;
  language: string;
}

interface Runner {
  command: string;
  args: string[];
}

function resolveRunner(langRaw: string): Runner | null {
  const lang = langRaw.trim().toLowerCase().split(/\s+/)[0] ?? '';
  const node = process.execPath;
  if (lang === 'sh' || lang === 'shell') return { command: '/bin/sh', args: ['-s'] };
  if (lang === 'bash') return { command: '/bin/bash', args: ['-s'] };
  if (lang === 'zsh') return { command: 'zsh', args: ['-s'] };
  if (lang === 'python' || lang === 'python3') return { command: 'python3', args: ['-'] };
  if (lang === 'node' || lang === 'js' || lang === 'javascript') return { command: node, args: ['-'] };
  if (lang === 'ruby') return { command: 'ruby', args: ['-'] };
  if (lang === 'perl') return { command: 'perl', args: ['-'] };
  return null;
}

export function supportedLanguages(): string[] {
  return ['sh', 'bash', 'zsh', 'python3', 'node', 'ruby', 'perl'];
}

export async function executeCodeBlock(
  langRaw: string,
  code: string,
  cwd: string,
  timeoutMs = 30000,
): Promise<CodeResult> {
  const started = Date.now();
  const runner = resolveRunner(langRaw);
  if (!runner) {
    return {
      ok: false,
      output: '',
      exitCode: null,
      error: `Unsupported language: ${langRaw || '(none)'}. Supported: ${supportedLanguages().join(', ')}`,
      durationMs: 0,
      language: langRaw,
    };
  }
  return new Promise<CodeResult>((resolve) => {
    let stdout = '';
    let stderr = '';
    let finished = false;
    let timedOut = false;
    const MAX = 256 * 1024;
    let child;
    try {
      child = spawn(runner.command, runner.args, {
        cwd,
        env: { ...process.env },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      resolve({
        ok: false,
        output: '',
        exitCode: null,
        error: err instanceof Error ? err.message : String(err),
        durationMs: Date.now() - started,
        language: langRaw,
      });
      return;
    }
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
    }, timeoutMs);
    const finish = (exitCode: number | null, spawnError?: string) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      const chunks: string[] = [];
      if (stdout) chunks.push(stdout.replace(/\s+$/, ''));
      if (stderr) chunks.push(stderr.replace(/\s+$/, ''));
      if (timedOut) chunks.push(`[timed out after ${Math.round(timeoutMs / 1000)}s]`);
      if (spawnError) chunks.push(`[error] ${spawnError}`);
      const output = chunks.filter(Boolean).join('\n');
      resolve({
        ok: !spawnError && !timedOut && exitCode === 0,
        output,
        exitCode,
        error: spawnError,
        durationMs: Date.now() - started,
        language: langRaw,
      });
    };
    child.on('error', (err) => finish(null, err.message));
    child.stdout?.on('data', (d: Buffer) => {
      if (stdout.length < MAX) stdout += d.toString('utf8');
    });
    child.stderr?.on('data', (d: Buffer) => {
      if (stderr.length < MAX) stderr += d.toString('utf8');
    });
    child.on('close', (code) => finish(code));
    try {
      child.stdin?.end(code);
    } catch {
      // ignore
    }
  });
}
