import type { JojoStore, PaletteCommand, Overlay } from '../store.ts';
import {
  parseHeading,
  parseCheckbox,
  findHeadingAtOrBefore,
  headingHasChildren,
  visibleLineIndices,
  formatHMS,
  formatHM,
} from '../org.ts';
import { chars, colFromDisplayX, displayWidthBefore, strWidth, truncateWidth } from '../text.ts';
import { displayPath } from '../storage.ts';
import { formatAgendaDate, shortDayName, type AgendaEntry, type AgendaGroup } from '../agenda.ts';
import { PARROT_WIDTH, PARROT_CELL_HEIGHT, parrotPairs, PARROT_PALETTE } from './logo.ts';
import { THEME } from './theme.ts';
import { HELP_LINES, WELCOME_SHORTCUTS } from './help.ts';
import {
  type Span,
  type Style,
  type HitRegion,
  type View,
  type RenderLine,
  mergeSpans,
  fitSpans,
  clipSpans,
  spansWidth,
  barLine,
  restyleSpans,
  wrapText,
} from './spans.ts';
import { computeCodeMap, styleEditorLine, screenXOfCodepoint } from './lineStyle.ts';

export function buildView(store: JojoStore, cols: number, rows: number, tick: number): View {
  cols = Math.max(10, cols);
  rows = Math.max(5, rows);
  const view: View = {
    lines: Array.from({ length: rows }, () => [{ text: ' '.repeat(cols) }] as Span[]),
    regions: [],
    cursor: undefined,
  };
  if (store.mode === 'welcome') {
    buildWelcome(view, store, cols, rows, tick);
  } else if (store.mode === 'agenda') {
    buildAgenda(view, store, cols, rows, tick);
  } else {
    buildEditor(view, store, cols, rows, tick);
  }
  const overlay = store.overlay;
  if (overlay) {
    if (overlay.kind === 'minibuffer') {
      view.regions = [];
      if (overlay.complete && overlay.completions && overlay.completions.length > 0) {
        drawCompletionPopup(view, store, cols, rows, overlay);
      }
    } else if (overlay.kind === 'search') {
      view.regions = [];
    } else {
      view.regions = [];
      applyModalOverlay(view, store, cols, rows, overlay);
    }
  }
  return view;
}

function putLine(view: View, y: number, spans: Span[], cols: number): void {
  if (y < 0 || y >= view.lines.length) return;
  view.lines[y] = fitSpans(spans, cols);
}

function putCentered(view: View, y: number, spans: Span[], cols: number): void {
  const w = spansWidth(spans);
  const x = Math.max(0, Math.floor((cols - w) / 2));
  putLine(view, y, [{ text: ' '.repeat(x) }, ...spans], cols);
}

function setViewCursor(view: View, x: number, y: number, cols: number, rows: number): void {
  view.cursor = {
    x: Math.max(0, Math.min(cols - 1, Math.floor(x))),
    y: Math.max(0, Math.min(rows - 1, Math.floor(y))),
  };
}

function hovered(store: JojoStore, x: number, y: number, w: number, h = 1): boolean {
  if (!store.hover) return false;
  return store.hover.y >= y && store.hover.y < y + h && store.hover.x >= x && store.hover.x < x + w;
}

// ---------------------------------------------------------------------------
// Welcome screen
// ---------------------------------------------------------------------------

function logoLineSpans(pairRow: { top: string; bottom: string }[]): Span[] {
  const spans: Span[] = [];
  for (const cell of pairRow) {
    const top = PARROT_PALETTE[cell.top] ?? { transparent: true, color: '' };
    const bottom = PARROT_PALETTE[cell.bottom] ?? { transparent: true, color: '' };
    if (top.transparent && bottom.transparent) {
      spans.push({ text: ' ', style: {} });
    } else if (bottom.transparent) {
      spans.push({ text: '▀', style: { color: top.color } });
    } else if (top.transparent) {
      spans.push({ text: '▄', style: { color: bottom.color } });
    } else {
      spans.push({ text: '▀', style: { color: top.color, bg: bottom.color } });
    }
  }
  return mergeSpans(spans);
}

function buildWelcome(view: View, store: JojoStore, cols: number, rows: number, tick: number): void {
  const showLogo = cols >= 36 && rows >= 24;
  const top = showLogo ? Math.floor((rows - 24) / 2) : 0;
  const margin = Math.max(2, Math.min(6, Math.floor((cols - 68) / 2)));
  const innerW = Math.max(10, cols - margin * 2);

  if (showLogo) {
    const pairs = parrotPairs(tick);
    const logoX = Math.max(0, Math.floor((cols - PARROT_WIDTH) / 2));
    for (let i = 0; i < pairs.length && i < PARROT_CELL_HEIGHT; i++) {
      const lineSpans = logoLineSpans(pairs[i]);
      putLine(view, top + i, [{ text: ' '.repeat(logoX) }, ...lineSpans], cols);
    }
  }

  const titleY = showLogo ? top + 13 : 0;
  const subtitleY = showLogo ? top + 14 : 1;
  const buttonsY = showLogo ? top + 16 : 3;
  const recentHeaderY = showLogo ? top + 18 : 5;
  const recentStart = showLogo ? top + 19 : 6;

  // Title
  putCentered(
    view,
    titleY,
    [
      { text: '◈  ', style: { color: THEME.brand, bold: true } },
      { text: 'J O J O', style: { color: THEME.brandBright, bold: true } },
      { text: '  ◈', style: { color: THEME.brand, bold: true } },
    ],
    cols,
  );
  putCentered(view, subtitleY, [{ text: 'Emacs-like ORG终端编辑器', style: { color: THEME.text, bold: true } }], cols);

  // Action buttons
  const buttons: { label: string; action: () => void }[] = [
    { label: '新建笔记', action: () => store.createNewNote() },
    { label: '打开文件', action: () => store.openFilePicker() },
    { label: '退出', action: () => store.requestQuit() },
  ];
  const gap = 3;
  const widths = buttons.map((b) => strWidth(`[ ${b.label} ]`));
  const totalW = widths.reduce((a, b) => a + b, 0) + gap * (buttons.length - 1);
  let bx = Math.max(1, Math.floor((cols - totalW) / 2));
  const buttonSpans: Span[] = [{ text: ' '.repeat(bx), style: {} }];
  for (let i = 0; i < buttons.length; i++) {
    const b = buttons[i];
    const text = `[ ${b.label} ]`;
    const w = widths[i];
    const hover = hovered(store, bx, buttonsY, w);
    const style: Style = hover
      ? { color: THEME.selectedFg, bg: THEME.brand, bold: true }
      : { color: THEME.brandBright, bold: true };
    buttonSpans.push({ text, style });
    view.regions.push({
      x: bx,
      y: buttonsY,
      w,
      h: 1,
      hint: b.label,
      onClick: () => b.action(),
    });
    bx += w + gap;
    if (i < buttons.length - 1) buttonSpans.push({ text: ' '.repeat(gap), style: {} });
  }
  putLine(view, buttonsY, buttonSpans, cols);

  // Recents header
  putLine(
    view,
    recentHeaderY,
    [
      { text: ' '.repeat(margin), style: {} },
      { text: '── ', style: { color: THEME.dim } },
      { text: '最近文件', style: { color: THEME.yellow, bold: true } },
      { text: ' ', style: {} },
      { text: '─'.repeat(Math.max(0, Math.min(innerW - 12, 40))), style: { color: THEME.dim } },
    ],
    cols,
  );

  const maxRecent = Math.max(0, Math.min(5, rows - 2 - recentStart));
  const recents = store.recents.slice(0, maxRecent);
  const selectedRecent = Math.max(0, Math.min(store.welcomeSelected, recents.length - 1));
  if (recents.length === 0) {
    putLine(
      view,
      recentStart,
      [
        { text: ' '.repeat(margin + 2), style: {} },
        { text: '（没有最近文件 — 点击“打开文件”浏览 ~/org）', style: { color: THEME.dim, italic: true } },
      ],
      cols,
    );
  } else {
    for (let i = 0; i < recents.length; i++) {
      const file = recents[i];
      const y = recentStart + i;
      const isSelected = i === selectedRecent;
      const isHover = hovered(store, margin, y, innerW);
      const pathText = truncateWidth(displayPath(file), Math.max(8, innerW - 8));
      let content: Span[] = [
        { text: isSelected ? '▸ ' : '  ', style: { color: THEME.brandBright, bold: true } },
        { text: `${i + 1}`, style: { color: isSelected ? THEME.selectedFg : THEME.brandBright, bold: true } },
        { text: '  ', style: {} },
        { text: pathText, style: { color: isSelected || isHover ? THEME.selectedFg : THEME.text } },
      ];
      if (isSelected) {
        content = fitSpans(content, innerW, { bg: THEME.selectedBg, color: THEME.selectedFg });
        content = restyleSpans(content, { bg: THEME.selectedBg, color: THEME.selectedFg, bold: true });
      } else if (isHover) {
        content = fitSpans(content, innerW, { bg: THEME.hoverBg });
        content = restyleSpans(content, { bg: THEME.hoverBg });
      } else {
        content = fitSpans(content, innerW);
      }
      putLine(view, y, [{ text: ' '.repeat(margin), style: {} }, ...content], cols);
      view.regions.push({
        x: margin,
        y,
        w: innerW,
        h: 1,
        hint: `Open ${displayPath(file)}`,
        welcomeIndex: i,
        onClick: () => {
          store.setWelcomeSelected(i);
          store.loadFile(file);
        },
      });
    }
    // Keep the terminal cursor on the highlighted recent file.
    setViewCursor(view, margin, recentStart + selectedRecent, cols, rows);
  }

  // Shortcut hints
  const shortcutStart = recentStart + Math.max(1, maxRecent);
  const availableLines = Math.max(0, rows - 1 - shortcutStart);
  if (availableLines > 0) {
    const packed: Span[][] = [];
    let cur: Span[] = [];
    let curW = 0;
    const shortW = innerW - 8;
    for (const [key, label] of WELCOME_SHORTCUTS) {
      const pair: Span[] = [
        { text: key, style: { color: THEME.brandBright, bold: true } },
        { text: ' ' + label, style: { color: THEME.muted } },
      ];
      const w = spansWidth(pair);
      const add = (cur.length ? 2 : 0) + w;
      if (curW + add > shortW && cur.length) {
        packed.push(cur);
        cur = [];
        curW = 0;
      }
      if (cur.length) {
        cur.push({ text: '  ', style: {} });
        curW += 2;
      }
      cur.push(...pair);
      curW += w;
    }
    if (cur.length) packed.push(cur);
    for (let i = 0; i < Math.min(availableLines, packed.length); i++) {
      const lineSpans: Span[] = [
        { text: ' '.repeat(margin), style: {} },
        { text: '快捷键  ', style: { color: THEME.dim } },
        ...packed[i],
      ];
      putLine(view, shortcutStart + i, lineSpans, cols);
    }
  }

  // Bottom hint bar
  if (store.overlay?.kind === 'minibuffer') {
    // Reuse the editor's minibuffer renderer so the prompt, typed value,
    // cursor and hints are visible on the welcome screen too.
    buildEchoLine(view, store, cols, rows, '', tick);
    return;
  }
  let hint = ' ↑↓ 选择最近文件 · Enter 打开 · 点击/1-9 打开 · C-x C-f 新建/打开 · C-c 退出 ';
  let hintColor: string = THEME.muted;
  if (store.pendingKeys.length > 0) {
    hint = ' ' + store.pendingKeys.join(' ') + '-  (C-g 取消)';
    hintColor = THEME.brandBright;
  } else if (store.message) {
    hint = ' ' + store.message.text + ' · ↑↓ 选择最近文件 · Enter 打开 · C-x C-f 新建/打开 · C-c 退出 ';
    hintColor =
      store.message.tone === 'error' ? THEME.error : store.message.tone === 'success' ? THEME.success : THEME.muted;
  }
  putLine(
    view,
    rows - 1,
    barLine([{ text: hint, style: { color: hintColor } }], [], cols, '#221b14', THEME.muted),
    cols,
  );
}

// ---------------------------------------------------------------------------
// Editor
// ---------------------------------------------------------------------------

function selectionForLine(
  doc: import('../store.ts').DocState,
  lineIdx: number,
  n: number,
): { from: number; to: number } | null {
  if (!doc.selection) return null;
  const a = doc.selection.anchor;
  const b = doc.cursor;
  const forward = a.line < b.line || (a.line === b.line && a.col <= b.col);
  const start = forward ? a : b;
  const end = forward ? b : a;
  if (lineIdx < start.line || lineIdx > end.line) return null;
  const from = lineIdx === start.line ? start.col : 0;
  const to = lineIdx === end.line ? end.col : n;
  if (from >= to) return null;
  return { from: Math.max(0, from), to: Math.min(n, to) };
}

function buildEchoLine(
  view: View,
  store: JojoStore,
  cols: number,
  rows: number,
  defaultHint: string,
  tick: number,
): void {
  const y = rows - 1;
  const o = store.overlay;
  let spans: Span[] = [];
  if (o?.kind === 'minibuffer') {
    spans.push({ text: o.prompt, style: { color: THEME.brandBright, bold: true } });
    const valChars = chars(o.value);
    const promptW = strWidth(o.prompt);
    const avail = Math.max(1, cols - promptW - 1);
    let from = 0;
    while (from < o.cursor && strWidth(valChars.slice(from, o.cursor).join('')) > avail - 1) from++;
    for (let i = from; i < valChars.length; i++) {
      if (i === o.cursor) {
        spans.push({ text: valChars[i], style: { inverse: true, bold: true, color: THEME.yellow } });
      } else {
        spans.push({ text: valChars[i], style: { color: THEME.text } });
      }
    }
    if (o.cursor >= valChars.length) {
      spans.push({ text: ' ', style: { inverse: true, bold: true, color: THEME.yellow } });
    }
    if (o.hint) spans.push({ text: '  ' + o.hint, style: { color: THEME.dim } });
    const visibleBefore = valChars.slice(from, Math.min(o.cursor, valChars.length)).join('');
    setViewCursor(view, promptW + strWidth(visibleBefore), y, cols, rows);
  } else if (o?.kind === 'search') {
    spans.push({ text: 'I-search: ', style: { color: THEME.brandBright, bold: true } });
    spans.push({ text: o.query, style: { color: THEME.yellow, bold: true } });
    if (o.wrapped) spans.push({ text: ' (wrapped)', style: { color: THEME.orange } });
    spans.push({ text: '   Enter 接受 · Esc 取消', style: { color: THEME.dim } });
    setViewCursor(view, strWidth('I-search: ' + o.query), y, cols, rows);
  } else if (store.pendingKeys.length > 0) {
    spans.push({ text: store.pendingKeys.join(' ') + '-', style: { color: THEME.brandBright, bold: true } });
    spans.push({ text: '   (C-g 取消)', style: { color: THEME.dim } });
  } else if (store.busy) {
    const spinner = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧'][tick % 8];
    spans.push({ text: `${spinner} ${store.busy}`, style: { color: THEME.yellow, bold: true } });
  } else if (store.message) {
    const color =
      store.message.tone === 'error' ? THEME.error : store.message.tone === 'success' ? THEME.success : THEME.muted;
    spans.push({ text: ' ' + store.message.text, style: { color } });
  } else {
    spans.push({ text: ' ' + defaultHint, style: { color: THEME.dim } });
  }
  putLine(view, y, spans, cols);
}

// ---------------------------------------------------------------------------
// Tab bar (editor row 0): every open buffer, clickable to switch
// ---------------------------------------------------------------------------

/**
 * Clip a tab label to `width` columns. Path-like labels keep their tail
 * (`…org/todo.org`) because the file name is what identifies a tab.
 */
function clipTabLabel(label: string, width: number): string {
  if (strWidth(label) <= width) return label;
  if (!label.includes('/')) return truncateWidth(label, width);
  const a = chars(label);
  let out = '';
  let w = 0;
  for (let i = a.length - 1; i >= 0; i--) {
    const cw = strWidth(a[i]);
    if (w + cw > width - 1) break;
    out = a[i] + out;
    w += cw;
  }
  return '…' + out;
}

/**
 * Draw the open buffers as tabs in row 0. The active tab is highlighted, a
 * dirty tab carries `●`, and tabs that do not fit collapse into a `+N` marker
 * (the window is scrolled so the active tab is always visible).
 */
function buildTabBar(view: View, store: JojoStore, cols: number): void {
  const labels = store.tabLabels();
  const active = store.activeTabIndex;
  const dimmed = Boolean(store.overlay);

  const brand = cols >= 44 ? ' ◈ JOJO ' : ' ◈ ';
  const spans: Span[] = [{ text: brand, style: { color: THEME.brandBright, bold: true, bg: THEME.headerBg } }];

  const right: Span[] = [];
  if (store.activeClock) {
    right.push({
      text: ` ⏱ ${formatHMS(Date.now() - store.activeClock.startMs)}`,
      style: { color: THEME.yellow, bold: true },
    });
  }
  if (labels.length > 1) {
    right.push({ text: ` ${active + 1}/${labels.length}`, style: { color: THEME.muted } });
  }
  right.push({ text: ' CUA ', style: { color: THEME.muted } });
  for (const sp of right) sp.style = { ...sp.style, bg: THEME.headerBg };
  const rightW = spansWidth(right);

  const brandW = spansWidth(spans);
  const avail = Math.max(6, cols - brandW - rightW - 1);
  // Labels stay wide enough to be distinguishable, but never wider than the
  // space left between the brand and the right-hand indicators.
  const hardMax = Math.max(3, avail - 2);
  const labelMax = Math.min(hardMax, Math.max(12, Math.min(18, Math.floor(avail / 3))));
  const tabs = labels.map((label, i) => {
    const text = ` ${clipTabLabel(label, labelMax)}${store.buffers[i]?.modified ? ' ●' : ''} `;
    return { i, text, w: strWidth(text) };
  });

  const fitTabs = (from: number, budget: number) => {
    const out: typeof tabs = [];
    let used = 0;
    for (let k = from; k < tabs.length; k++) {
      const t = tabs[k]!;
      used += t.w + (out.length ? 1 : 0);
      if (used > budget) break;
      out.push(t);
    }
    return out;
  };

  let shown: typeof tabs = [];
  // The `+N` marker eats into the tab budget, so fit, measure the marker, refit.
  let markerW = 0;
  for (let pass = 0; pass < 3; pass++) {
    const budget = Math.max(4, avail - markerW);
    shown = fitTabs(0, budget);
    const anchor = active >= 0 && active < tabs.length && !shown.some((t) => t.i === active) ? active : -1;
    if (anchor >= 0) {
      // Scroll the window backwards until the active tab is on screen.
      let used = tabs[anchor]!.w;
      let from = anchor;
      for (let k = anchor - 1; k >= 0; k--) {
        used += tabs[k]!.w + 1;
        if (used > budget) break;
        from = k;
      }
      shown = fitTabs(from, budget);
      if (shown.length === 0) shown = [tabs[anchor]!];
    }
    const hidden = tabs.length - shown.length;
    const need = hidden > 0 ? strWidth(` +${hidden} `) + 1 : 0;
    if (need === markerW) break;
    markerW = need;
  }

  let x = brandW;
  for (let n = 0; n < shown.length; n++) {
    const t = shown[n]!;
    if (n > 0) {
      spans.push({ text: ' ', style: { bg: THEME.headerBg } });
      x += 1;
    }
    const sel = t.i === active;
    const hov = !sel && hovered(store, x, 0, t.w);
    const style: Style = sel
      ? { bg: THEME.selectedBg, color: THEME.selectedFg, bold: true }
      : hov
        ? { bg: THEME.hoverBg, color: THEME.headerFg, bold: true }
        : { bg: THEME.headerBg, color: dimmed ? THEME.dim : THEME.muted };
    spans.push({ text: t.text, style });
    const index = t.i;
    const path = store.buffers[index]?.path;
    view.regions.push({
      x,
      y: 0,
      w: t.w,
      h: 1,
      hint: `Switch to ${path ? displayPath(path) : labels[index]}`,
      onClick: (_mx, _my, button) => {
        if (button === 1) store.killBufferAt(index);
        else store.selectBuffer(index);
      },
    });
    x += t.w;
  }
  const hidden = tabs.length - shown.length;
  if (hidden > 0) {
    const marker = ` +${hidden} `;
    spans.push({ text: ' ', style: { bg: THEME.headerBg } });
    spans.push({ text: marker, style: { bg: THEME.headerBg, color: THEME.muted } });
    x += 1 + strWidth(marker);
  }
  if (tabs.length === 0) {
    spans.push({
      text: ' 没有打开的文件 — C-x C-f 打开 · C-x C-n 新建 ',
      style: { bg: THEME.headerBg, color: THEME.dim },
    });
    x = brandW + strWidth(' 没有打开的文件 — C-x C-f 打开 · C-x C-n 新建 ');
  }

  const pad = Math.max(1, cols - x - rightW);
  spans.push({ text: ' '.repeat(pad), style: { bg: THEME.headerBg } });
  spans.push(...right);
  putLine(view, 0, fitSpans(spans, cols, { bg: THEME.headerBg, color: THEME.headerFg }), cols);
}

function buildEditor(view: View, store: JojoStore, cols: number, rows: number, tick: number): void {
  const doc = store.doc;
  const echo = store.overlay && (store.overlay.kind === 'minibuffer' || store.overlay.kind === 'search');
  const modal = store.overlay && !echo;
  if (!doc) {
    buildTabBar(view, store, cols);
    putCentered(
      view,
      Math.floor(rows / 2),
      [{ text: '没有打开的文件 — 按 C-x C-f 打开或 C-x C-n 新建', style: { color: THEME.muted } }],
      cols,
    );
    buildEchoLine(
      view,
      store,
      cols,
      rows,
      'C-x C-f open · C-x C-n new · C-x o switch · C-x k close · C-x C-c quit',
      tick,
    );
    return;
  }
  const keywords = store.todoCfg.keywords;
  const bodyH = Math.max(1, rows - 3);
  const showNums = store.showLineNumbers;
  const numW = store.lineNumberWidth();
  const gutterW = store.gutterWidth();
  const foldX = showNums ? numW + 1 : 0;
  const bodyW = Math.max(1, cols - gutterW);
  const codeMap = computeCodeMap(doc.lines);
  const vis = visibleLineIndices(doc.lines, doc.folds, keywords);
  const now = new Date();

  // Tab bar
  buildTabBar(view, store, cols);

  // Body
  for (let k = 0; k < bodyH; k++) {
    const y = 1 + k;
    const visIdx = store.scrollTop + k;
    if (visIdx >= vis.length) {
      putLine(
        view,
        y,
        [
          { text: ' '.repeat(gutterW), style: {} },
          { text: '~', style: { color: THEME.dim } },
        ],
        cols,
      );
      continue;
    }
    const lineIdx = vis[visIdx];
    const line = doc.lines[lineIdx] ?? '';
    const heading = parseHeading(line, keywords);
    const hasChildren = heading ? headingHasChildren(doc.lines, lineIdx, keywords) : false;
    const folded = doc.folds.has(lineIdx);

    // Gutter: absolute line number + fold indicator
    let gutter: Span[];
    const foldHover =
      !modal && store.hover !== null && store.hover.y === y && store.hover.x >= foldX && store.hover.x < foldX + 2;
    if (showNums) {
      const numText = String(lineIdx + 1).padStart(numW, ' ');
      const isCur = doc.cursor.line === lineIdx;
      gutter = [
        {
          text: numText,
          style: isCur ? { color: THEME.brandBright, bold: true } : { color: THEME.dim },
        },
        { text: ' ', style: {} },
      ];
      if (heading && hasChildren) {
        const arrow = folded ? '▸' : '▾';
        gutter.push({
          text: arrow,
          style: foldHover
            ? { color: THEME.selectedFg, bg: THEME.brand, bold: true }
            : { color: THEME.brand, bold: true },
        });
        gutter.push({ text: ' ', style: {} });
      } else {
        gutter.push({ text: '  ', style: {} });
      }
    } else if (heading && hasChildren) {
      const arrow = folded ? '▸' : '▾';
      gutter = [
        {
          text: arrow,
          style: foldHover
            ? { color: THEME.selectedFg, bg: THEME.brand, bold: true }
            : { color: THEME.brand, bold: true },
        },
        { text: ' ', style: {} },
      ];
    } else {
      gutter = [{ text: '  ', style: {} }];
    }

    const styled = styleEditorLine(line, {
      keywords,
      todoCfg: store.todoCfg,
      codeInfo: codeMap.get(lineIdx),
      now,
    });
    const styledChars = styled.chars;

    // Token hover + regions
    const tokenRegions: { x: number; w: number; hint: string; onClick: () => void }[] = [];
    for (const tok of styled.tokens) {
      const rawX = screenXOfCodepoint(line, tok.start);
      const rawEnd = screenXOfCodepoint(line, tok.end);
      const sx = gutterW + rawX - store.hscroll;
      const sw = Math.max(1, rawEnd - rawX);
      if (store.hover && !modal && store.hover.y === y && store.hover.x >= sx && store.hover.x < sx + sw) {
        for (let i = tok.start; i < tok.end && i < styledChars.length; i++) {
          styledChars[i].style = { ...styledChars[i].style, bg: THEME.hoverBg, underline: true };
        }
      }
      if (tok.type === 'todo') {
        tokenRegions.push({ x: sx, w: sw, hint: tok.hint, onClick: () => store.cycleTodoOnLine(lineIdx) });
      } else if (tok.type === 'checkbox') {
        tokenRegions.push({ x: sx, w: sw, hint: tok.hint, onClick: () => store.toggleCheckboxAtLine(lineIdx) });
      }
    }

    // Selection highlight
    if (!modal) {
      const sel = selectionForLine(doc, lineIdx, styledChars.length);
      if (sel) {
        for (let i = sel.from; i < sel.to; i++) {
          styledChars[i].style = { ...styledChars[i].style, bg: THEME.selectionBg, color: THEME.selectionFg };
        }
      }
    }

    // Cursor
    const showCursor = doc.cursor.line === lineIdx && (!store.overlay || store.overlay.kind === 'search');
    if (showCursor) {
      if (doc.cursor.col < styledChars.length) {
        styledChars[doc.cursor.col].style = { ...styledChars[doc.cursor.col].style, inverse: true, bold: true };
      } else {
        styledChars.push({ ch: ' ', style: { inverse: true, bold: true } });
      }
    }

    // Clip horizontally by hscroll and width
    const contentSpans: Span[] = [];
    let rawX = 0;
    for (const sc of styledChars) {
      if (sc.ch === '\t') {
        for (let t = 0; t < 4; t++) {
          const cw = 1;
          if (rawX >= store.hscroll && rawX - store.hscroll + cw <= bodyW) {
            contentSpans.push({ text: ' ', style: sc.style });
          }
          rawX += cw;
        }
        continue;
      }
      const cw = strWidth(sc.ch);
      if (rawX < store.hscroll) {
        rawX += cw;
        continue;
      }
      if (rawX - store.hscroll + cw > bodyW) break;
      contentSpans.push({ text: sc.ch, style: sc.style });
      rawX += cw;
    }
    putLine(view, y, [...gutter, ...mergeSpans(contentSpans)], cols);

    // Position the real terminal cursor at the editing cursor so IME
    // candidate windows/preedit follow it instead of the end of the frame.
    if (doc.cursor.line === lineIdx) {
      let rawCursorX = 0;
      for (let i = 0; i < doc.cursor.col; i++) {
        const ch = styledChars[i]?.ch;
        if (ch === undefined) break;
        rawCursorX += ch === '\t' ? 4 : strWidth(ch);
      }
      setViewCursor(view, gutterW + rawCursorX - store.hscroll, y, cols, rows);
    }

    // Mouse regions: line click first, then tokens/fold on top
    if (!modal || (store.overlay && store.overlay.kind === 'search')) {
      view.regions.push({
        x: 0,
        y,
        w: cols,
        h: 1,
        hint: 'Set cursor',
        onClick: (mx: number) => {
          const targetRawX = Math.max(0, mx - gutterW + store.hscroll);
          const targetLine = store.doc?.lines[lineIdx] ?? '';
          const col = colFromDisplayX(targetLine, targetRawX);
          store.placeCursor(lineIdx, col);
        },
      });
      if (heading && hasChildren) {
        view.regions.push({
          x: foldX,
          y,
          w: 2,
          h: 1,
          hint: folded ? 'Click to unfold' : 'Click to fold',
          onClick: () => store.foldAtLine(lineIdx),
        });
      }
      for (const tr of tokenRegions) {
        if (tr.w <= 0) continue;
        const x0 = Math.max(0, tr.x);
        const x1 = Math.min(cols, tr.x + tr.w);
        if (x1 <= x0) continue;
        view.regions.push({ x: x0, y, w: x1 - x0, h: 1, hint: tr.hint, onClick: tr.onClick });
      }
    }
  }

  // Status bar
  const fileLabel = doc.path ? displayPath(doc.path) : 'untitled';
  const hInfo = findHeadingAtOrBefore(doc.lines, doc.cursor.line, keywords);
  const todoPart = hInfo?.info.todo ? `  [${hInfo.info.todo}]` : '';
  const leftStatus: Span[] = [
    { text: ' ', style: {} },
    { text: fileLabel, style: { bold: true, color: THEME.statusFg } },
  ];
  if (doc.modified) leftStatus.push({ text: ' ●', style: { color: THEME.error, bold: true } });
  if (store.buffers.length > 1) {
    const bufferIdx = Math.max(0, store.buffers.indexOf(doc));
    leftStatus.push({
      text: `  [${bufferIdx + 1}/${store.buffers.length}]`,
      style: { color: THEME.muted },
    });
  }
  leftStatus.push({ text: `  Ln ${doc.cursor.line + 1}, Col ${doc.cursor.col + 1}`, style: { color: THEME.statusFg } });
  if (todoPart) leftStatus.push({ text: todoPart, style: { color: THEME.brandBright, bold: true } });
  const rightStatus: Span[] = [];
  if (store.activeClock) {
    rightStatus.push({
      text: `⏱ ${formatHMS(Date.now() - store.activeClock.startMs)} `,
      style: { color: THEME.yellow, bold: true },
    });
  } else {
    rightStatus.push({ text: 'CUA · Org ', style: { color: THEME.muted } });
  }
  putLine(view, rows - 2, barLine(leftStatus, rightStatus, cols, THEME.statusBg, THEME.statusFg), cols);

  // Echo / minibuffer
  buildEchoLine(
    view,
    store,
    cols,
    rows,
    'C-h 帮助 · M-x 命令 · C-x C-f 打开 · C-x o / ←→ / M-1…9 切标签 · C-x k 关闭 · C-x C-c 退出',
    tick,
  );
}

// ---------------------------------------------------------------------------
// Agenda
// ---------------------------------------------------------------------------

interface AgendaRow {
  kind: 'group' | 'entry';
  group?: AgendaGroup;
  entry?: AgendaEntry;
  index?: number;
}

function agendaToneColor(tone: AgendaGroup['tone']): string {
  switch (tone) {
    case 'overdue':
      return THEME.red;
    case 'today':
      return THEME.yellow;
    case 'soon':
      return THEME.blue;
    case 'later':
      return THEME.cyan;
    default:
      return THEME.muted;
  }
}

function buildAgenda(view: View, store: JojoStore, cols: number, rows: number, tick: number): void {
  const bodyH = Math.max(1, rows - 3);
  // Header
  const summary = store.agendaSummary.join(' · ');
  const left: Span[] = [
    { text: ' JOJO ', style: { color: THEME.brandBright, bold: true } },
    { text: ' Agenda', style: { color: THEME.headerFg, bold: true } },
    { text: '  org-agenda', style: { color: THEME.muted } },
  ];
  const right: Span[] = [{ text: (summary ? summary + '  ' : '') + 'CUA ', style: { color: THEME.muted } }];
  putLine(view, 0, barLine(left, right, cols, THEME.headerBg, THEME.headerFg), cols);

  // Build rows
  const rowsArr: AgendaRow[] = [];
  let idx = 0;
  for (const g of store.agendaGroups) {
    rowsArr.push({ kind: 'group', group: g });
    for (const e of g.entries) {
      rowsArr.push({ kind: 'entry', entry: e, index: idx++ });
    }
  }
  const maxStart = Math.max(0, rowsArr.length - bodyH);
  const start = Math.max(0, Math.min(store.agendaScroll, maxStart));

  if (rowsArr.length === 0) {
    putLine(
      view,
      1,
      [
        { text: '  ', style: {} },
        {
          text: '没有找到日程条目。在 ~/org 下的 .org 文件中添加 TODO、SCHEDULED 或 DEADLINE 标题后再试。',
          style: { color: THEME.muted },
        },
      ],
      cols,
    );
  } else {
    for (let k = 0; k < bodyH; k++) {
      const r = rowsArr[start + k];
      const y = 1 + k;
      if (!r) {
        putLine(view, y, [], cols);
        continue;
      }
      if (r.kind === 'group') {
        const g = r.group!;
        const color = agendaToneColor(g.tone);
        const label = ` ${g.title} (${g.entries.length}) `;
        const lineW = Math.max(0, Math.min(cols - strWidth(label) - 4, 60));
        putLine(
          view,
          y,
          [
            { text: ' ' },
            { text: '──', style: { color } },
            { text: label, style: { color, bold: true } },
            { text: '─'.repeat(lineW), style: { color: THEME.dim } },
          ],
          cols,
        );
        continue;
      }
      const e = r.entry!;
      const selected = r.index === store.agendaSelected;
      const isHover =
        !store.overlay && store.hover && store.hover.y === y && store.hover.x >= 0 && store.hover.x < cols;
      const toneColor = e.overdue ? THEME.red : e.isToday ? THEME.yellow : e.date ? THEME.blue : THEME.muted;
      const sym = e.kind === 'DEADLINE' ? '⚑' : e.kind === 'SCHEDULED' ? '◷' : '○';
      const dateText = formatAgendaDate(e).padEnd(5, ' ');
      const base: Span[] = [
        { text: selected ? ' ▸ ' : '   ', style: { color: THEME.brandBright, bold: true } },
        { text: dateText + ' ', style: { color: toneColor, bold: true } },
        { text: sym + ' ', style: { color: toneColor } },
      ];
      if (e.todo) {
        const done = store.todoCfg.done.has(e.todo);
        base.push({ text: e.todo + ' ', style: { color: done ? THEME.greenDim : THEME.orange, bold: true } });
      }
      if (e.priority) base.push({ text: `[#${e.priority}] `, style: { color: THEME.red, bold: true } });
      base.push({ text: e.title, style: { bold: Boolean(e.priority) || selected } });
      if (e.tags.length) base.push({ text: ' :' + e.tags.join(':') + ':', style: { color: THEME.purple } });
      base.push({ text: '  ' + displayPath(e.file), style: { color: THEME.dim } });
      let spans = fitSpans(
        base,
        cols,
        selected ? { bg: THEME.selectedBg } : isHover ? { bg: THEME.hoverBg } : undefined,
      );
      if (selected) spans = restyleSpans(spans, { bg: THEME.selectedBg, color: THEME.selectedFg });
      else if (isHover) spans = restyleSpans(spans, { bg: THEME.hoverBg });
      putLine(view, y, spans, cols);
      if (!store.overlay) {
        const entry = e;
        const entryIndex = r.index!;
        view.regions.push({
          x: 0,
          y,
          w: cols,
          h: 1,
          hint: 'Jump to heading',
          onClick: () => {
            store.agendaSelected = entryIndex;
            store.jumpToAgendaEntry(entry);
          },
        });
      }
    }
  }

  // Status bar
  const leftStatus: Span[] = [
    {
      text: ` ${store.agendaEntries.length} items  ·  ↑↓/jk move · Enter jump · c clock report · r refresh · q back`,
      style: { color: THEME.statusFg },
    },
  ];
  const rightStatus: Span[] = [{ text: 'CUA · Agenda ', style: { color: THEME.muted } }];
  putLine(view, rows - 2, barLine(leftStatus, rightStatus, cols, THEME.statusBg, THEME.statusFg), cols);
  buildEchoLine(view, store, cols, rows, '议程聚合自 ~/org 下的 .org 文件 · 点击条目直接跳转', tick);
}

// ---------------------------------------------------------------------------
// Modal overlays
// ---------------------------------------------------------------------------

interface ModalContentRow {
  spans: Span[];
  selected?: boolean;
  hover?: boolean;
}

interface ModalGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
  innerX: number;
  innerY: number;
  innerWidth: number;
}

function drawModal(
  view: View,
  cols: number,
  rows: number,
  geo: ModalGeometry,
  title: string,
  content: ModalContentRow[],
  footer: string,
): void {
  const { x, y, width, innerWidth } = geo;
  const titleText = truncateWidth(title, Math.max(1, width - 6));
  const topLine = '╭─ ' + titleText + ' ' + '─'.repeat(Math.max(0, width - 5 - strWidth(titleText))) + '╮';
  putLine(
    view,
    y,
    [
      { text: ' '.repeat(x) },
      {
        text:
          fitSpans([{ text: topLine, style: { color: THEME.border, bold: true, bg: THEME.modalBg } }], width)[0]
            ?.text ?? topLine,
        style: { color: THEME.border, bold: true, bg: THEME.modalBg },
      },
    ],
    cols,
  );
  for (let i = 0; i < content.length && y + 1 + i < rows; i++) {
    const row = content[i];
    let rowSpans = row.spans;
    if (row.selected) {
      rowSpans = restyleSpans(rowSpans, { bg: THEME.selectedBg, color: THEME.selectedFg, bold: true });
    } else if (row.hover) {
      rowSpans = rowSpans.map((s) => ({
        text: s.text,
        style: { bg: THEME.hoverBg, color: THEME.modalFg, ...s.style },
      }));
    } else {
      rowSpans = rowSpans.map((s) => ({
        text: s.text,
        style: { bg: THEME.modalBg, color: THEME.modalFg, ...s.style },
      }));
    }
    const fitted = fitSpans(rowSpans, innerWidth, {
      bg: row.selected ? THEME.selectedBg : row.hover ? THEME.hoverBg : THEME.modalBg,
      color: row.selected ? THEME.selectedFg : THEME.modalFg,
    });
    const lineSpans: Span[] = [
      { text: ' '.repeat(x) },
      { text: '│', style: { color: THEME.border, bg: THEME.modalBg } },
      ...fitted,
      { text: '│', style: { color: THEME.border, bg: THEME.modalBg } },
      { text: ' '.repeat(Math.max(0, cols - x - width)) },
    ];
    putLine(view, y + 1 + i, lineSpans, cols);
  }
  const footerText = truncateWidth(footer, Math.max(1, width - 6));
  const bottomY = y + 1 + content.length;
  if (bottomY < rows) {
    const bottomLine = '╰─ ' + footerText + ' ' + '─'.repeat(Math.max(0, width - 5 - strWidth(footerText))) + '╯';
    putLine(
      view,
      bottomY,
      [{ text: ' '.repeat(x) }, { text: bottomLine, style: { color: THEME.border, bold: true, bg: THEME.modalBg } }],
      cols,
    );
  }
}

function modalGeo(cols: number, rows: number, width: number, height: number, y?: number): ModalGeometry {
  const w = Math.max(8, Math.min(cols, width));
  const h = Math.max(3, Math.min(rows, height));
  const x = Math.max(0, Math.floor((cols - w) / 2));
  const yy = Math.max(0, Math.min(y ?? Math.floor((rows - h) / 2), rows - h));
  return { x, y: yy, width: w, height: h, innerX: x + 1, innerY: yy + 1, innerWidth: w - 2 };
}

function drawCompletionPopup(
  view: View,
  store: JojoStore,
  cols: number,
  rows: number,
  overlay: Extract<Overlay, { kind: 'minibuffer' }>,
): void {
  const items = overlay.completions ?? [];
  if (items.length === 0) return;
  const showCount = Math.max(1, Math.min(8, rows - 6, items.length));
  const selected = overlay.completionIndex ?? -1;
  let start = 0;
  if (selected >= 0) {
    start = Math.max(0, Math.min(selected - Math.floor(showCount / 2), items.length - showCount));
  }
  const width = Math.min(cols - 2, 78);
  const height = showCount + 2;
  const y = Math.max(0, rows - 2 - height + 1);
  const geo = modalGeo(cols, rows, width, height, y);
  const content: ModalContentRow[] = [];
  for (let i = 0; i < showCount; i++) {
    const idx = start + i;
    const cand = items[idx];
    const rowY = geo.innerY + i;
    if (cand === undefined) {
      content.push({ spans: [{ text: '' }] });
      continue;
    }
    const isSel = idx === selected;
    const isHov = hovered(store, geo.innerX, rowY, geo.innerWidth);
    const isDir = cand.endsWith('/');
    const spans: Span[] = [
      { text: isSel ? '▸ ' : '  ', style: { color: THEME.brandBright, bold: true } },
      { text: cand, style: { color: isDir ? THEME.cyan : THEME.modalFg } },
    ];
    content.push({ spans, selected: isSel, hover: !isSel && isHov });
    const itemIndex = idx;
    view.regions.push({
      x: geo.innerX,
      y: rowY,
      w: geo.innerWidth,
      h: 1,
      hint: cand,
      onClick: () => store.clickCompletion(itemIndex),
    });
  }
  drawModal(view, cols, rows, geo, `补全 (${items.length})`, content, 'Tab 补全 · ↑↓ 选择 · Enter 确认 · Esc 取消');
}

function applyModalOverlay(view: View, store: JojoStore, cols: number, rows: number, overlay: Overlay): void {
  view.cursor = undefined;
  if (overlay.kind === 'help') {
    const lines = HELP_LINES;
    const width = Math.min(cols, 86);
    const height = Math.min(rows - 2, lines.length + 2);
    const geo = modalGeo(cols, rows, width, height);
    const innerH = height - 2;
    const maxScroll = Math.max(0, lines.length - innerH);
    const scroll = Math.max(0, Math.min(overlay.scroll, maxScroll));
    const content: ModalContentRow[] = [];
    for (let i = 0; i < innerH; i++) {
      const text = lines[scroll + i] ?? '';
      const isHeader = /^[A-Za-z\u4e00-\u9fff].*\/.*$/.test(text) && !text.startsWith(' ');
      content.push({
        spans: [
          {
            text,
            style: isHeader
              ? { color: THEME.yellow, bold: true }
              : text.startsWith('JOJO')
                ? { color: THEME.brandBright, bold: true }
                : { color: THEME.modalFg },
          },
        ],
      });
    }
    drawModal(view, cols, rows, geo, 'JOJO 帮助', content, '↑↓/PgUp/PgDn 滚动 · Esc/Enter/q 关闭');
    view.regions.push({
      x: geo.x,
      y: geo.y + geo.height - 1,
      w: geo.width,
      h: 1,
      hint: 'Close help',
      onClick: () => {
        store.overlay = null;
        store.emit();
      },
    });
    return;
  }

  if (overlay.kind === 'output') {
    const width = Math.min(cols, 90);
    const height = Math.min(rows - 2, overlay.lines.length + 2);
    const geo = modalGeo(cols, rows, width, height);
    const innerH = height - 2;
    const maxScroll = Math.max(0, overlay.lines.length - innerH);
    const scroll = Math.max(0, Math.min(overlay.scroll, maxScroll));
    const content: ModalContentRow[] = [];
    for (let i = 0; i < innerH; i++) {
      const text = overlay.lines[scroll + i] ?? '';
      content.push({ spans: [{ text, style: { color: THEME.modalFg } }] });
    }
    drawModal(view, cols, rows, geo, overlay.title, content, '↑↓ 滚动 · Esc/Enter/q 关闭');
    view.regions.push({
      x: geo.x,
      y: geo.y + geo.height - 1,
      w: geo.width,
      h: 1,
      hint: 'Close output',
      onClick: () => {
        store.overlay = null;
        store.emit();
      },
    });
    return;
  }

  if (overlay.kind === 'palette') {
    const items = store.filteredPalette();
    const maxContent = Math.max(3, Math.min(13, rows - 4));
    const showCount = Math.max(1, maxContent - 1);
    const selected = Math.max(0, Math.min(overlay.selected, Math.max(0, items.length - 1)));
    let start = overlay.scroll;
    if (selected < start) start = selected;
    if (selected >= start + showCount) start = selected - showCount + 1;
    start = Math.max(0, Math.min(start, Math.max(0, items.length - showCount)));
    const contentLen = 1 + showCount;
    const geo = modalGeo(cols, rows, Math.min(cols - 2, 76), contentLen + 2);
    const rowsContent: ModalContentRow[] = [];
    rowsContent.push({
      spans: [
        { text: '> ', style: { color: THEME.brandBright, bold: true } },
        { text: overlay.query, style: { color: THEME.modalFg } },
        { text: ' ', style: { inverse: true, color: THEME.modalFg } },
      ],
    });
    for (let i = 0; i < showCount; i++) {
      const cmd = items[start + i];
      const y = geo.innerY + 1 + i;
      if (!cmd) {
        rowsContent.push({ spans: [{ text: '' }] });
        continue;
      }
      const isSel = start + i === selected;
      const isHov = hovered(store, geo.innerX, y, geo.innerWidth);
      const spans: Span[] = [
        { text: isSel ? '▸ ' : '  ', style: { color: THEME.brandBright, bold: true } },
        { text: cmd.name, style: { color: isSel ? THEME.selectedFg : THEME.modalFg, bold: true } },
      ];
      if (cmd.keys)
        spans.push({ text: '  ' + cmd.keys, style: { color: isSel ? THEME.selectedFg : THEME.brandBright } });
      spans.push({ text: '  — ' + cmd.description, style: { color: isSel ? THEME.selectedFg : THEME.muted } });
      rowsContent.push({ spans, selected: isSel, hover: !isSel && isHov });
      const cmdRef = cmd;
      view.regions.push({
        x: geo.innerX,
        y,
        w: geo.innerWidth,
        h: 1,
        hint: cmdRef.description,
        onClick: () => store.runCommand(cmdRef),
      });
    }
    drawModal(view, cols, rows, geo, 'M-x 命令面板', rowsContent, '输入筛选 · ↑↓ 选择 · Enter 执行 · Esc 取消');
    setViewCursor(
      view,
      Math.min(geo.innerX + geo.innerWidth - 1, geo.innerX + 2 + strWidth(overlay.query)),
      geo.y + 1,
      cols,
      rows,
    );
    return;
  }

  if (overlay.kind === 'filePicker') {
    const items = store.filteredFiles();
    const maxContent = Math.max(3, Math.min(16, rows - 4));
    const showCount = Math.max(1, maxContent - 1);
    const selected = Math.max(0, Math.min(overlay.selected, Math.max(0, items.length - 1)));
    let start = overlay.scroll;
    if (selected < start) start = selected;
    if (selected >= start + showCount) start = selected - showCount + 1;
    start = Math.max(0, Math.min(start, Math.max(0, items.length - showCount)));
    const geo = modalGeo(cols, rows, Math.min(cols - 2, 80), 1 + showCount + 2);
    const rowsContent: ModalContentRow[] = [];
    rowsContent.push({
      spans: [
        { text: '> ', style: { color: THEME.brandBright, bold: true } },
        { text: overlay.query, style: { color: THEME.modalFg } },
        { text: ' ', style: { inverse: true, color: THEME.modalFg } },
      ],
    });
    for (let i = 0; i < showCount; i++) {
      const f = items[start + i];
      const y = geo.innerY + 1 + i;
      if (!f) {
        rowsContent.push({ spans: [{ text: '' }] });
        continue;
      }
      const isSel = start + i === selected;
      const isHov = hovered(store, geo.innerX, y, geo.innerWidth);
      const spans: Span[] = [
        { text: isSel ? '▸ ' : '  ', style: { color: THEME.brandBright, bold: true } },
        {
          text: truncateWidth(displayPath(f.path), geo.innerWidth - 4),
          style: { color: isSel ? THEME.selectedFg : THEME.modalFg, bold: true },
        },
      ];
      rowsContent.push({ spans, selected: isSel, hover: !isSel && isHov });
      const path = f.path;
      view.regions.push({
        x: geo.innerX,
        y,
        w: geo.innerWidth,
        h: 1,
        hint: displayPath(path),
        onClick: () => {
          store.overlay = null;
          store.openPathWithConfirm(path);
        },
      });
    }
    drawModal(view, cols, rows, geo, '打开 ~/org 文件', rowsContent, '输入筛选 · ↑↓ 选择 · Enter 打开 · Esc 取消');
    setViewCursor(
      view,
      Math.min(geo.innerX + geo.innerWidth - 1, geo.innerX + 2 + strWidth(overlay.query)),
      geo.y + 1,
      cols,
      rows,
    );
    return;
  }

  if (overlay.kind === 'confirm') {
    const width = Math.min(cols - 2, 70);
    const innerW = width - 2;
    const msgLines = wrapText(overlay.message, Math.max(10, innerW - 4));
    const buttons = overlay.options;
    const btnLabels = buttons.map((b) => `[ ${b.label} ]`);
    const btnWidths = btnLabels.map((l) => strWidth(l));
    const gap = 2;
    const totalBtnW = btnWidths.reduce((a, b) => a + b, 0) + gap * (buttons.length - 1);
    const buttonsOffset = Math.max(0, Math.floor((innerW - totalBtnW) / 2));
    const contentLen = msgLines.length + 2;
    const geo = modalGeo(cols, rows, width, contentLen + 2);
    const btnRowIndex = msgLines.length + 1;
    const btnRowY = geo.innerY + btnRowIndex;
    const spans: Span[] = [];
    let cx = 0;
    if (buttonsOffset > 0) {
      spans.push({ text: ' '.repeat(buttonsOffset), style: {} });
      cx = buttonsOffset;
    }
    const btnRects: { x: number; w: number; index: number }[] = [];
    for (let i = 0; i < buttons.length; i++) {
      const label = btnLabels[i];
      const w = btnWidths[i];
      const sx = geo.innerX + cx;
      const isSel = i === overlay.selected;
      const isHov = hovered(store, sx, btnRowY, w);
      const style: Style = isSel
        ? { color: THEME.selectedFg, bg: THEME.selectedBg, bold: true }
        : isHov
          ? { color: THEME.selectedFg, bg: THEME.brand, bold: true }
          : { color: THEME.brandBright, bg: THEME.modalBg, bold: true };
      spans.push({ text: label, style });
      btnRects.push({ x: sx, w, index: i });
      cx += w;
      if (i < buttons.length - 1) {
        spans.push({ text: ' '.repeat(gap), style: {} });
        cx += gap;
      }
    }
    const rowsContent: ModalContentRow[] = [];
    for (const ml of msgLines) rowsContent.push({ spans: [{ text: '  ' + ml, style: { color: THEME.modalFg } }] });
    rowsContent.push({ spans: [{ text: '' }] });
    rowsContent.push({ spans });
    drawModal(view, cols, rows, geo, 'JOJO 确认', rowsContent, '←→ 选择 · Enter 确认 · y/n/c · Esc 取消');
    for (const br of btnRects) {
      const opt = buttons[br.index];
      view.regions.push({
        x: br.x,
        y: btnRowY,
        w: br.w,
        h: 1,
        hint: opt.label,
        onClick: () => opt.action(),
      });
    }
    return;
  }
}
