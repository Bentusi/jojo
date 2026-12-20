import test from 'node:test';
import assert from 'node:assert/strict';
import { parrotFrame, parrotPairs, PARROT_PALETTE, PARROT_WIDTH, PARROT_CELL_HEIGHT } from '../src/ui/logo.ts';

test('parrot grid has consistent dimensions and defined palette', () => {
  const g = parrotFrame(0);
  assert.equal(g.length, 26);
  for (const row of g) {
    assert.equal(row.length, PARROT_WIDTH);
    for (const ch of row) {
      assert.ok(PARROT_PALETTE[ch], `palette entry missing for ${ch}`);
    }
  }
  assert.equal(parrotPairs(0).length, PARROT_CELL_HEIGHT);
  assert.equal(PARROT_CELL_HEIGHT, 13);
});

test('parrot animation changes frames and blinks', () => {
  const a = parrotFrame(0)
    .map((r) => r.join(''))
    .join('\n');
  const b = parrotFrame(6)
    .map((r) => r.join(''))
    .join('\n');
  assert.notEqual(a, b);
  const blink = parrotFrame(1)
    .map((r) => r.join(''))
    .join('\n');
  assert.notEqual(a, blink);
  // sparkles present in frame 0 (top-right)
  assert.equal(parrotFrame(0)[1][21], 'S');
});
