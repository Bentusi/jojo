#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const root = resolve(process.cwd());
const distJs = join(root, 'dist', 'jojo.js');
const nativeBin = join(root, 'dist', 'jojo');
const useNative = process.env.JOJO_SMOKE_JS ? false : existsSync(nativeBin);
const dist = useNative ? nativeBin : distJs;
if (!existsSync(dist)) {
  console.error('dist/jojo or dist/jojo.js not found. Run `npm run build:all` first.');
  process.exit(1);
}
const invoke = useNative ? JSON.stringify(dist) : `node ${JSON.stringify(dist)}`;
const socket = `jojo-smoke-${process.pid}`;
const tmp = mkdtempSync(join(tmpdir(), 'jojo-smoke-'));
const orgDir = join(tmp, 'org');
const cfgDir = join(tmp, 'config');
mkdirSync(orgDir, { recursive: true });
mkdirSync(cfgDir, { recursive: true });
const file = join(orgDir, 'smoke.org');
writeFileSync(
  file,
  [
    '* TODO Smoke task',
    '** Child heading',
    'body line',
    '* Table',
    '| a | b |',
    '|---+---|',
    '| 1 | 2 |',
    '#+TBLFM: $2=$1*10',
  ].join('\n') + '\n',
);
const secondFile = join(orgDir, 'second.org');
writeFileSync(secondFile, ['* Second file', 'hello tab bar'].join('\n') + '\n');

const tmux = (...args) => execFileSync('tmux', ['-L', socket, ...args], { encoding: 'utf8' });
const capture = () => {
  try {
    return tmux('capture-pane', '-t', 'smoke', '-p');
  } catch {
    return '';
  }
};
const waitFor = async (needle, timeout = 6000) => {
  const start = Date.now();
  let last = '';
  while (Date.now() - start < timeout) {
    last = capture();
    if (last.includes(needle)) return last;
    await sleep(120);
  }
  throw new Error(`Timed out waiting for ${JSON.stringify(needle)}\n--- last screen ---\n${last}`);
};
const send = (...keys) => tmux('send-keys', '-t', 'smoke', ...keys);
const sendHex = (str) => {
  const hex = [...Buffer.from(str)].map((b) => b.toString(16).padStart(2, '0'));
  tmux('send-keys', '-t', 'smoke', '-H', ...hex);
};
const firstRow = () => capture().split('\n')[0] ?? '';
/** Click a tab in the tab bar (SGR row 1) by label; button 0 = left, 1 = middle. */
const clickTab = (label, button) => {
  const row = firstRow();
  const at = row.indexOf(label);
  if (at < 0) throw new Error(`tab ${JSON.stringify(label)} is not in the tab bar: ${JSON.stringify(row)}`);
  sendHex(`\x1b[<${button};${at + 3};1M`);
};

let ok = false;
try {
  const env = `JOJO_DIR=${JSON.stringify(orgDir)} XDG_CONFIG_HOME=${JSON.stringify(cfgDir)}`;
  const cmd = `cd ${JSON.stringify(root)}; env ${env} ${invoke} ${JSON.stringify(file)}; set s $status; echo JOJO_EXIT:$s; sleep 5`;
  tmux('new-session', '-d', '-s', 'smoke', '-x', '100', '-y', '30');
  await sleep(250);
  tmux('send-keys', '-t', 'smoke', '-l', cmd);
  tmux('send-keys', '-t', 'smoke', 'Enter');

  let screen = await waitFor('J O J O');
  if (!screen.includes('最近文件')) throw new Error('welcome screen missing recents');
  if (!screen.includes('▀')) throw new Error('welcome screen missing pixel logo');

  send('Enter');
  await waitFor('* TODO Smoke task');
  send('C-c', 'C-t');
  await waitFor('* NEXT Smoke task');

  // Headings start folded; mouse click on the fold arrow at screen row 2,
  // column 5 (line number gutter) unfolds it.
  sendHex('\x1b[<0;5;2M');
  await waitFor('▾ * NEXT Smoke task');
  await waitFor('** Child heading');

  // Save and verify the file on disk
  send('C-x', 'C-s');
  await sleep(400);
  const disk = readFileSync(file, 'utf8');
  if (!disk.includes('* NEXT Smoke task')) throw new Error('save did not persist TODO change');

  // Tab bar: opening a second file adds a second tab, side by side with the first.
  send('C-x', 'C-f');
  await waitFor('Find file:');
  send('second.org');
  send('Enter');
  await waitFor('* Second file');
  await sleep(200);
  let tabRow = firstRow();
  if (!tabRow.includes('smoke.org') || !tabRow.includes('second.org')) {
    throw new Error(`tab bar should list both buffers: ${JSON.stringify(tabRow)}`);
  }

  // Left click on the other tab switches buffers.
  clickTab('smoke.org', 0);
  await waitFor(`Switched to ${file}`);
  if (!capture().includes('* NEXT Smoke task')) throw new Error('tab click did not show the smoke buffer');

  // M-2 jumps to the second tab, C-x Left cycles back.
  send('M-2');
  await waitFor(`Switched to ${secondFile}`);
  send('C-x', 'Left');
  await waitFor(`Switched to ${file}`);

  // Middle click closes a background tab and leaves the active buffer untouched.
  clickTab('second.org', 1);
  await waitFor(`Closed ${secondFile}`);
  tabRow = firstRow();
  if (tabRow.includes('second.org')) throw new Error(`middle click left the tab open: ${JSON.stringify(tabRow)}`);
  if (!tabRow.includes('smoke.org')) throw new Error('closing a background tab removed the active tab');
  if (!capture().includes('* NEXT Smoke task')) throw new Error('closing a background tab switched the buffer');

  // Move to table row and recalculate with C-c C-c
  send('C-x', 'C-f');
  await waitFor('Find file:');
  send('smoke.org');
  send('Enter');
  await waitFor('* NEXT Smoke task');
  // go to table line with M-x goto-line
  send('M-x');
  await waitFor('M-x 命令面板');
  send('g', 'o', 't', 'o');
  send('Enter');
  await waitFor('Goto line:');
  send('6');
  send('Enter');
  await sleep(250);
  send('C-c', 'C-c');
  await waitFor('Table recalculated');
  send('C-x', 'C-s');
  await sleep(400);
  const disk2 = readFileSync(file, 'utf8');
  if (!disk2.includes('| 10 |')) throw new Error('table formula did not recalculate/save');

  // Built-in command line completion: C-x C-f live suggestions + Tab + Enter
  send('C-x', 'C-f');
  await waitFor('Find file:');
  await waitFor('补全 (');
  send('s', 'm');
  await waitFor('smoke.org');
  send('Tab');
  await sleep(250);
  send('Enter');
  await waitFor('Opened ');

  // Quit cleanly
  send('C-x', 'C-c');
  await waitFor('JOJO_EXIT:0', 6000);
  ok = true;
  console.log(
    `SMOKE PASS (${useNative ? 'native dist/jojo' : 'node dist/jojo.js'}): welcome, editor, C-c C-t, mouse fold click, save, tab bar click/keys/middle-click close, table recalc, autocomplete, quit`,
  );
} finally {
  try {
    tmux('kill-server');
  } catch {
    // ignore
  }
  rmSync(tmp, { recursive: true, force: true });
  if (!ok) process.exitCode = 1;
}
