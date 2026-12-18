import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JojoStore } from '../src/store.ts';
import type { InkKey } from '../src/input/keys.ts';
import { buildView } from '../src/ui/view.ts';
import { strWidth } from '../src/text.ts';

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

function typeText(store: JojoStore, text: string) {
  for (const ch of Array.from(text)) press(store, ch);
}

function styleAtCell(view: ReturnType<typeof buildView>, x: number, y: number) {
  let cx = 0;
  for (const sp of view.lines[y] ?? []) {
    const w = strWidth(sp.text);
    if (x >= cx && x < cx + w) return sp.style;
    cx += w;
  }
  return undefined;
}

test('view exposes IME cursor position for editor and input overlays', () => {
  const root = mkdtempSync(join(tmpdir(), 'jojo-cursor-'));
  const orgPath = join(root, 'org');
  const configPath = join(root, 'config');
  mkdirSync(orgPath, { recursive: true });
  mkdirSync(configPath, { recursive: true });
  const savedEnv = {
    JOJO_DIR: process.env.JOJO_DIR,
    XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
    WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY,
    DISPLAY: process.env.DISPLAY,
  };
  process.env.JOJO_DIR = orgPath;
  process.env.XDG_CONFIG_HOME = configPath;
  process.env.WAYLAND_DISPLAY = '';
  process.env.DISPLAY = '';
  try {
    const file = join(orgPath, 'cursor.org');
    writeFileSync(file, ['你好 world', '\tTabbed', 'third line'].join('\n') + '\n', 'utf8');
    const store = new JojoStore();
    store.setViewport(24, 80);

    // Welcome screen has no editing cursor: the real cursor is hidden.
    let view = buildView(store, 80, 24, 0);
    assert.equal(view.cursor, undefined);

    // The welcome screen reuses the minibuffer line: the typed filename and
    // cursor must be visible at the bottom instead of being swallowed by the
    // welcome hint bar.
    store.findFilePrompt();
    typeText(store, '新文件.org');
    view = buildView(store, 80, 24, 0);
    const welcomePromptLine = view.lines[23].map((sp) => sp.text).join('');
    assert.match(welcomePromptLine, /Find file: 新文件\.org/);
    assert.equal(view.cursor?.y, 23);
    assert.equal(view.cursor?.x, strWidth('Find file: 新文件.org'));
    press(store, '', { escape: true });
    assert.equal(store.overlay, null);

    press(store, 'x');
    store.loadFile(file);
    view = buildView(store, 80, 24, 0);
    // Gutter is 6 cells wide (3 line-number digits + space + fold area) and
    // the body starts on row 1 below the header.
    assert.deepEqual(view.cursor, { x: 6, y: 1 });
    assert.equal(styleAtCell(view, 6, 1)?.inverse, true);

    // Wide CJK characters: cursor advances by their display width, not codepoints.
    store.placeCursor(0, 1);
    view = buildView(store, 80, 24, 0);
    assert.deepEqual(view.cursor, { x: 8, y: 1 });
    store.placeCursor(0, 2);
    view = buildView(store, 80, 24, 0);
    assert.deepEqual(view.cursor, { x: 10, y: 1 });
    assert.equal(styleAtCell(view, 10, 1)?.inverse, true);

    // Tabs render as 4 cells; cursor after the tab sits at column +4.
    store.placeCursor(1, 1);
    view = buildView(store, 80, 24, 0);
    assert.deepEqual(view.cursor, { x: 10, y: 2 });

    // End-of-line cursor uses the virtual trailing cell.
    store.placeCursor(2, 'third line'.length);
    view = buildView(store, 80, 24, 0);
    assert.deepEqual(view.cursor, { x: 16, y: 3 });
    assert.equal(styleAtCell(view, 16, 3)?.inverse, true);

    // Minibuffer: cursor follows prompt + typed CJK text on the echo line.
    store.findFilePrompt();
    typeText(store, '中文');
    view = buildView(store, 80, 24, 0);
    assert.equal(view.cursor?.y, 23);
    assert.equal(view.cursor?.x, strWidth('Find file: 中文'));
    assert.equal(styleAtCell(view, view.cursor!.x, 23)?.inverse, true);
    press(store, '', { escape: true });
    assert.equal(store.overlay, null);

    // Incremental search: IME input goes to the search query in the echo line.
    press(store, 's', { ctrl: true });
    typeText(store, '你好');
    view = buildView(store, 80, 24, 0);
    assert.equal(view.cursor?.y, 23);
    assert.equal(view.cursor?.x, strWidth('I-search: 你好'));
    press(store, '', { escape: true });

    // Modal query inputs (M-x palette and file picker) place the cursor at the
    // trailing inverse cell of the query.
    store.openPalette();
    typeText(store, '中文');
    view = buildView(store, 80, 24, 0);
    assert.ok(view.cursor);
    assert.equal(styleAtCell(view, view.cursor!.x, view.cursor!.y)?.inverse, true);
    press(store, '', { escape: true });

    store.openFilePicker();
    typeText(store, '中文');
    view = buildView(store, 80, 24, 0);
    assert.ok(view.cursor);
    assert.equal(styleAtCell(view, view.cursor!.x, view.cursor!.y)?.inverse, true);
    press(store, '', { escape: true });

    // Non-input modals hide the real cursor.
    store.openHelp();
    view = buildView(store, 80, 24, 0);
    assert.equal(view.cursor, undefined);
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
