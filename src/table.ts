import { strWidth } from './text.ts';

export function isTableLine(line: string): boolean {
  return /^\s*\|/.test(line);
}

export function isTableSeparator(line: string): boolean {
  return /^\s*\|[-+|: ]+\|?\s*$/.test(line) && /-/.test(line);
}

export interface ParsedTableRow {
  indent: string;
  cells: string[];
  isSeparator: boolean;
}

export function parseTableRow(line: string): ParsedTableRow {
  const indentMatch = /^\s*/.exec(line);
  const indent = indentMatch ? indentMatch[0] : '';
  const isSeparator = isTableSeparator(line);
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  const cells = splitCells(s).map((c) => c.trim());
  return { indent, cells, isSeparator };
}

function splitCells(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let escaped = false;
  for (const ch of s) {
    if (escaped) {
      cur += ch;
      escaped = false;
    } else if (ch === '\\') {
      cur += ch;
      escaped = true;
    } else if (ch === '|') {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

export function findTableRange(lines: string[], line: number): { start: number; end: number } | null {
  if (line < 0 || line >= lines.length || !isTableLine(lines[line])) return null;
  let start = line;
  while (start > 0 && isTableLine(lines[start - 1])) start--;
  let end = line + 1;
  while (end < lines.length && isTableLine(lines[end])) end++;
  return { start, end };
}

export function formatTableRows(rows: ParsedTableRow[]): string[] {
  const dataRows = rows.filter((r) => !r.isSeparator);
  const maxCols = Math.max(0, ...dataRows.map((r) => r.cells.length));
  const widths: number[] = new Array(maxCols).fill(0);
  for (const row of dataRows) {
    for (let c = 0; c < maxCols; c++) {
      widths[c] = Math.max(widths[c], strWidth(row.cells[c] ?? ''));
    }
  }
  const indent = rows[0]?.indent ?? '';
  return rows.map((row) => {
    if (row.isSeparator) {
      if (maxCols === 0) return indent + '||';
      return indent + '|' + widths.map((w) => '-'.repeat(w + 2)).join('+') + '|';
    }
    const parts: string[] = [];
    for (let c = 0; c < maxCols; c++) {
      const cell = row.cells[c] ?? '';
      const w = widths[c];
      const pad = Math.max(0, w - strWidth(cell));
      const numeric = /^-?\d+(?:\.\d+)?$/.test(cell.trim());
      if (numeric) parts.push(' ' + ' '.repeat(pad) + cell + ' ');
      else parts.push(' ' + cell + ' '.repeat(pad) + ' ');
    }
    return indent + '|' + parts.join('|') + '|';
  });
}

/** Format the table surrounding `line` in-place. Returns new lines and range. */
export function formatTableAt(
  lines: string[],
  line: number,
): { lines: string[]; range: { start: number; end: number } } | null {
  const range = findTableRange(lines, line);
  if (!range) return null;
  const rows = lines.slice(range.start, range.end).map(parseTableRow);
  const formatted = formatTableRows(rows);
  const next = [...lines];
  next.splice(range.start, range.end - range.start, ...formatted);
  return { lines: next, range };
}

export interface CellSpan {
  start: number; // codepoint index of content start
  end: number; // codepoint index of content end (exclusive)
  segStart: number;
  segEnd: number;
}

/** Codepoint spans of each cell between the pipes of a table line. */
export function tableCellSpans(line: string): CellSpan[] {
  const a = Array.from(line);
  const pipes: number[] = [];
  for (let i = 0; i < a.length; i++) if (a[i] === '|') pipes.push(i);
  if (pipes.length === 0) return [];
  const spans: CellSpan[] = [];
  const firstPipe = pipes[0];
  if (firstPipe > 0) {
    // leading text before pipe is not a cell
  }
  for (let k = 0; k < pipes.length - 1; k++) {
    const segStart = pipes[k] + 1;
    const segEnd = pipes[k + 1];
    spans.push(makeSpan(a, segStart, segEnd));
  }
  const lastPipe = pipes[pipes.length - 1];
  if (lastPipe < a.length - 1) {
    spans.push(makeSpan(a, lastPipe + 1, a.length));
  }
  return spans;
}

function makeSpan(a: string[], segStart: number, segEnd: number): CellSpan {
  let s = segStart;
  while (s < segEnd && /\s/.test(a[s])) s++;
  let e = segEnd;
  while (e > s && /\s/.test(a[e - 1])) e--;
  // For an empty cell place cursor just inside the cell.
  const cursorStart = s === e ? Math.min(segStart + 1, segEnd) : s;
  return { start: cursorStart, end: e, segStart, segEnd };
}

export function tableCellIndexAt(line: string, col: number): number {
  const a = Array.from(line);
  const pipes: number[] = [];
  for (let i = 0; i < a.length; i++) if (a[i] === '|') pipes.push(i);
  if (pipes.length < 2) return 0;
  for (let k = 0; k < pipes.length - 1; k++) {
    if (col <= pipes[k + 1]) return k;
  }
  return Math.max(0, pipes.length - 2);
}

export function tableCellCursorStart(line: string, cellIndex: number): number {
  const spans = tableCellSpans(line);
  if (spans.length === 0) return 0;
  const i = Math.max(0, Math.min(cellIndex, spans.length - 1));
  return spans[i].start;
}

export function tableCellText(line: string, cellIndex: number): string {
  const a = Array.from(line);
  const spans = tableCellSpans(line);
  if (!spans[cellIndex]) return '';
  return a.slice(spans[cellIndex].start, spans[cellIndex].end).join('');
}

export function tableDataRowIndices(lines: string[], start: number, end: number): number[] {
  const out: number[] = [];
  for (let i = start; i < end; i++) {
    if (!isTableSeparator(lines[i])) out.push(i);
  }
  return out;
}

export function makeEmptyRow(cells: number, indent = ''): string {
  return (
    indent +
    '|' +
    new Array(cells)
      .fill(' ')
      .map(() => ' |')
      .join('') +
    '|'
  );
}

export function tableColumnCount(lines: string[], start: number, end: number): number {
  let max = 0;
  for (let i = start; i < end; i++) {
    if (isTableSeparator(lines[i])) continue;
    max = Math.max(max, parseTableRow(lines[i]).cells.length);
  }
  return max;
}

export function addTableColumn(
  lines: string[],
  line: number,
  atIndex: number,
): { lines: string[]; cursor: { line: number; col: number } } | null {
  const range = findTableRange(lines, line);
  if (!range) return null;
  const cols = tableColumnCount(lines, range.start, range.end);
  const idx = Math.max(0, Math.min(atIndex, cols));
  const next = [...lines];
  for (let i = range.start; i < range.end; i++) {
    if (isTableSeparator(next[i])) continue;
    const row = parseTableRow(next[i]);
    while (row.cells.length < cols) row.cells.push('');
    row.cells.splice(idx, 0, '');
    next[i] = formatTableRows([row])[0];
  }
  const formatted = formatTableAt(next, line);
  if (!formatted) return { lines: next, cursor: { line, col: 0 } };
  const cursorLine = Math.min(line, formatted.range.end - 1);
  const col = tableCellCursorStart(formatted.lines[cursorLine], idx);
  return { lines: formatted.lines, cursor: { line: cursorLine, col } };
}

export function deleteTableColumn(
  lines: string[],
  line: number,
  atIndex: number,
): { lines: string[]; cursor: { line: number; col: number } } | null {
  const range = findTableRange(lines, line);
  if (!range) return null;
  const cols = tableColumnCount(lines, range.start, range.end);
  if (cols <= 1) {
    // Removing the only column removes the table.
    const next = [...lines];
    next.splice(range.start, range.end - range.start);
    return { lines: next, cursor: { line: Math.max(0, range.start - 1), col: 0 } };
  }
  const idx = Math.max(0, Math.min(atIndex, cols - 1));
  const next = [...lines];
  for (let i = range.start; i < range.end; i++) {
    if (isTableSeparator(next[i])) continue;
    const row = parseTableRow(next[i]);
    row.cells.splice(idx, 1);
    next[i] = formatTableRows([row])[0];
  }
  const formatted = formatTableAt(next, line)!;
  const cursorLine = Math.min(line, formatted.range.end - 1);
  const targetCell = Math.min(idx, cols - 2);
  const col = tableCellCursorStart(formatted.lines[cursorLine], targetCell);
  return { lines: formatted.lines, cursor: { line: cursorLine, col } };
}

export function insertTableRow(
  lines: string[],
  line: number,
  where: 'above' | 'below' = 'below',
): { lines: string[]; cursor: { line: number; col: number } } | null {
  const range = findTableRange(lines, line);
  if (!range) return null;
  const cols = tableColumnCount(lines, range.start, range.end) || 1;
  const rowText = makeEmptyRow(cols);
  let insertAt = range.end;
  if (where === 'above') insertAt = line;
  else {
    // Insert below current data row, but keep a trailing separator? simply after the row/range
    insertAt = line + 1;
    if (isTableSeparator(lines[line])) insertAt = range.end;
  }
  const next = [...lines];
  next.splice(insertAt, 0, rowText);
  const formatted = formatTableAt(next, insertAt)!;
  const cursorLine = insertAt;
  return {
    lines: formatted.lines,
    cursor: { line: cursorLine, col: tableCellCursorStart(formatted.lines[cursorLine], 0) },
  };
}

export function deleteTableRow(
  lines: string[],
  line: number,
): { lines: string[]; cursor: { line: number; col: number } } | null {
  const range = findTableRange(lines, line);
  if (!range) return null;
  const dataRows = tableDataRowIndices(lines, range.start, range.end);
  if (dataRows.length <= 1) {
    const next = [...lines];
    next.splice(range.start, range.end - range.start);
    return { lines: next, cursor: { line: Math.max(0, range.start - 1), col: 0 } };
  }
  const delLine = isTableSeparator(lines[line]) ? line : line;
  const next = [...lines];
  next.splice(delLine, 1);
  // remove an orphan separator left next to the table
  const formatted = formatTableAt(next, Math.min(delLine, next.length - 1));
  if (!formatted) return { lines: next, cursor: { line: Math.max(0, delLine - 1), col: 0 } };
  const cursorLine = Math.min(delLine, formatted.range.end - 1);
  return {
    lines: formatted.lines,
    cursor: { line: cursorLine, col: tableCellCursorStart(formatted.lines[cursorLine], 0) },
  };
}

// ---------------------------------------------------------------------------
// Table formulas (`#+TBLFM: $4=$2*$3::...`)
// ---------------------------------------------------------------------------

interface Formula {
  row?: number; // 1-based data row, undefined for column formula
  col: number; // 1-based data column
  expr: string;
}

export function findTblfm(lines: string[], tableEnd: number): { line: number; formulas: Formula[] } | null {
  let i = tableEnd;
  // allow blank lines? org expects directly below; allow one blank
  if (i < lines.length && lines[i].trim() === '') i++;
  if (i >= lines.length) return null;
  const m = /^\s*#\+TBLFM:\s*(.*)$/i.exec(lines[i]);
  if (!m) return null;
  const formulas: Formula[] = [];
  for (const part of m[1].split('::')) {
    const fm = /^\s*(?:@(\d+))?\$(\d+)\s*=\s*(.+?)\s*$/.exec(part);
    if (fm) {
      formulas.push({
        row: fm[1] ? Number(fm[1]) : undefined,
        col: Number(fm[2]),
        expr: fm[3],
      });
    }
  }
  return formulas.length ? { line: i, formulas } : null;
}

interface TableGrid {
  rows: string[][]; // data rows, 0-based data index
  hlines: boolean[];
}

function gridFromRange(lines: string[], start: number, end: number): { grid: TableGrid; indent: string; cols: number } {
  const rows: string[][] = [];
  const hlines: boolean[] = [];
  let indent = '';
  let cols = 0;
  for (let i = start; i < end; i++) {
    const r = parseTableRow(lines[i]);
    if (i === start) indent = r.indent;
    if (r.isSeparator) {
      hlines.push(true);
      rows.push([]);
    } else {
      hlines.push(false);
      cols = Math.max(cols, r.cells.length);
      rows.push(r.cells);
    }
  }
  for (const r of rows) while (r.length < cols) r.push('');
  return { grid: { rows, hlines }, indent, cols };
}

function parseNum(s: string): number {
  const t = s.trim();
  if (!t) return 0;
  const n = Number(t.replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
}

function evalFormula(
  expr: string,
  getCell: (gridRow: number, col: number) => number,
  getCellByRowNum: (rowNum1: number, col: number) => number,
  dataRow: number,
  cols: number,
): number {
  let pos = 0;
  const s = expr;

  function skipWs() {
    while (pos < s.length && /\s/.test(s[pos])) pos++;
  }

  function parseExpr(): number {
    let v = parseTerm();
    for (;;) {
      skipWs();
      const ch = s[pos];
      if (ch === '+') {
        pos++;
        v += parseTerm();
      } else if (ch === '-') {
        pos++;
        v -= parseTerm();
      } else break;
    }
    return v;
  }

  function parseTerm(): number {
    let v = parseFactor();
    for (;;) {
      skipWs();
      const ch = s[pos];
      if (ch === '*') {
        pos++;
        v *= parseFactor();
      } else if (ch === '/') {
        pos++;
        const d = parseFactor();
        v = d === 0 ? 0 : v / d;
      } else break;
    }
    return v;
  }

  function parseFactor(): number {
    skipWs();
    if (s[pos] === '+') {
      pos++;
      return parseFactor();
    }
    if (s[pos] === '-') {
      pos++;
      return -parseFactor();
    }
    if (s[pos] === '(') {
      pos++;
      const v = parseExpr();
      skipWs();
      if (s[pos] === ')') pos++;
      return v;
    }
    if (s[pos] === '$') {
      pos++;
      const n = parseIntNum();
      return getCell(dataRow, n);
    }
    if (s[pos] === '@') {
      // @r$c field reference
      pos++;
      const r = parseIntNum();
      skipWs();
      if (s[pos] === '$') pos++;
      const c = parseIntNum();
      return r === 0 ? getCell(dataRow, c) : getCellByRowNum(r, c);
    }
    const fnMatch = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(pos));
    if (fnMatch) {
      const name = fnMatch[0].toLowerCase();
      pos += fnMatch[0].length;
      skipWs();
      if (s[pos] === '(') {
        pos++;
        const args = parseArgs();
        skipWs();
        if (s[pos] === ')') pos++;
        if (name === 'vsum') return args.reduce((a, b) => a + b, 0);
        if (name === 'vmean') return args.length ? args.reduce((a, b) => a + b, 0) / args.length : 0;
        if (name === 'vmin') return args.length ? Math.min(...args) : 0;
        if (name === 'vmax') return args.length ? Math.max(...args) : 0;
        if (name === 'vcount') return args.filter((x, i) => x !== 0 || i >= 0).length;
        return 0;
      }
      return 0;
    }
    const numMatch = /^\d+(?:\.\d+)?/.exec(s.slice(pos));
    if (numMatch) {
      pos += numMatch[0].length;
      return Number(numMatch[0]);
    }
    pos++;
    return 0;
  }

  function parseIntNum(): number {
    skipWs();
    const m = /^\d+/.exec(s.slice(pos));
    if (!m) return 0;
    pos += m[0].length;
    return Number(m[0]);
  }

  function parseArgs(): number[] {
    const args: number[] = [];
    for (;;) {
      skipWs();
      if (s[pos] === ')') break;
      // Range?
      const range = tryParseRange();
      if (range) {
        for (const v of range) args.push(v);
      } else {
        args.push(parseExpr());
      }
      skipWs();
      if (s[pos] === ',' || s[pos] === ';') {
        pos++;
        continue;
      }
      break;
    }
    return args;
  }

  function tryParseRange(): number[] | null {
    const save = pos;
    skipWs();
    const cm = /^\$(\d+)\s*\.\.\s*\$(\d+)/.exec(s.slice(pos));
    if (cm) {
      pos += cm[0].length;
      const a = Number(cm[1]);
      const b = Number(cm[2]);
      const out: number[] = [];
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      for (let c = lo; c <= hi; c++) out.push(getCell(dataRow, c));
      return out;
    }
    const rm = /^@(\d+)\$(\d+)\s*\.\.\s*@(\d+)\$(\d+)/.exec(s.slice(pos));
    if (rm) {
      pos += rm[0].length;
      const r1 = Number(rm[1]);
      const c1 = Number(rm[2]);
      const r2 = Number(rm[3]);
      const c2 = Number(rm[4]);
      const out: number[] = [];
      const rlo = Math.min(r1, r2);
      const rhi = Math.max(r1, r2);
      const clo = Math.min(c1, c2);
      const chi = Math.max(c1, c2);
      for (let r = rlo; r <= rhi; r++) for (let c = clo; c <= chi; c++) out.push(getCellByRowNum(r, c));
      return out;
    }
    pos = save;
    return null;
  }

  const v = parseExpr();
  return Number.isFinite(v) ? v : 0;
}

function formatNumber(v: number): string {
  if (!Number.isFinite(v)) return '';
  if (Math.abs(v - Math.round(v)) < 1e-9) return String(Math.round(v));
  return String(Math.round(v * 10000) / 10000);
}

/** Recalculate a table's `#+TBLFM:` formulas. Returns updated lines or null if no table/formula. */
export function recalcTableAt(
  lines: string[],
  line: number,
): { lines: string[]; range: { start: number; end: number }; cursorLine: number; cursorCol: number } | null {
  const range = findTableRange(lines, line);
  if (!range) return null;
  const tblfm = findTblfm(lines, range.end);
  if (!tblfm) return null;
  const { grid, indent, cols } = gridFromRange(lines, range.start, range.end);
  const getCell = (dataRow: number, col1: number): number => {
    const r = grid.rows[dataRow];
    if (!r) return 0;
    return parseNum(r[col1 - 1] ?? '');
  };
  const dataRowIndices: number[] = [];
  grid.hlines.forEach((isH, i) => {
    if (!isH) dataRowIndices.push(i);
  });
  // Rows before the first horizontal separator are treated as a header row by
  // org-mode: column formulas apply to the body rows only.
  const firstHline = grid.hlines.findIndex((isH) => isH);
  const headerRows = new Set<number>();
  if (firstHline > 0) {
    for (let i = 0; i < firstHline; i++) {
      if (!grid.hlines[i]) headerRows.add(i);
    }
  }
  const bodyRowIndices = dataRowIndices.filter((i) => !headerRows.has(i));
  // Non-hline rows in document order; @1 is the first such row (often the header).
  const nonHlineRows: number[] = [];
  grid.hlines.forEach((isH, i) => {
    if (!isH) nonHlineRows.push(i);
  });
  const getCellByRowNum = (rowNum1: number, col1: number): number => {
    const gridIdx = nonHlineRows[rowNum1 - 1];
    if (gridIdx === undefined) return 0;
    return parseNum(grid.rows[gridIdx]?.[col1 - 1] ?? '');
  };
  // Apply formulas in order, once. Formulas can depend on earlier columns.
  for (const f of tblfm.formulas) {
    let targets: number[];
    if (f.row !== undefined) {
      const gridIdx = nonHlineRows[f.row - 1];
      targets = gridIdx === undefined ? [] : [gridIdx];
    } else {
      targets = bodyRowIndices;
    }
    for (const dataIdx of targets) {
      const row = grid.rows[dataIdx];
      if (!row) continue;
      const v = evalFormula(f.expr, getCell, getCellByRowNum, dataIdx, cols);
      row[f.col - 1] = formatNumber(v);
    }
  }
  // rebuild the table lines for the range only (keep hlines positions)
  const newRangeLines = grid.rows.map((r, i) => {
    if (grid.hlines[i]) {
      const widths: number[] = new Array(cols).fill(0);
      grid.rows.forEach((rr, j) => {
        if (grid.hlines[j]) return;
        for (let c = 0; c < cols; c++) widths[c] = Math.max(widths[c], strWidth(rr[c] ?? ''));
      });
      return indent + '|' + widths.map((w) => '-'.repeat(w + 2)).join('+') + '|';
    }
    const parts: string[] = [];
    for (let c = 0; c < cols; c++) {
      const cell = r[c] ?? '';
      const maxW = Math.max(...grid.rows.filter((_, j) => !grid.hlines[j]).map((rr) => strWidth(rr[c] ?? '')));
      const pad = Math.max(0, maxW - strWidth(cell));
      const numeric = /^-?\d+(?:\.\d+)?$/.test(cell.trim());
      parts.push(numeric ? ' ' + ' '.repeat(pad) + cell + ' ' : ' ' + cell + ' '.repeat(pad) + ' ');
    }
    return indent + '|' + parts.join('|') + '|';
  });
  const next = [...lines];
  next.splice(range.start, range.end - range.start, ...newRangeLines);
  // Find the cursor within the table: cell column preserved as best as possible
  const importCell = Math.max(0, tableCellIndexAt(lines[line], Array.from(lines[line]).length));
  const cursorLine = Math.min(Math.max(line, range.start), range.end - 1);
  const cursorCol = tableCellCursorStart(next[cursorLine] ?? '', importCell);
  return { lines: next, range, cursorLine, cursorCol };
}
