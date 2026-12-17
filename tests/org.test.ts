import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseHeading,
  formatHeading,
  rebuildHeading,
  subtreeEnd,
  visibleLineIndices,
  findAncestors,
  parsePlanning,
  parseDate,
  formatOrgDate,
  parseDateInput,
  toggleCheckbox,
  parseCheckbox,
  findCodeBlockAt,
  replaceResults,
  parseSrcBlockBegin,
  isSrcBlockEnd,
  parseTodoConfigFromLines,
  cycleTodo,
  defaultTodoConfig,
  formatHM,
} from '../src/org.ts';

test('parseHeading handles todo, priority, tags and plain titles', () => {
  const h = parseHeading('* TODO [#A] Write report :work:urgent:');
  assert.ok(h);
  assert.equal(h!.level, 1);
  assert.equal(h!.todo, 'TODO');
  assert.equal(h!.priority, 'A');
  assert.equal(h!.title, 'Write report');
  assert.deepEqual(h!.tags, ['work', 'urgent']);
  assert.equal(h!.tagText, ':work:urgent:');

  const plain = parseHeading('*** Hello world');
  assert.equal(plain!.level, 3);
  assert.equal(plain!.todo, undefined);
  assert.equal(plain!.title, 'Hello world');

  assert.equal(parseHeading('not a heading'), null);
  assert.equal(parseHeading('- list item'), null);
});

test('rebuildHeading and cycleTodo', () => {
  const h = parseHeading('* TODO [#B] Task :a:b:')!;
  const next = rebuildHeading(h, { todo: 'NEXT', priority: 'C', tags: ['x'] });
  assert.equal(next, '* NEXT [#C] Task :x:');
  assert.equal(rebuildHeading(h, { todo: undefined }), '* [#B] Task :a:b:');
  assert.equal(formatHeading(2, 'DONE', undefined, 't', []), '** DONE t');

  const cfg = defaultTodoConfig();
  assert.equal(cycleTodo(h, cfg), 'NEXT');
  assert.equal(cycleTodo({ ...h, todo: 'CANCELLED' }, cfg), undefined);
  assert.equal(cycleTodo({ ...h, todo: undefined }, cfg, true), 'CANCELLED');
});

test('#+TODO configuration is parsed', () => {
  const cfg = parseTodoConfigFromLines(['#+TODO: TODO(t) NEXT | DONE(d) CANCELLED']);
  assert.deepEqual(cfg.active, ['TODO', 'NEXT']);
  assert.ok(cfg.done.has('DONE'));
  assert.ok(cfg.done.has('CANCELLED'));
  assert.equal(parseTodoConfigFromLines(['no config']).keywords.includes('TODO'), true);
});

test('subtree folding and ancestors', () => {
  const lines = [
    '* A',
    '** A1',
    'body',
    '** A2',
    '* B',
    '** B1',
  ];
  assert.equal(subtreeEnd(lines, 0), 4);
  assert.equal(subtreeEnd(lines, 1), 3);
  assert.deepEqual(visibleLineIndices(lines, new Set([1])), [0, 1, 3, 4, 5]);
  assert.deepEqual(visibleLineIndices(lines, new Set([0])), [0, 4, 5]);
  assert.deepEqual(findAncestors(lines, 5), [5, 4]);
  assert.deepEqual(findAncestors(lines, 2).sort((a, b) => a - b), [0, 1]);
});

test('planning, dates and date parsing', () => {
  const p = parsePlanning('SCHEDULED: <2026-12-20 Sun> DEADLINE: <2026-12-22 Tue 18:30>');
  assert.ok(p);
  assert.equal(p!.scheduled!.getFullYear(), 2026);
  assert.equal(p!.scheduled!.getMonth(), 11);
  assert.equal(p!.scheduled!.getDate(), 20);
  assert.equal(p!.deadline!.getHours(), 18);
  assert.equal(p!.deadline!.getMinutes(), 30);

  const d = parseDate('<2026-01-05 Mon>')!;
  assert.equal(d.y, 2026);
  assert.equal(d.m, 1);
  assert.equal(d.d, 5);
  assert.equal(formatOrgDate(new Date(2026, 11, 17)), '<2026-12-17 Thu>');

  const ref = new Date(2026, 11, 17, 10, 0);
  assert.equal(parseDateInput('today', ref)!.getDate(), 17);
  assert.equal(parseDateInput('tomorrow', ref)!.getDate(), 18);
  assert.equal(parseDateInput('+3d', ref)!.getDate(), 20);
  assert.equal(parseDateInput('2026-12-25', ref)!.getDate(), 25);
  assert.equal(parseDateInput('2026-12-25 14:30', ref)!.getHours(), 14);
  assert.equal(parseDateInput('nonsense', ref), null);
  assert.equal(formatHM(90 * 60 * 1000), '1:30');
});

test('checkbox helpers', () => {
  const line = '- [ ] do thing';
  const cb = parseCheckbox(line)!;
  assert.equal(cb.state, ' ');
  const toggled = toggleCheckbox(line);
  assert.equal(toggled, '- [X] do thing');
  assert.equal(toggleCheckbox(toggled), '- [ ] do thing');
  assert.equal(toggleCheckbox('- [-] partial'), '- [ ] partial');
  assert.equal(parseCheckbox('plain text'), null);
});

test('code blocks and results insertion', () => {
  const lines = [
    '* Code',
    '#+BEGIN_SRC python3',
    'print(1)',
    '#+END_SRC',
    '* Next',
  ];
  const b = findCodeBlockAt(lines, 2)!;
  assert.equal(b.lang, 'python3');
  assert.equal(b.startLine, 1);
  assert.equal(b.endLine, 3);
  const r = replaceResults(lines, 3, ['1']);
  assert.deepEqual(r.lines.slice(4, 7), ['#+RESULTS:', ': 1', '* Next']);
  const r2 = replaceResults(r.lines, 3, ['2', '3']);
  assert.deepEqual(r2.lines.slice(4, 8), ['#+RESULTS:', ': 2', ': 3', '* Next']);
  assert.equal(findCodeBlockAt(lines, 4), null);
});

test('lowercase and mixed-case #+begin_src / #+end_src blocks', () => {
  const lines = [
    '* Test',
    '  #+begin_src sh :results output',
    'echo hi',
    '  #+end_src',
    '#+results:',
    ': old',
    '* Next',
  ];
  assert.deepEqual(parseSrcBlockBegin('  #+begin_src sh :results output'), {
    lang: 'sh',
    headerExtra: 'sh :results output',
  });
  assert.deepEqual(parseSrcBlockBegin('#+BeGiN_SrC Python3'), { lang: 'Python3', headerExtra: 'Python3' });
  assert.equal(parseSrcBlockBegin('  #+begin_example'), null);
  assert.equal(isSrcBlockEnd('  #+end_src'), true);
  assert.equal(isSrcBlockEnd('#+END_SRC'), true);
  assert.equal(isSrcBlockEnd('#+end_src_extra'), false);

  const block = findCodeBlockAt(lines, 2)!;
  assert.equal(block.startLine, 1);
  assert.equal(block.endLine, 3);
  assert.equal(block.lang, 'sh');
  assert.equal(block.headerExtra, 'sh :results output');
  // Executing from the begin/end lines also works
  assert.equal(findCodeBlockAt(lines, 1)!.startLine, 1);
  assert.equal(findCodeBlockAt(lines, 3)!.endLine, 3);

  // Existing lowercase results directive is recognized and its casing preserved
  const r = replaceResults(lines, 3, ['new']);
  assert.deepEqual(r.lines.slice(4, 6), ['#+results:', ': new']);
  // Lowercase example results block is replaced too
  const ex = [
    '#+begin_src sh',
    'echo hi',
    '#+end_src',
    '#+results:',
    '#+begin_example',
    'old',
    '#+end_example',
  ];
  const r2 = replaceResults(ex, 2, ['new']);
  assert.deepEqual(r2.lines.slice(3), ['#+results:', ': new']);
});
