import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JojoStore } from '../src/store.ts';
import type { InkKey } from '../src/input/keys.ts';
import { buildView } from '../src/ui/view.ts';
import { dispatchMouse } from '../src/ui/mouse.ts';
import { THEME } from '../src/ui/theme.ts';

const baseKey = (over: Partial<InkKey> = {}): InkKey => ({
  upArrow: false,
  downArrow: false,
  leftArrow: false,
  rightArrow: false,
  pageDown: false,
  pageUp: false,
  home: false,
  end: false,
  return: false,
  escape: false,
  ctrl: false,
  shift: false,
  tab: false,
  backspace: false,
  delete: false,
  meta: false,
  ...over,
});

function press(store: JojoStore, input: string, over: Partial<InkKey> = {}) {
  store.handleKey(input, baseKey(over));
}

function overlayKind(store: JojoStore): string | undefined {
  const o = store.overlay as { kind?: string } | null;
  return o?.kind;
}

function lineText(store: JojoStore, cols: number, rows: number, y: number): string {
  return buildView(store, cols, rows, 0)
    .lines[y]!.map((s) => s.text)
    .join('');
}

/** Hit regions of the tab bar (row 0), left to right. */
function tabRegions(store: JojoStore, cols: number, rows: number) {
  return buildView(store, cols, rows, 0).regions.filter((r) => r.y === 0);
}

const savedEnv = {
  JOJO_DIR: process.env.JOJO_DIR,
  XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
  WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY,
  DISPLAY: process.env.DISPLAY,
};

let orgPath = '';

function setupEnv() {
  const root = mkdtempSync(join(tmpdir(), 'jojo-tabs-'));
  orgPath = join(root, 'org');
  const configPath = join(root, 'config');
  mkdirSync(orgPath, { recursive: true });
  mkdirSync(configPath, { recursive: true });
  process.env.JOJO_DIR = orgPath;
  process.env.XDG_CONFIG_HOME = configPath;
  // keep clipboard operations deterministic and offline
  process.env.WAYLAND_DISPLAY = '';
  process.env.DISPLAY = '';
  return root;
}

function restoreEnv() {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

/** Open three named files; the last one ends up active, in tab order. */
function openThree(store: JojoStore): string[] {
  const files = ['alpha.org', 'beta.org', 'gamma.org'].map((n) => join(orgPath, n));
  files.forEach((f, i) => writeFileSync(f, `* File ${i + 1}\nbody ${i + 1}\n`, 'utf8'));
  for (const f of files) store.loadFile(f);
  store.mode = 'editor';
  return files;
}

test('tab bar lists every open buffer and highlights the active one', () => {
  setupEnv();
  try {
    const store = new JojoStore();
    store.setViewport(30, 100);
    const [a, , c] = openThree(store);

    // Row 0 is the tab bar.
    const row = lineText(store, 100, 30, 0);
    assert.match(row, /alpha\.org/);
    assert.match(row, /beta\.org/);
    assert.match(row, /gamma\.org/);
    assert.equal(store.activeTabIndex, 2);

    const spans = buildView(store, 100, 30, 0).lines[0];
    const activeSpan = spans.find((s) => s.text.includes('gamma.org'));
    assert.equal(activeSpan?.style?.bg, THEME.selectedBg);
    const otherSpan = spans.find((s) => s.text.includes('alpha.org'));
    assert.notEqual(otherSpan?.style?.bg, THEME.selectedBg);

    // Closing a tab removes it from the bar and keeps the active buffer.
    store.killBufferAt(1);
    assert.deepEqual(
      store.buffers.map((d) => d.path),
      [a, c],
    );
    assert.equal(store.doc!.path, c);
    assert.doesNotMatch(lineText(store, 100, 30, 0), /beta\.org/);
  } finally {
    restoreEnv();
  }
});

test('clicking a tab switches buffers, middle click closes it', () => {
  setupEnv();
  try {
    const store = new JojoStore();
    store.setViewport(30, 100);
    const [, b, c] = openThree(store);
    assert.equal(store.doc!.path, c);

    let tabs = tabRegions(store, 100, 30);
    assert.equal(tabs.length, 3);
    dispatchMouse(store, { type: 'click', x: tabs[1]!.x + 1, y: 0, button: 0 }, 100, 30);
    assert.equal(store.doc!.path, b);

    // Clicking the active tab is a no-op.
    tabs = tabRegions(store, 100, 30);
    dispatchMouse(store, { type: 'click', x: tabs[1]!.x + 1, y: 0, button: 0 }, 100, 30);
    assert.equal(store.doc!.path, b);
    assert.equal(store.buffers.length, 3);

    // Middle click closes an untouched tab without moving away from the active one.
    tabs = tabRegions(store, 100, 30);
    dispatchMouse(store, { type: 'click', x: tabs[0]!.x + 1, y: 0, button: 1 }, 100, 30);
    assert.equal(store.buffers.length, 2);
    assert.deepEqual(
      store.buffers.map((d) => d.path),
      [b, c],
    );
    assert.equal(store.doc!.path, b);
    assert.doesNotMatch(lineText(store, 100, 30, 0), /alpha\.org/);
  } finally {
    restoreEnv();
  }
});

test("middle click on a dirty tab asks first; Save writes, Don't Save discards", () => {
  setupEnv();
  try {
    const store = new JojoStore();
    store.setViewport(30, 100);
    const [a, b] = openThree(store);
    store.loadFile(a);
    press(store, 'X');
    assert.equal(store.doc!.path, a);
    assert.equal(store.doc!.modified, true);
    assert.match(lineText(store, 100, 30, 0), /alpha\.org ●/);

    const tabs = tabRegions(store, 100, 30);
    assert.equal(tabs.length, 3);
    dispatchMouse(store, { type: 'click', x: tabs[0]!.x + 1, y: 0, button: 1 }, 100, 30);
    assert.equal(overlayKind(store), 'confirm');
    assert.equal(store.buffers.length, 3);

    // Cancel keeps the buffer and its unsaved edit.
    press(store, 'c');
    assert.equal(store.overlay, null);
    assert.equal(store.buffers.length, 3);
    assert.equal(store.doc!.path, a);

    // Don't Save drops the buffer and lands on its neighbour.
    dispatchMouse(store, { type: 'click', x: tabs[0]!.x + 1, y: 0, button: 1 }, 100, 30);
    assert.equal(overlayKind(store), 'confirm');
    press(store, 'n');
    assert.equal(store.buffers.length, 2);
    assert.equal(store.doc!.path, b);
    assert.doesNotMatch(readFileSync(a, 'utf8'), /^X/);

    // The Save choice writes the buffer before the tab goes away.
    const gamma = join(orgPath, 'gamma.org');
    store.loadFile(gamma);
    press(store, 'Z');
    assert.equal(store.doc!.modified, true);
    const dirty = tabRegions(store, 100, 30);
    dispatchMouse(store, { type: 'click', x: dirty[dirty.length - 1]!.x + 1, y: 0, button: 1 }, 100, 30);
    assert.equal(overlayKind(store), 'confirm');
    press(store, 'y');
    assert.equal(store.buffers.length, 1);
    assert.equal(store.doc!.path, b);
    assert.match(readFileSync(gamma, 'utf8'), /^Z/);
  } finally {
    restoreEnv();
  }
});

test('C-x LEFT / C-x RIGHT cycle tabs and M-1…M-9 jump to one', () => {
  setupEnv();
  try {
    const store = new JojoStore();
    store.setViewport(30, 100);
    const [a, b, c] = openThree(store);
    assert.equal(store.doc!.path, c);

    press(store, 'x', { ctrl: true });
    press(store, '', { rightArrow: true });
    assert.equal(store.doc!.path, a);
    press(store, 'x', { ctrl: true });
    press(store, '', { leftArrow: true });
    assert.equal(store.doc!.path, c);
    press(store, 'x', { ctrl: true });
    press(store, 'o');
    assert.equal(store.doc!.path, a);

    press(store, '3', { meta: true });
    assert.equal(store.doc!.path, c);
    press(store, '2', { meta: true });
    assert.equal(store.doc!.path, b);

    // A number past the last tab reports instead of switching.
    press(store, '7', { meta: true });
    assert.equal(store.doc!.path, b);
    assert.equal(store.message?.tone, 'error');
  } finally {
    restoreEnv();
  }
});

test('tabs that do not fit collapse into a +N marker around the active tab', () => {
  setupEnv();
  try {
    const store = new JojoStore();
    store.setViewport(30, 40);
    const names = ['one.org', 'two.org', 'three.org', 'four.org', 'five.org', 'six.org', 'seven.org', 'eight.org'];
    for (const n of names) {
      const f = join(orgPath, n);
      writeFileSync(f, `* ${n}\n`, 'utf8');
      store.loadFile(f);
    }
    store.mode = 'editor';
    assert.equal(store.activeTabIndex, names.length - 1);

    const row = lineText(store, 40, 30, 0);
    assert.match(row, /eight\.org/, 'the active tab stays visible');
    assert.match(row, /\+\d/, 'hidden tabs are counted');
    assert.doesNotMatch(row, /one\.org/, 'leading tabs are scrolled out');
    assert.equal(buildView(store, 40, 30, 0).lines.length, 30);

    // Cycling the active tab scrolls the window along with it.
    press(store, 'x', { ctrl: true });
    press(store, '', { leftArrow: true });
    assert.equal(store.doc!.path, join(orgPath, 'seven.org'));
    assert.match(lineText(store, 40, 30, 0), /seven\.org/);
  } finally {
    restoreEnv();
  }
});

test('same-named files get distinct, clickable tabs', () => {
  setupEnv();
  try {
    const store = new JojoStore();
    store.setViewport(30, 100);
    mkdirSync(join(orgPath, 'work'), { recursive: true });
    const a = join(orgPath, 'todo.org');
    const b = join(orgPath, 'work', 'todo.org');
    writeFileSync(a, '* Root todo\n', 'utf8');
    writeFileSync(b, '* Work todo\n', 'utf8');
    store.loadFile(a);
    store.loadFile(b);
    store.mode = 'editor';

    // Enough parent directory to tell them apart, not the whole path.
    assert.deepEqual(store.tabLabels(), ['org/todo.org', 'work/todo.org']);
    const row = lineText(store, 100, 30, 0);
    assert.match(row, /org\/todo\.org/);
    assert.match(row, /work\/todo\.org/);

    const tabs = tabRegions(store, 100, 30);
    dispatchMouse(store, { type: 'click', x: tabs[1]!.x + 1, y: 0, button: 0 }, 100, 30);
    assert.equal(store.doc!.path, b);

    // Clipped path tabs keep their tail so the file name stays readable.
    const narrow = lineText(store, 44, 30, 0);
    assert.match(narrow, /todo\.org/, 'the tail of a clipped label survives');
  } finally {
    restoreEnv();
  }
});

test('switch-to-buffer picks a tab from the minibuffer', () => {
  setupEnv();
  try {
    const store = new JojoStore();
    store.setViewport(30, 100);
    const [a, , c] = openThree(store);
    assert.equal(store.doc!.path, c);

    const cmds = store.getCommands();
    const ids = cmds.map((cmd) => cmd.id);
    for (const id of ['next-tab', 'previous-tab', 'switch-to-buffer', 'close-tab']) {
      assert.ok(ids.includes(id), `${id} is reachable from M-x`);
    }

    store.switchToBufferPrompt();
    assert.equal(overlayKind(store), 'minibuffer');
    const o = store.overlay as Extract<NonNullable<JojoStore['overlay']>, { kind: 'minibuffer' }>;
    const items = o.completions ?? [];
    assert.deepEqual(items, ['alpha.org', 'beta.org', 'gamma.org']);
    store.clickCompletion(items.indexOf('alpha.org'));
    assert.equal(store.doc!.path, a);
    assert.equal(store.overlay, null);
  } finally {
    restoreEnv();
  }
});
