import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isTableLine,
  isTableSeparator,
  parseTableRow,
  formatTableAt,
  findTableRange,
  tableCellSpans,
  tableCellIndexAt,
  tableCellCursorStart,
  insertTableRow,
  deleteTableRow,
  addTableColumn,
  deleteTableColumn,
  recalcTableAt,
} from '../src/table.ts';

const TABLE = [
  '* Demo',
  '| Name | Qty | Price | Total |',
  '|------+-----+-------+-------|',
  '| Apple | 2 | 3 | |',
  '| Pear | 4 | 5 | |',
  '#+TBLFM: $4=$2*$3',
];

test('table detection and alignment', () => {
  assert.equal(isTableLine('| a | b |'), true);
  assert.equal(isTableLine('  | a |'), true);
  assert.equal(isTableLine('not | a |'), false);
  assert.equal(isTableSeparator('|---+---|'), true);
  assert.equal(isTableSeparator('| a | b |'), false);
  assert.deepEqual(parseTableRow('| Apple | 2 |').cells, ['Apple', '2']);

  const res = formatTableAt(TABLE, 3)!;
  assert.deepEqual(res.lines.slice(1, 5), [
    '| Name  | Qty | Price | Total |',
    '|-------+-----+-------+-------|',
    '| Apple |   2 |     3 |       |',
    '| Pear  |   4 |     5 |       |',
  ]);
  const cjk = formatTableAt(['| 名称 | x |', '| 苹果 | 12 |'], 0)!;
  assert.deepEqual(cjk.lines, ['| 名称 | x  |', '| 苹果 | 12 |']);
});

test('cell spans and cursor navigation helpers', () => {
  const line = '| Name | Qty | Price |';
  const spans = tableCellSpans(line);
  assert.equal(spans.length, 3);
  assert.equal(tableCellIndexAt(line, 0), 0);
  assert.equal(tableCellIndexAt(line, 3), 0);
  assert.equal(tableCellIndexAt(line, spans[1].start), 1);
  assert.equal(tableCellIndexAt(line, spans[2].start), 2);
  assert.equal(tableCellCursorStart(line, 1), spans[1].start);
  const empty = '| a |   | c |';
  const es = tableCellSpans(empty);
  assert.equal(tableCellCursorStart(empty, 1), es[1].start);
});

test('table structure operations', () => {
  const ar = insertTableRow(TABLE, 3, 'below')!;
  assert.equal(ar.lines.length, TABLE.length + 1);
  assert.equal(ar.lines[4].startsWith('|'), true);
  assert.equal(ar.cursor.line, 4);

  const dr = deleteTableRow(TABLE, 3)!;
  assert.equal(dr.lines.length, TABLE.length - 1);

  const ac = addTableColumn(TABLE, 3, 1)!;
  assert.equal(parseTableRow(ac.lines[1]).cells.length, 5);
  assert.equal(parseTableRow(ac.lines[3]).cells.length, 5);

  const dc = deleteTableColumn(TABLE, 3, 1)!;
  assert.equal(parseTableRow(dc.lines[1]).cells.length, 3);
});

test('table formulas respect header rows and support ranges', () => {
  const table = [
    '| Item | Q1 | Q2 | Q3 | Sum |',
    '|------+----+----+----+-----|',
    '| A    | 1  | 2  | 3  |     |',
    '| B    | 4  | 5  | 6  |     |',
    '| Total|    |    |    |     |',
    '#+TBLFM: $5=vsum($2..$4)::@2$5=$2*10',
  ];
  const res = recalcTableAt(table, 2)!;
  assert.ok(res);
  // Header row must be untouched
  assert.equal(parseTableRow(res.lines[0]).cells[4], 'Sum');
  // Column formula on body rows; @2 field formula overrides the first body row
  assert.equal(parseTableRow(res.lines[2]).cells[4], '10');
  assert.equal(parseTableRow(res.lines[3]).cells[4], '15');
  assert.equal(parseTableRow(res.lines[4]).cells[4], '0');
});

test('TBLFM arithmetic and field refs', () => {
  const table = [
    '| x | y | z |',
    '|---+---+---|',
    '| 2 | 3 |   |',
    '| 4 | 5 |   |',
    '#+TBLFM: $3=$1*$2+(@2$1)',
  ];
  const res = recalcTableAt(table, 2)!;
  assert.equal(parseTableRow(res.lines[2]).cells[2], '8');
  assert.equal(parseTableRow(res.lines[3]).cells[2], '22');
  assert.equal(findTableRange(table, 2)!.end, 4);
});
