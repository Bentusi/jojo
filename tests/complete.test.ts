import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  completePath,
  completeFromList,
  completePriority,
  completeDate,
  completeTags,
  longestCommonPrefix,
} from '../src/complete.ts';

test('completeFromList, priority, date and longestCommonPrefix', () => {
  assert.deepEqual(completeFromList('a', ['Apple', 'apricot', 'banana']), ['Apple', 'apricot']);
  assert.deepEqual(completePriority('a'), ['A']);
  assert.deepEqual(completePriority(''), ['A', 'B', 'C']);
  assert.deepEqual(completeDate('+3'), ['+3d']);
  assert.deepEqual(completeDate('tom'), ['tomorrow']);
  assert.ok(completeDate('').includes('today'));
  assert.equal(longestCommonPrefix(['save-buffer', 'save-buffers-kill-terminal']), 'save-buffer');
  assert.equal(longestCommonPrefix(['abc', 'abd', 'x']), '');
  assert.equal(longestCommonPrefix([]), '');
});

test('completeTags replaces the last segment', () => {
  assert.deepEqual(completeTags('', ['work', 'home']), ['home', 'work']);
  assert.deepEqual(completeTags('wo', ['work', 'home']), ['work']);
  assert.deepEqual(completeTags('urgent:', ['work', 'home']), ['urgent:home', 'urgent:work']);
  assert.deepEqual(completeTags('work:ho', ['work', 'home']), ['work:home']);
  // already-completed tags are not suggested again
  assert.deepEqual(completeTags('work:', ['work', 'home']), ['work:home']);
  assert.deepEqual(completeTags('x', []), []);
});

test('completePath lists files, directories, prefixes and descends', () => {
  const root = mkdtempSync(join(tmpdir(), 'jojo-complete-'));
  try {
    mkdirSync(join(root, 'sub'));
    writeFileSync(join(root, 'alpha.org'), '* a');
    writeFileSync(join(root, 'beta.org'), '* b');
    writeFileSync(join(root, '.hidden'), 'h');
    writeFileSync(join(root, 'sub', 'child.org'), '* c');

    const all = completePath('', root);
    assert.deepEqual(all, [join(root, 'sub') + '/', join(root, 'alpha.org'), join(root, 'beta.org')]);

    assert.deepEqual(completePath('al', root), [join(root, 'alpha.org')]);
    assert.deepEqual(completePath('sub', root), [join(root, 'sub') + '/']);
    assert.deepEqual(completePath('sub/', root), [join(root, 'sub', 'child.org')]);
    assert.deepEqual(completePath(join(root, 'be'), root), [join(root, 'beta.org')]);
    // case-insensitive fallback
    assert.deepEqual(completePath('AL', root), [join(root, 'alpha.org')]);
    // hidden files only when prefix starts with dot
    assert.deepEqual(completePath('.h', root), [join(root, '.hidden')]);
    // trailing slash on an absolute directory lists children
    assert.deepEqual(completePath(root + '/sub/', root), [join(root, 'sub', 'child.org')]);
    // nonexistent directory yields no candidates
    assert.deepEqual(completePath('nope/', root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
