import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCodeMap, styleEditorLine } from '../src/ui/lineStyle.ts';
import { defaultTodoConfig } from '../src/org.ts';
import { THEME } from '../src/ui/theme.ts';
import { headingColor } from '../src/ui/theme.ts';

const opts = {
  keywords: defaultTodoConfig().keywords,
  todoCfg: defaultTodoConfig(),
  now: new Date(2026, 11, 17),
};

test('computeCodeMap recognizes lowercase and mixed-case source blocks', () => {
  const lines = [
    '#+begin_src python3',
    'print(1)',
    '#+end_src',
    '  #+BEGIN_SRC sh :results output',
    'echo hi',
    '  #+End_Src',
    'plain',
  ];
  const map = computeCodeMap(lines);
  assert.equal(map.get(0)?.kind, 'begin');
  assert.equal(map.get(0)?.lang, 'python3');
  assert.equal(map.get(1)?.kind, 'body');
  assert.equal(map.get(2)?.kind, 'end');
  assert.equal(map.get(3)?.kind, 'begin');
  assert.equal(map.get(3)?.lang, 'sh');
  assert.equal(map.get(4)?.kind, 'body');
  assert.equal(map.get(5)?.kind, 'end');
  assert.equal(map.get(6), undefined);
});

test('styleEditorLine highlights lowercase begin_src, language and header args', () => {
  const line = '  #+begin_src python3 :results output :exports both';
  const codeMap = computeCodeMap([line, 'print(1)', '#+end_src']);
  const { chars } = styleEditorLine(line, { ...opts, codeInfo: codeMap.get(0) });
  assert.equal(chars.map((c) => c.ch).join(''), line);
  const at = (sub: string) => line.indexOf(sub);
  assert.deepEqual(chars[at('#+begin_src')].style, { color: THEME.codeHeader, bold: true });
  assert.deepEqual(chars[at('python3')].style, { color: THEME.yellow, bold: true });
  assert.deepEqual(chars[at(':results')].style, { color: THEME.purple });
  assert.deepEqual(chars[at(':exports')].style, { color: THEME.purple });
  // indentation stays unstyled
  assert.deepEqual(chars[0].style, {});
});

test('styleEditorLine highlights lowercase end_src and body', () => {
  const end = '  #+end_src';
  const body = 'echo hi';
  const map = computeCodeMap(['#+begin_src sh', body, end]);
  const endStyled = styleEditorLine(end, { ...opts, codeInfo: map.get(2) });
  assert.deepEqual(endStyled.chars[end.indexOf('#+end_src')].style, { color: THEME.codeHeader, bold: true });
  const bodyStyled = styleEditorLine(body, { ...opts, codeInfo: map.get(1) });
  assert.deepEqual(bodyStyled.chars[0].style, { color: THEME.code });
});

test('headings at each outline level use distinct level colors and styling', () => {
  const headings = [
    '* Level one',
    '** Level two',
    '*** Level three',
    '**** Level four',
    '***** Level five',
    '****** Level six',
    '******* Level seven',
  ];
  const colors = new Set<string>();
  headings.forEach((line, i) => {
    const level = i + 1;
    const { chars } = styleEditorLine(line, opts);
    const color = headingColor(level);
    colors.add(color);
    assert.equal(chars[0].style.color, color);
    assert.equal(chars[0].style.bold, true);
    const titleStart = line.indexOf('Level');
    assert.equal(chars[titleStart].style.color, color);
    assert.equal(chars[titleStart].style.bold, true);
    // top level gets an underline, deeper levels do not
    assert.equal(chars[titleStart].style.underline, level === 1);
  });
  assert.equal(colors.size, 7);
  // 10 palette entries before cycling
  assert.equal(headingColor(10) !== headingColor(1), true);
  assert.equal(headingColor(11), headingColor(1));
});

test('heading components keep distinct TODO/priority/tag styles', () => {
  const line = '** TODO [#A] My heading :work:urgent:';
  const { chars } = styleEditorLine(line, opts);
  const at = (s: string) => line.indexOf(s);
  assert.equal(chars[at('TODO')].style.color, THEME.orange);
  assert.equal(chars[at('[#A]')].style.color, THEME.red);
  assert.equal(chars[at('My heading')].style.color, headingColor(2));
  assert.equal(chars[at(':work:urgent:')].style.color, THEME.purple);
});

test('#+ directive keywords and values are highlighted by category', () => {
  const style = (line: string) => styleEditorLine(line, opts).chars;
  const idx = (line: string, sub: string) => line.indexOf(sub);

  const title = '#+TITLE: My JOJO notes';
  let c = style(title);
  assert.deepEqual(c[idx(title, '#+TITLE:')].style, { color: THEME.brandBright, bold: true });
  assert.equal(c[idx(title, 'My JOJO')].style.bold, true);

  const todo = '#+TODO: TODO NEXT | DONE CANCELLED';
  c = style(todo);
  assert.deepEqual(c[idx(todo, '#+TODO:')].style, { color: THEME.purple, bold: true });
  assert.equal(c[idx(todo, 'TODO NEXT')].style.color, THEME.orange);
  assert.equal(c[idx(todo, 'NEXT')].style.color, THEME.orange);
  assert.equal(c[idx(todo, 'DONE')].style.color, THEME.greenDim);
  assert.equal(c[idx(todo, 'CANCELLED')].style.color, THEME.greenDim);

  const tags = '#+filetags: :work:home:';
  c = style(tags);
  assert.deepEqual(c[idx(tags, '#+filetags:')].style, { color: THEME.purple, bold: true });
  assert.equal(c[idx(tags, ':work:home:')].style.color, THEME.purple);

  const tblfm = '#+tblfm: $4=$2*$3';
  c = style(tblfm);
  assert.deepEqual(c[idx(tblfm, '#+tblfm:')].style, { color: THEME.brandBright, bold: true });
  assert.equal(c[idx(tblfm, '$4=$2*$3')].style.color, THEME.yellow);

  const results = '  #+results:';
  c = style(results);
  assert.deepEqual(c[idx(results, '#+results:')].style, { color: THEME.green, bold: true });

  const prop = '#+property: header-args :python :results output';
  c = style(prop);
  assert.deepEqual(c[idx(prop, '#+property:')].style, { color: THEME.blue, bold: true });
  assert.equal(c[idx(prop, ':python')].style.color, THEME.purple);
  assert.equal(c[idx(prop, ':results')].style.color, THEME.purple);
  assert.equal(c[idx(prop, 'header-args')].style.color, THEME.muted);

  const begin = '  #+begin_example -n :foo bar';
  c = style(begin);
  assert.deepEqual(c[idx(begin, '#+begin_example')].style, { color: THEME.cyan, bold: true });
  assert.equal(c[idx(begin, '-n')].style.color, THEME.muted);
  assert.equal(c[idx(begin, ':foo')].style.color, THEME.purple);

  const end = '#+END_QUOTE';
  c = style(end);
  assert.deepEqual(c[idx(end, '#+END_QUOTE')].style, { color: THEME.cyan, bold: true });
});
