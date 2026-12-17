import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { parseSgrMouse, MouseSequenceSplitter, KeyboardChunkSplitter } from '../src/input/mouse.ts';
import { normalizeKey, type InkKey } from '../src/input/keys.ts';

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

test('parseSgrMouse decodes click, move and wheel', () => {
  assert.deepEqual(parseSgrMouse('0;10;5', 'M'), {
    type: 'click',
    x: 9,
    y: 4,
    button: 0,
    shift: false,
    alt: false,
    ctrl: false,
  });
  const move = parseSgrMouse('35;3;2', 'M')!;
  assert.equal(move.type, 'move');
  assert.equal(move.x, 2);
  assert.equal(move.y, 1);
  const wheelUp = parseSgrMouse('64;1;1', 'M')!;
  assert.equal(wheelUp.type, 'wheel');
  assert.equal(wheelUp.delta, -1);
  const wheelDown = parseSgrMouse('65;1;1', 'M')!;
  assert.equal(wheelDown.delta, 1);
  assert.equal(parseSgrMouse('0;1;1', 'm'), null); // release ignored
  assert.equal(parseSgrMouse('2;1;1', 'M'), null); // right click ignored
});

test('MouseSequenceSplitter strips mouse sequences and buffers partial ones', () => {
  const mouse = new EventEmitter();
  const events: unknown[] = [];
  mouse.on('mouse', (e) => events.push(e));
  const s = new MouseSequenceSplitter(mouse);
  const rest = s.push('a\x1b[<0;10;5Mb');
  assert.equal(rest, 'ab');
  assert.equal(events.length, 1);
  // split across chunks
  assert.equal(s.push('x\x1b[<0;'), 'x');
  assert.equal(events.length, 1);
  assert.equal(s.push('10;5M'), '');
  assert.equal(events.length, 2);
  // lone ESC is not swallowed
  assert.equal(s.push('\x1b'), '\x1b');
});

test('KeyboardChunkSplitter splits bursts but preserves sequences and paste', async () => {
  const units: string[] = [];
  const k = new KeyboardChunkSplitter((u) => units.push(u), 15);
  k.push('abc');
  assert.deepEqual(units, ['a', 'b', 'c']);
  units.length = 0;
  k.push('\x1b[A');
  assert.deepEqual(units, ['\x1b[A']);
  units.length = 0;
  k.push('\x1b[200~hello\nworld\x1b[201~');
  assert.deepEqual(units, ['\x1b[200~hello\nworld\x1b[201~']);
  units.length = 0;
  k.push('\x08');
  assert.deepEqual(units, ['\x1b[104;5u']);
  units.length = 0;
  k.push('\x1f');
  assert.deepEqual(units, ['\x1b[47;5u']);
  units.length = 0;
  k.push('\x1b');
  assert.deepEqual(units, []);
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(units, ['\x1b']);
  k.dispose();
});

test('normalizeKey maps Emacs/CUA tokens', () => {
  assert.equal(normalizeKey('x', baseKey({ ctrl: true })).token, 'C-x');
  assert.equal(normalizeKey('x', baseKey({ meta: true })).token, 'M-x');
  assert.equal(normalizeKey('', baseKey({ leftArrow: true, shift: true })).token, 'S-LEFT');
  assert.equal(normalizeKey('', baseKey({ tab: true })).token, 'TAB');
  assert.equal(normalizeKey('', baseKey({ tab: true, shift: true })).token, 'S-TAB');
  assert.equal(normalizeKey('', baseKey({ return: true })).token, 'RET');
  assert.equal(normalizeKey(' ', baseKey({ ctrl: true })).token, 'C-SPC');
  assert.equal(normalizeKey('/', baseKey({ ctrl: true })).token, 'C-/');
  assert.equal(normalizeKey('A', baseKey({ shift: true })).printable, 'A');
  assert.equal(normalizeKey('中', baseKey()).printable, '中');
  assert.equal(normalizeKey('', baseKey({ upArrow: true, meta: true })).token, 'M-UP');
});
