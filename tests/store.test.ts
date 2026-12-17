import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JojoStore } from '../src/store.ts';
import type { InkKey } from '../src/input/keys.ts';
import { buildView } from '../src/ui/view.ts';
import { dispatchMouse } from '../src/ui/mouse.ts';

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

function overlayKind(store: JojoStore): string | undefined {
  const o = store.overlay as { kind?: string } | null;
  return o?.kind;
}

const savedEnv = {
  JOJO_DIR: process.env.JOJO_DIR,
  XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
  WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY,
  DISPLAY: process.env.DISPLAY,
};

let orgPath = '';
let configPath = '';

function setupEnv() {
  const root = mkdtempSync(join(tmpdir(), 'jojo-test-'));
  orgPath = join(root, 'org');
  configPath = join(root, 'config');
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

test('store editing, Emacs chords, prompts and save', () => {
  setupEnv();
  try {
    const file = join(orgPath, 'notes.org');
    writeFileSync(file, '* TODO Task :a:\nbody line\n', 'utf8');
    const store = new JojoStore();
    store.setViewport(30, 100);
    assert.equal(store.mode, 'welcome');
    press(store, 'x');
    assert.equal(store.mode, 'editor');
    store.loadFile(file);
    assert.equal(store.doc!.path, file);

    // C-c C-t cycles TODO
    press(store, 'c', { ctrl: true });
    assert.deepEqual(store.pendingKeys, ['C-c']);
    press(store, 't', { ctrl: true });
    assert.equal(store.doc!.lines[0], '* NEXT Task :a:');
    assert.equal(store.pendingKeys.length, 0);

    // C-c C-s prompt with replaceOnType default and +3d
    press(store, 'c', { ctrl: true });
    press(store, 's', { ctrl: true });
    assert.equal((store.overlay as { kind?: string } | null)?.kind, 'minibuffer');
    typeText(store, '+3d');
    press(store, '', { return: true });
    assert.equal(store.overlay, null);
    assert.match(store.doc!.lines[1], /^SCHEDULED: <\d{4}-\d{2}-\d{2} \w{3}>$/);

    // C-c p priority prompt
    store.placeCursor(0, 0);
    press(store, 'c', { ctrl: true });
    press(store, 'p');
    assert.equal(overlayKind(store), 'minibuffer');
    typeText(store, 'A');
    press(store, '', { return: true });
    assert.equal(store.doc!.lines[0], '* NEXT [#A] Task :a:');

    // C-c C-q tags prompt replaces existing tags on typing
    press(store, 'c', { ctrl: true });
    press(store, 'q', { ctrl: true });
    typeText(store, 'work:urgent');
    press(store, '', { return: true });
    assert.equal(store.doc!.lines[0], '* NEXT [#A] Task :work:urgent:');

    // C-x C-s saves
    press(store, 'x', { ctrl: true });
    press(store, 's', { ctrl: true });
    const disk = readFileSync(file, 'utf8');
    assert.match(disk, /SCHEDULED:/);
    assert.match(disk, /\* NEXT \[#A\] Task :work:urgent:/);
    assert.equal(store.doc!.modified, false);
    // recents persisted
    const state = JSON.parse(readFileSync(join(configPath, 'jojo', 'state.json'), 'utf8'));
    assert.ok(state.recentFiles.includes(file));

    // Undo/redo
    store.placeCursor(0, 2);
    typeText(store, 'ZZ');
    assert.match(store.doc!.lines[0], /ZZ/);
    const before = store.doc!.lines[0];
    press(store, 'z', { ctrl: true });
    assert.notEqual(store.doc!.lines[0], before);
    press(store, 'y', { ctrl: true });
    assert.equal(store.doc!.lines[0], before);
  } finally {
    restoreEnv();
  }
});

test('CUA selection, copy, paste and cut', () => {
  setupEnv();
  try {
    const file = join(orgPath, 'cua.org');
    writeFileSync(file, 'alpha beta\nsecond\n', 'utf8');
    const store = new JojoStore();
    store.setViewport(30, 100);
    press(store, 'x');
    store.loadFile(file);
    // C-SPC then C-f x5 selects "alpha"
    press(store, ' ', { ctrl: true });
    for (let i = 0; i < 5; i++) press(store, 'f', { ctrl: true });
    assert.equal(store.getSelectedText(store.doc!), 'alpha');
    // C-c copies instead of acting as a prefix when selection is active
    press(store, 'c', { ctrl: true });
    assert.equal(store.clipboard, 'alpha');
    assert.equal(store.pendingKeys.length, 0);
    // arrow clears selection after copy
    press(store, 'e', { ctrl: true });
    assert.equal(store.doc!.selection, null);
    press(store, 'v', { ctrl: true });
    assert.equal(store.doc!.lines[0], 'alpha betaalpha');
    press(store, 'z', { ctrl: true });
    assert.equal(store.doc!.lines[0], 'alpha beta');
    // shift selection + cut
    press(store, 'a', { ctrl: true });
    press(store, '', { rightArrow: true, shift: true });
    press(store, '', { rightArrow: true, shift: true });
    press(store, 'x', { ctrl: true });
    assert.equal(store.clipboard, 'al');
    assert.equal(store.doc!.lines[0], 'pha beta');
    // C-g clears selection
    press(store, ' ', { ctrl: true });
    press(store, 'f', { ctrl: true });
    press(store, 'g', { ctrl: true });
    assert.equal(store.doc!.selection, null);
  } finally {
    restoreEnv();
  }
});

test('folding, cyclic TODO preserves fold, table recalc, clocking and code blocks', async () => {
  setupEnv();
  try {
    const file = join(orgPath, 'work.org');
    writeFileSync(
      file,
      [
        '* TODO Parent',
        '** Child',
        'body',
        '* Table',
        '| Name | Qty | Price | Total |',
        '|------+-----+-------+-------|',
        '| Apple | 2 | 3 | |',
        '| Pear | 4 | 5 | |',
        '#+TBLFM: $4=$2*$3',
        '* Code',
        '#+BEGIN_SRC sh',
        'echo hi-jojo',
        '#+END_SRC',
      ].join('\n') + '\n',
      'utf8',
    );
    const store = new JojoStore();
    store.setViewport(30, 100);
    press(store, 'x');
    store.loadFile(file);

    // TAB folds parent, C-c C-t on folded heading keeps it folded
    press(store, '', { tab: true });
    assert.ok(store.doc!.folds.has(0));
    press(store, 'c', { ctrl: true });
    press(store, 't', { ctrl: true });
    assert.equal(store.doc!.lines[0], '* NEXT Parent');
    assert.ok(store.doc!.folds.has(0));

    // Table recalc from a body row
    store.placeCursor(6, 0);
    press(store, 'c', { ctrl: true });
    press(store, 'c', { ctrl: true });
    assert.equal(store.doc!.lines[6].trim(), '| Apple |   2 |     3 |     6 |');
    assert.equal(store.doc!.lines[7].trim(), '| Pear  |   4 |     5 |    20 |');
    assert.match(store.doc!.lines[4], /\| Name\s+\| Qty/);

    // Table Tab adds row when at last cell, Enter in table adds row
    store.placeCursor(7, 0);
    press(store, '', { tab: true }); // cell Qty
    assert.equal(store.doc!.lines[7].trim(), '| Pear  |   4 |     5 |    20 |');

    // Clock in/out under first heading
    store.placeCursor(0, 0);
    press(store, 'c', { ctrl: true });
    press(store, 'x', { ctrl: true });
    press(store, 'i', { ctrl: true });
    assert.ok(store.activeClock);
    assert.match(store.doc!.lines[1], /^CLOCK: \[\d{4}-\d{2}-\d{2}/);
    press(store, 'c', { ctrl: true });
    press(store, 'x', { ctrl: true });
    press(store, 'o', { ctrl: true });
    assert.equal(store.activeClock, null);
    assert.match(store.doc!.lines[1], /^CLOCK: .*--.*=>\s+\d+:\d{2}$/);

    // Code block execution
    const codeLine = store.doc!.lines.findIndex((l) => l === 'echo hi-jojo');
    store.placeCursor(codeLine, 2);
    await store.executeBlockAtCursor();
    assert.equal(overlayKind(store), 'output');
    const resIdx = store.doc!.lines.indexOf('#+RESULTS:');
    assert.ok(resIdx > codeLine);
    assert.equal(store.doc!.lines[resIdx + 1], ': hi-jojo');
    press(store, '', { escape: true });
    assert.equal(store.overlay, null);

    // Save and verify results persisted
    press(store, 'x', { ctrl: true });
    press(store, 's', { ctrl: true });
    assert.match(readFileSync(file, 'utf8'), /#\+RESULTS:\n: hi-jojo/);
  } finally {
    restoreEnv();
  }
});

test('agenda, search and mouse regions', () => {
  setupEnv();
  try {
    const file = join(orgPath, 'agenda.org');
    writeFileSync(
      file,
      ['* TODO Alpha', '** Child text', '* TODO Beta', 'DEADLINE: <2020-01-01 Wed>'].join('\n') + '\n',
      'utf8',
    );
    const store = new JojoStore();
    store.setViewport(30, 100);
    press(store, 'x');
    store.loadFile(file);
    store.save();

    // Line numbers are displayed in the left gutter
    let view = buildView(store, 100, 30, 0);
    const firstLineText = view.lines[1].map((s) => s.text).join('');
    assert.match(firstLineText, /^\s*1\s/);
    assert.match(firstLineText, /\* TODO Alpha/);

    // Mouse click on fold arrow of line 0 (in the gutter after the line number)
    const foldRegion = view.regions.find((r) => r.y === 1 && r.hint?.includes('fold'));
    assert.ok(foldRegion, 'fold region exists');
    assert.ok(foldRegion!.x > 0);
    dispatchMouse(store, { type: 'click', x: foldRegion!.x, y: 1 }, 100, 30);
    assert.ok(store.doc!.folds.has(0));

    // Line numbers can be toggled from the command palette
    store.toggleLineNumbers();
    const viewNoNums = buildView(store, 100, 30, 0);
    assert.doesNotMatch(viewNoNums.lines[1].map((s) => s.text).join(''), /^\s*1\s/);
    store.toggleLineNumbers();

    // Mouse click on TODO token
    view = buildView(store, 100, 30, 0);
    const todoRegion = view.regions.find((r) => r.hint === 'Click to cycle TODO');
    assert.ok(todoRegion);
    dispatchMouse(store, { type: 'click', x: todoRegion!.x, y: todoRegion!.y }, 100, 30);
    assert.equal(store.doc!.lines[0], '* NEXT Alpha');

    // Search C-s "Beta" jumps to line 2, Esc restores
    store.placeCursor(0, 0);
    const foldsBefore = [...store.doc!.folds];
    press(store, 's', { ctrl: true });
    typeText(store, 'Beta');
    assert.equal(store.doc!.cursor.line, 2);
    press(store, '', { escape: true });
    assert.deepEqual(store.doc!.cursor, { line: 0, col: 0 });
    assert.deepEqual([...store.doc!.folds], foldsBefore);

    // Agenda opens and includes both TODOs; jump to Beta
    store.doc!.modified = false;
    press(store, 'c', { ctrl: true });
    press(store, 'a', { ctrl: true });
    assert.equal(store.mode, 'agenda');
    assert.ok(store.agendaEntries.some((e) => e.title === 'Beta' && e.kind === 'DEADLINE'));
    const idx = store.agendaEntries.findIndex((e) => e.title === 'Alpha' || e.title === 'NEXT Alpha');
    store.agendaSelected = Math.max(0, idx);
    const target = store.agendaEntries.find((e) => e.title === 'Alpha') ?? store.agendaEntries[0];
    store.jumpToAgendaEntry(target);
    assert.equal(store.mode, 'editor');
    assert.equal(store.doc!.cursor.line, 0);

    // Mouse wheel scrolls the editor when content overflows
    const longLines: string[] = [];
    for (let i = 0; i < 60; i++) longLines.push(`line ${i}`);
    writeFileSync(join(orgPath, 'long.org'), longLines.join('\n') + '\n');
    store.loadFile(join(orgPath, 'long.org'));
    store.scrollTop = 0;
    dispatchMouse(store, { type: 'wheel', x: 5, y: 5, delta: 1 }, 100, 30);
    assert.ok(store.scrollTop > 0);
  } finally {
    restoreEnv();
  }
});

test('new note and file picker data', () => {
  setupEnv();
  try {
    const store = new JojoStore();
    store.setViewport(30, 100);
    press(store, 'x');
    store.createNewNote();
    assert.equal(store.mode, 'editor');
    assert.ok(store.doc!.path!.endsWith('.org'));
    assert.equal(store.doc!.modified, true);
    assert.match(store.doc!.lines[0], /^\* \d{4}-\d{2}-\d{2}/);
    store.save();
    assert.ok(existsSync(store.doc!.path!));
    store.openFilePicker();
    assert.equal(overlayKind(store), 'filePicker');
    assert.ok(store.filteredFiles().some((f) => f.path === store.doc!.path));
    press(store, '', { escape: true });
    assert.equal(store.overlay, null);
  } finally {
    restoreEnv();
  }
});

test('minibuffer path completion: live suggestions, Tab, Enter and mouse click', () => {
  setupEnv();
  try {
    const smoke = join(orgPath, 'smoke.org');
    writeFileSync(smoke, '* TODO Smoke\n', 'utf8');
    mkdirSync(join(orgPath, 'sub'));
    const inner = join(orgPath, 'sub', 'inner.org');
    writeFileSync(inner, '* Inner\n', 'utf8');
    const store = new JojoStore();
    store.setViewport(30, 100);
    press(store, 'x');

    // Open prompt: live completions computed for the default directory
    store.findFilePrompt();
    assert.equal(overlayKind(store), 'minibuffer');
    let o = store.overlay as Extract<NonNullable<JojoStore['overlay']>, { kind: 'minibuffer' }>;
    assert.ok((o.completions ?? []).some((c) => c.endsWith('smoke.org')));
    // Typing replaces the default and recomputes suggestions
    typeText(store, 'sm');
    o = store.overlay as typeof o;
    assert.equal(o.value, 'sm');
    assert.deepEqual(o.completions, [smoke]);
    assert.equal(o.completionIndex, -1);
    // Tab completes to the candidate; Enter submits it
    press(store, '', { tab: true });
    o = store.overlay as typeof o;
    assert.equal(o.value, smoke);
    assert.equal(o.completionIndex, 0);
    press(store, '', { return: true });
    assert.equal(store.mode, 'editor');
    assert.equal(store.doc!.path, smoke);
    assert.equal(overlayKind(store), undefined);

    // Directory traversal: Tab on directory enters it and lists children
    store.findFilePrompt();
    typeText(store, 'sub');
    let o2 = store.overlay as typeof o;
    assert.deepEqual(o2.completions, [join(orgPath, 'sub') + '/']);
    press(store, '', { tab: true });
    o2 = store.overlay as typeof o;
    assert.equal(o2.value, join(orgPath, 'sub') + '/');
    assert.deepEqual(o2.completions, [inner]);
    typeText(store, 'in');
    press(store, '', { tab: true });
    press(store, '', { return: true });
    assert.equal(store.doc!.path, inner);

    // Mouse click on a completion candidate submits it
    store.loadFile(smoke);
    store.findFilePrompt();
    typeText(store, 'sm');
    const view = buildView(store, 100, 30, 0);
    const region = view.regions.find((r) => r.hint === smoke);
    assert.ok(region, 'completion popup region exists');
    dispatchMouse(store, { type: 'click', x: region!.x + 1, y: region!.y }, 100, 30);
    assert.equal(store.doc!.path, smoke);
  } finally {
    restoreEnv();
  }
});

test('completion in priority, tags, date prompts and M-x / file picker', () => {
  setupEnv();
  try {
    const file = join(orgPath, 'comp.org');
    writeFileSync(file, '* TODO Comp :work:\n* TODO Other :home:\n', 'utf8');
    const store = new JojoStore();
    store.setViewport(30, 100);
    press(store, 'x');
    store.loadFile(file);

    // Priority prompt: live candidates A/B/C, Tab fills
    store.placeCursor(0, 0);
    press(store, 'c', { ctrl: true });
    press(store, 'p');
    let o = store.overlay as Extract<NonNullable<JojoStore['overlay']>, { kind: 'minibuffer' }>;
    assert.deepEqual(o.completions, ['A', 'B', 'C']);
    press(store, '', { tab: true });
    assert.equal((store.overlay as typeof o).value, 'A');
    press(store, '', { return: true });
    assert.equal(store.doc!.lines[0], '* TODO [#A] Comp :work:');

    // Tags prompt: suggests existing document tags and completes last segment
    press(store, 'c', { ctrl: true });
    press(store, 'q', { ctrl: true });
    typeText(store, 'ur');
    o = store.overlay as typeof o;
    assert.deepEqual(o.completions, []);
    typeText(store, 'gent');
    press(store, '', { return: true });
    assert.equal(store.doc!.lines[0], '* TODO [#A] Comp :urgent:');
    // Now 'urgent' exists as a known tag and completes from another heading
    store.placeCursor(1, 0);
    press(store, 'c', { ctrl: true });
    press(store, 'q', { ctrl: true });
    assert.ok(((store.overlay as typeof o).completions ?? []).includes('home'));
    typeText(store, 'ur');
    assert.ok(((store.overlay as typeof o).completions ?? []).includes('urgent'));
    press(store, '', { tab: true });
    assert.equal((store.overlay as typeof o).value, 'urgent');
    press(store, '', { return: true });
    assert.equal(store.doc!.lines[1], '* TODO Other :urgent:');

    // Schedule prompt: date candidates
    store.placeCursor(0, 0);
    store.schedulePrompt();
    o = store.overlay as typeof o;
    assert.ok((o.completions ?? []).includes('today'));
    typeText(store, '+3');
    press(store, '', { tab: true });
    assert.equal((store.overlay as typeof o).value, '+3d');
    press(store, '', { return: true });
    assert.match(store.doc!.lines[1], /^SCHEDULED: </);

    // M-x palette: Tab completes common prefix / command name
    store.openPalette();
    typeText(store, 'org-ag');
    press(store, '', { tab: true });
    assert.equal((store.overlay as Extract<NonNullable<JojoStore['overlay']>, { kind: 'palette' }>).query, 'org-agenda');
    press(store, '', { escape: true });
    assert.equal(store.overlay, null);

    // File picker: Tab completes the highlighted filename into the filter
    store.openFilePicker();
    press(store, '', { tab: true });
    const fp = store.overlay as unknown as { query: string };
    assert.ok(fp.query.endsWith('.org'));
    press(store, '', { escape: true });
  } finally {
    restoreEnv();
  }
});

test('lowercase #+begin_src block executes and updates #+results', async () => {
  setupEnv();
  try {
    const file = join(orgPath, 'lower.org');
    writeFileSync(
      file,
      ['* Code', '#+begin_src sh', 'echo lower-jojo', '#+end_src'].join('\n') + '\n',
      'utf8',
    );
    const store = new JojoStore();
    store.setViewport(30, 100);
    press(store, 'x');
    store.loadFile(file);
    store.placeCursor(2, 2);
    await store.executeBlockAtCursor();
    assert.equal(overlayKind(store), 'output');
    assert.deepEqual(store.doc!.lines.slice(4, 6), ['#+RESULTS:', ': lower-jojo']);
    press(store, '', { escape: true });
    // second run with lowercase existing results keeps lowercase directive spelling
    store.doc!.lines[4] = '#+results:';
    store.placeCursor(2, 0);
    await store.executeBlockAtCursor();
    assert.equal(store.doc!.lines[4], '#+results:');
    assert.equal(store.doc!.lines[5], ': lower-jojo');
    press(store, '', { escape: true });
    store.save();
    assert.match(readFileSync(file, 'utf8'), /#\+results:\n: lower-jojo/);
  } finally {
    restoreEnv();
  }
});
