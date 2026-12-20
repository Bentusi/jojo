import React from 'react';
import { render } from 'ink';
import { createInputBridge } from './input/mouse.ts';
import { JojoStore } from './store.ts';
import { App } from './ui/App.tsx';
import { PARROT_PALETTE, parrotPairs } from './ui/logo.ts';

process.stdout.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EPIPE') process.exit(0);
});

const VERSION = '1.0.0';

const HELP = `JOJO ${VERSION} — org-mode 终端编辑器 (Emacs/CUA 快捷键 · 鼠标 · 金太阳鹦鹉)

用法:
  jojo [文件.org]        打开 JOJO（每次启动显示欢迎页）
  jojo --logo            在终端打印金太阳鹦鹉像素 logo
  jojo --help            显示本帮助
  jojo --version         显示版本

环境变量:
  JOJO_DIR=~/some/dir    默认 org 目录（默认 ~/org）
  NO_COLOR=1             禁用彩色

默认目录: ~/org
最近文件与状态保存在 ~/.config/jojo/state.json
`;

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(
    h.length === 3
      ? h
          .split('')
          .map((c) => c + c)
          .join('')
      : h,
    16,
  );
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function printLogo(): void {
  const pairs = parrotPairs(0);
  for (const row of pairs) {
    let line = '';
    for (const cell of row) {
      const top = PARROT_PALETTE[cell.top] ?? { transparent: true, color: '' };
      const bottom = PARROT_PALETTE[cell.bottom] ?? { transparent: true, color: '' };
      if (top.transparent && bottom.transparent) {
        line += ' ';
      } else if (bottom.transparent) {
        const [r, g, b] = hexToRgb(top.color);
        line += `\x1b[38;2;${r};${g};${b}m▀\x1b[0m`;
      } else if (top.transparent) {
        const [r, g, b] = hexToRgb(bottom.color);
        line += `\x1b[38;2;${r};${g};${b}m▄\x1b[0m`;
      } else {
        const [r1, g1, b1] = hexToRgb(top.color);
        const [r2, g2, b2] = hexToRgb(bottom.color);
        line += `\x1b[38;2;${r1};${g1};${b1};48;2;${r2};${g2};${b2}m▀\x1b[0m`;
      }
    }
    process.stdout.write(line.trimEnd() + '\n');
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    process.stdout.write(HELP);
    return;
  }
  if (args.includes('--version') || args.includes('-v')) {
    process.stdout.write(`jojo ${VERSION}\n`);
    return;
  }
  if (args.includes('--logo')) {
    printLogo();
    return;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write('jojo 需要在交互式终端 (TTY) 中运行。使用 `jojo --help` 查看帮助。\n');
    process.exitCode = 1;
    return;
  }
  const fileArg = args.find((a) => !a.startsWith('-'));
  const store = new JojoStore({ initialFile: fileArg });
  store.viewport = {
    rows: process.stdout.rows || 24,
    cols: process.stdout.columns || 80,
  };
  const bridge = createInputBridge();
  const instance = render(<App store={store} bridge={bridge} />, {
    stdin: bridge.stdin as unknown as NodeJS.ReadableStream,
    stdout: process.stdout,
    stderr: process.stderr,
    alternateScreen: true,
    exitOnCtrlC: false,
    patchConsole: false,
    interactive: true,
    maxFps: 60,
  });
  const onSignal = () => {
    try {
      instance.unmount();
    } catch {
      // ignore
    }
  };
  process.on('SIGTERM', onSignal);
  process.on('SIGHUP', onSignal);
  try {
    await instance.waitUntilExit();
  } finally {
    process.off('SIGTERM', onSignal);
    process.off('SIGHUP', onSignal);
    bridge.dispose();
    try {
      process.stdout.write('\x1b[?25h');
    } catch {
      // ignore
    }
    // Ensure no stdin/timer handle keeps the process alive after the UI exits.
    try {
      process.stdin.pause();
    } catch {
      // ignore
    }
    process.exit(0);
  }
}

main().catch((err) => {
  try {
    process.stdout.write('\x1b[?25h\x1b[?1000l\x1b[?1003l\x1b[?1006l');
  } catch {
    // ignore
  }
  process.stderr.write(`jojo fatal: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exit(1);
});
