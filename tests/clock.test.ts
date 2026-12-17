import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clockIn,
  clockOut,
  findOpenClock,
  parseClockLine,
  formatClosedClock,
  formatOpenClock,
  buildClockReport,
  clockTotalForDay,
} from '../src/clock.ts';
import { defaultTodoConfig, parseDate } from '../src/org.ts';

const cfg = defaultTodoConfig();

test('clock-in inserts CLOCK line after planning and clock-out formats duration', () => {
  const lines = ['* TODO Task', 'SCHEDULED: <2026-12-20 Sun>', 'body'];
  const start = new Date(2026, 11, 17, 9, 0);
  const r = clockIn(lines, 1, start, cfg);
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.deepEqual(r.lines, [
      '* TODO Task',
      'SCHEDULED: <2026-12-20 Sun>',
      'CLOCK: [2026-12-17 Thu 09:00]',
      'body',
    ]);
    assert.equal(r.clock.line, 2);
    const end = new Date(2026, 11, 17, 10, 25);
    const out = clockOut(r.lines, r.clock, end);
    assert.equal(out.lines[2], 'CLOCK: [2026-12-17 Thu 09:00]--[2026-12-17 Thu 10:25] =>  1:25');
    assert.equal(out.durationMs, 85 * 60000);
  }
});

test('clock-in requires a heading and closes an existing open clock', () => {
  assert.equal(clockIn(['no heading'], 0, new Date(), cfg).ok, false);
  const lines = ['* A', 'CLOCK: [2026-12-17 Thu 08:00]', '* B'];
  const now = new Date(2026, 11, 17, 9, 30);
  const r = clockIn(lines, 2, now, cfg);
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.lines[1], 'CLOCK: [2026-12-17 Thu 08:00]--[2026-12-17 Thu 09:30] =>  1:30');
    assert.equal(r.lines[3], 'CLOCK: [2026-12-17 Thu 09:30]');
  }
});

test('clock parsing and report totals', () => {
  const open = parseClockLine('CLOCK: [2026-12-17 Thu 09:00]', new Date(2026, 11, 17, 9, 45).getTime())!;
  assert.equal(open.open, true);
  assert.equal(open.durationMs, 45 * 60000);
  const closed = parseClockLine('CLOCK: [2026-12-17 Thu 09:00]--[2026-12-17 Thu 10:15] =>  1:15')!;
  assert.equal(closed.open, false);
  assert.equal(closed.durationMs, 75 * 60000);
  assert.equal(formatOpenClock(new Date(2026, 11, 17, 9, 0)), 'CLOCK: [2026-12-17 Thu 09:00]');
  assert.equal(
    formatClosedClock(new Date(2026, 11, 17, 9, 0), new Date(2026, 11, 17, 10, 15)),
    'CLOCK: [2026-12-17 Thu 09:00]--[2026-12-17 Thu 10:15] =>  1:15',
  );
  assert.equal(findOpenClock(['a', 'CLOCK: [2026-12-17 Thu 09:00]'])!.line, 1);

  const reportLines = [
    '* A',
    'CLOCK: [2026-12-17 Thu 09:00]--[2026-12-17 Thu 10:00] =>  1:00',
    '* B',
    'CLOCK: [2026-12-17 Thu 10:00]--[2026-12-17 Thu 10:30] =>  0:30',
  ];
  const rep = buildClockReport(reportLines, new Date(2026, 11, 17, 12, 0));
  assert.equal(rep.rows.length, 2);
  assert.equal(rep.totalMs, 90 * 60000);
  const today = clockTotalForDay(rep.intervals, new Date(2026, 11, 17, 12, 0), new Date(2026, 11, 17, 12, 0));
  assert.equal(today, 90 * 60000);
  const nextDay = clockTotalForDay(rep.intervals, new Date(2026, 11, 18, 12, 0), new Date(2026, 11, 18, 12, 0));
  assert.equal(nextDay, 0);
});
