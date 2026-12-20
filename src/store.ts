import { existsSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import {
  type TodoConfig,
  parseTodoConfigFromLines,
  parseHeading,
  findHeadingAtOrBefore,
  findAncestors,
  subtreeEnd,
  headingHasChildren,
  visibleLineIndices,
  rebuildHeading,
  cycleTodo,
  parsePlanning,
  parseDateInput,
  formatOrgDate,
  formatOrgDateTime,
  formatHM,
  toggleCheckbox,
  parseCheckbox,
  findCodeBlockAt,
  replaceResults,
} from './org.ts';
import {
  type Cursor,
  chars,
  clamp,
  colFromDisplayX,
  displayWidthBefore,
  wordBackward,
  wordForward,
  nextTick,
} from './text.ts';
import {
  findTableRange,
  formatTableAt,
  tableCellIndexAt,
  tableCellCursorStart,
  tableCellSpans,
  tableDataRowIndices,
  recalcTableAt,
  insertTableRow,
  deleteTableRow,
  addTableColumn,
  deleteTableColumn,
  tableColumnCount,
} from './table.ts';
import {
  type ActiveClock,
  clockIn,
  clockOut,
  findOpenClock,
  buildClockReport,
  formatClockReport,
  clockTotalForDay,
  parseClockLine,
} from './clock.ts';
import { gatherAgenda, groupAgenda, type AgendaEntry, type AgendaGroup } from './agenda.ts';
import { executeCodeBlock } from './code.ts';
import {
  displayPath,
  expandPath,
  listOrgFiles,
  loadState,
  orgDir,
  readOrgLines,
  resolveUserPath,
  saveState,
  touchRecent,
  writeOrgLines,
  type OrgFileInfo,
  type PersistentState,
} from './storage.ts';
import { copyToSystemClipboard, readSystemClipboard } from './clipboard.ts';
import { normalizeKey, type InkKey, type NormalizedKey } from './input/keys.ts';
import { HELP_LINES } from './ui/help.ts';
import {
  completeDate,
  completeFromList,
  completePath,
  completePriority,
  completeTags,
  longestCommonPrefix,
} from './complete.ts';

export type Mode = 'welcome' | 'editor' | 'agenda';

export interface DocState {
  path: string | null;
  lines: string[];
  cursor: Cursor;
  goalCol: number | null;
  selection: { anchor: Cursor } | null;
  markActive?: boolean;
  folds: Set<number>;
  modified: boolean;
  undoStack: DocSnapshot[];
  redoStack: DocSnapshot[];
  lastEdit?: { kind: string; time: number };
  isNew?: boolean;
}

interface DocSnapshot {
  lines: string[];
  cursor: Cursor;
  folds: number[];
  modified: boolean;
}

export interface ConfirmOption {
  label: string;
  key?: string;
  tone?: 'primary' | 'danger' | 'default';
  action: () => void;
}

export type Overlay =
  | { kind: 'help'; scroll: number }
  | { kind: 'output'; title: string; lines: string[]; scroll: number }
  | { kind: 'palette'; query: string; selected: number; scroll: number }
  | { kind: 'filePicker'; query: string; selected: number; scroll: number }
  | {
      kind: 'minibuffer';
      prompt: string;
      value: string;
      cursor: number;
      hint?: string;
      replaceOnType?: boolean;
      complete?: (value: string) => string[];
      completions?: string[];
      completionIndex?: number;
      completionSource?: string;
      cycling?: boolean;
      onSubmit: (value: string) => void;
    }
  | {
      kind: 'search';
      query: string;
      startCursor: Cursor;
      originalCursor: Cursor;
      originalFolds: number[];
      wrapped: boolean;
    }
  | { kind: 'confirm'; message: string; options: ConfirmOption[]; selected: number };

export interface PaletteCommand {
  id: string;
  name: string;
  keys?: string;
  description: string;
  run: () => void;
}

export interface StoreOptions {
  initialFile?: string;
}

export interface JojoStore {
  setExitHandler(fn: () => void): void;
}

const HISTORY_LIMIT = 200;

export class JojoStore {
  version = 0;
  private listeners = new Set<() => void>();
  private emitScheduled = false;
  exitHandler: (() => void) | null = null;

  mode: Mode = 'welcome';
  doc: DocState | null = null;
  /** All open buffers; `doc` always points at the active one. */
  buffers: DocState[] = [];
  overlay: Overlay | null = null;
  pendingKeys: string[] = [];
  message: { text: string; tone: 'info' | 'success' | 'error' } | null = null;
  activeClock: ActiveClock | null = null;
  busy: string | null = null;

  recents: string[] = [];
  /** Currently highlighted recent file on the welcome screen (0-based). */
  welcomeSelected = 0;
  private state: PersistentState;
  todoCfg: TodoConfig;
  orgFiles: OrgFileInfo[] = [];

  viewport = { rows: 24, cols: 80 };
  scrollTop = 0;
  hscroll = 0;
  showLineNumbers = true;
  hover: { x: number; y: number } | null = null;

  agendaEntries: AgendaEntry[] = [];
  agendaGroups: AgendaGroup[] = [];
  agendaSelected = 0;
  agendaScroll = 0;
  agendaSummary: string[] = [];

  clipboard = '';
  private pasteCounter = 0;

  constructor(opts: StoreOptions = {}) {
    this.state = loadState();
    this.recents = this.state.recentFiles;
    this.todoCfg = parseTodoConfigFromLines([]);
    if (opts.initialFile) {
      const p = resolveUserPath(opts.initialFile);
      if (existsSync(p)) {
        try {
          this.loadFileInternal(p, { silent: true });
        } catch (err) {
          this.message = {
            text: `Cannot open ${p}: ${err instanceof Error ? err.message : String(err)}`,
            tone: 'error',
          };
        }
      } else {
        this.openDoc(this.makeDoc(p, [''], false));
        this.mode = 'welcome';
      }
    }
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = (): number => this.version;

  emit(): void {
    this.version++;
    if (this.emitScheduled) return;
    this.emitScheduled = true;
    // Coalesce multiple rapid key events (e.g. held arrow keys) into a single
    // React/Ink render instead of blocking the event loop once per key.
    queueMicrotask(() => {
      this.emitScheduled = false;
      for (const fn of this.listeners) fn();
    });
  }

  setExitHandler(fn: () => void): void {
    this.exitHandler = fn;
  }

  setViewport(rows: number, cols: number): void {
    if (this.viewport.rows === rows && this.viewport.cols === cols) return;
    this.viewport = { rows, cols };
    if (this.doc) this.ensureCursorVisible(this.doc);
    this.emit();
  }

  setMessage(text: string, tone: 'info' | 'success' | 'error' = 'info'): void {
    this.message = { text, tone };
  }

  // -------------------------------------------------------------------------
  // Document lifecycle
  // -------------------------------------------------------------------------

  private makeDoc(path: string | null, lines: string[], modified: boolean, isNew = false): DocState {
    const safeLines = lines.length ? [...lines] : [''];
    return {
      path,
      lines: safeLines,
      cursor: { line: 0, col: 0 },
      goalCol: null,
      selection: null,
      markActive: false,
      folds: this.defaultFolds(safeLines),
      modified,
      undoStack: [],
      redoStack: [],
      isNew,
    };
  }

  /** Every heading with a subtree starts folded when a document is opened. */
  private defaultFolds(lines: string[]): Set<number> {
    const folds = new Set<number>();
    for (let i = 0; i < lines.length; i++) {
      if (parseHeading(lines[i] ?? '') && headingHasChildren(lines, i)) folds.add(i);
    }
    return folds;
  }

  private isPristineScratch(doc: DocState): boolean {
    return doc.path === null && !doc.modified && doc.isNew === true && doc.lines.length === 1 && doc.lines[0] === '';
  }

  /** Add a new buffer and make it active. */
  private openDoc(doc: DocState): void {
    if (!this.isPristineScratch(doc)) {
      // Drop the transient empty scratch buffer once a real buffer is opened.
      for (let i = this.buffers.length - 1; i >= 0; i--) {
        const b = this.buffers[i];
        if (b && b !== doc && this.isPristineScratch(b)) this.buffers.splice(i, 1);
      }
    }
    if (!this.buffers.includes(doc)) this.buffers.push(doc);
    this.activateBuffer(doc);
  }

  /** Make an already-open buffer active and refresh per-buffer state. */
  private activateBuffer(doc: DocState): void {
    this.doc = doc;
    this.todoCfg = parseTodoConfigFromLines(doc.lines);
    this.resetView();
    this.resyncClock();
    this.ensureCursorVisible(doc);
  }

  private loadFileInternal(path: string, opts: { silent?: boolean; touch?: boolean } = {}): void {
    const p = resolveUserPath(path);
    const existing = this.buffers.find((b) => b.path === p);
    const exists = existsSync(p);
    if (existing) {
      this.activateBuffer(existing);
    } else {
      const lines = exists ? readOrgLines(p) : [''];
      const doc = this.makeDoc(p, lines, false, !exists);
      this.openDoc(doc);
    }
    if (exists && opts.touch !== false) {
      this.state = touchRecent(this.state, p);
      this.recents = this.state.recentFiles;
    }
    if (!opts.silent) {
      this.setMessage(
        exists ? `Opened ${displayPath(p)}` : `New file: ${displayPath(p)} (not written until saved)`,
        'info',
      );
      this.emit();
    }
  }

  loadFile(path: string): void {
    try {
      this.loadFileInternal(path);
      this.mode = 'editor';
      this.overlay = null;
      this.pendingKeys = [];
      this.ensureCursorVisible(this.doc!);
    } catch (err) {
      this.setMessage(`Cannot open ${path}: ${err instanceof Error ? err.message : String(err)}`, 'error');
      this.emit();
    }
  }

  private resetView(): void {
    this.scrollTop = 0;
    this.hscroll = 0;
    this.pendingKeys = [];
    this.overlay = null;
  }

  openPathWithConfirm(path: string): void {
    const p = resolveUserPath(path);
    // Buffers are kept open: opening another file switches to it (or reuses
    // the existing buffer for that path) instead of discarding the current one.
    this.loadFile(p);
  }

  createNewNote(): void {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const name = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.org`;
    const path = join(orgDir(), name);
    if (existsSync(path)) {
      this.loadFileInternal(path);
    } else {
      const heading = `* ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][now.getDay()]}`;
      const doc = this.makeDoc(path, [heading, ''], true, true);
      doc.cursor = { line: 1, col: 0 };
      this.openDoc(doc);
      this.setMessage(`New note: ${displayPath(path)}`, 'info');
    }
    this.mode = 'editor';
    this.overlay = null;
    this.pendingKeys = [];
    this.ensureCursorVisible(this.doc!);
    this.emit();
  }

  private promptBaseDir(): string {
    return this.doc?.path ? dirname(this.doc.path) : orgDir();
  }

  newFilePrompt(): void {
    this.prompt(
      'New file: ',
      displayPath(join(orgDir(), 'notes.org')),
      (value) => {
        const raw = value.trim();
        if (!raw) return;
        const p = resolveUserPath(raw, this.promptBaseDir());
        if (existsSync(p)) {
          try {
            if (statSync(p).isDirectory()) {
              this.setMessage('Path is a directory', 'error');
              this.emit();
              return;
            }
          } catch {
            // ignore
          }
          this.loadFile(p);
          return;
        }
        this.openDoc(this.makeDoc(p, [''], false, true));
        this.mode = 'editor';
        this.setMessage(`New file: ${displayPath(p)} (not written until saved)`, 'info');
        this.emit();
      },
      undefined,
      {
        replaceOnType: true,
        complete: (v) => completePath(v, this.promptBaseDir()),
      },
    );
  }

  findFilePrompt(): void {
    const def = displayPath(orgDir()) + '/';
    this.prompt(
      'Find file: ',
      def,
      (value) => {
        const raw = value.trim();
        if (!raw) return;
        const p = resolveUserPath(raw, this.promptBaseDir());
        try {
          if (existsSync(p) && statSync(p).isDirectory()) {
            this.overlay = null;
            this.openFilePicker();
            return;
          }
        } catch {
          // ignore
        }
        this.openPathWithConfirm(p);
      },
      undefined,
      {
        replaceOnType: true,
        complete: (v) => completePath(v, this.promptBaseDir()),
      },
    );
  }

  openFilePicker(): void {
    this.orgFiles = listOrgFiles();
    this.overlay = { kind: 'filePicker', query: '', selected: 0, scroll: 0 };
    this.emit();
  }

  welcomeDismiss(): void {
    this.mode = 'editor';
    this.overlay = null;
    this.pendingKeys = [];
    if (!this.doc) {
      // Do not auto-open the last recent file on startup; only open a file
      // when the user explicitly picks it from the welcome screen.
      this.openDoc(this.makeDoc(null, [''], false, true));
    }
    this.ensureCursorVisible(this.doc!);
    this.emit();
  }

  // -------------------------------------------------------------------------
  // Saving / quitting
  // -------------------------------------------------------------------------

  save(onDone?: () => void): void {
    if (!this.doc) return;
    this.saveBuffer(this.doc, onDone);
  }

  private saveBuffer(doc: DocState, onDone?: () => void): void {
    if (!doc.path) {
      this.promptSaveAsFor(doc, onDone);
      return;
    }
    try {
      writeOrgLines(doc.path, doc.lines);
      doc.modified = false;
      doc.isNew = false;
      this.state = touchRecent(this.state, doc.path);
      this.recents = this.state.recentFiles;
      this.setMessage(`Saved ${displayPath(doc.path)}`, 'success');
      this.emit();
      onDone?.();
    } catch (err) {
      this.setMessage(`Save failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
      this.emit();
    }
  }

  promptSaveAs(onDone?: () => void): void {
    if (!this.doc) return;
    this.promptSaveAsFor(this.doc, onDone);
  }

  private promptSaveAsFor(doc: DocState, onDone?: () => void): void {
    const baseDir = doc.path ? dirname(doc.path) : orgDir();
    const def = displayPath(doc.path ?? join(orgDir(), 'notes.org'));
    this.prompt(
      'Write file: ',
      def,
      (value) => {
        const raw = value.trim();
        if (!raw) return;
        const p = resolveUserPath(raw, baseDir);
        try {
          if (existsSync(p) && statSync(p).isDirectory()) {
            this.setMessage('Path is a directory', 'error');
            this.emit();
            return;
          }
        } catch {
          // ignore
        }
        doc.path = p;
        this.saveBuffer(doc, onDone);
      },
      undefined,
      {
        replaceOnType: true,
        complete: (v) => completePath(v, baseDir),
      },
    );
  }

  writeFilePrompt(): void {
    this.promptSaveAs();
  }

  requestQuit(): void {
    if (this.mode === 'welcome' && !this.doc && this.buffers.length === 0) {
      this.exit();
      return;
    }
    if (this.activeClock) {
      this.clockOut();
    }
    this.promptQuitNextDirty(new Set());
  }

  private promptQuitNextDirty(skip: Set<DocState>): void {
    const dirty = this.buffers.find((b) => b.modified && !skip.has(b));
    if (!dirty) {
      this.exit();
      return;
    }
    const name = dirty.path ? displayPath(dirty.path) : 'untitled buffer';
    this.overlay = {
      kind: 'confirm',
      message: `Save changes to ${name}?`,
      selected: 0,
      options: [
        {
          label: 'Save',
          key: 'y',
          tone: 'primary',
          action: () => {
            this.overlay = null;
            this.saveBuffer(dirty, () => this.promptQuitNextDirty(skip));
          },
        },
        {
          label: "Don't Save",
          key: 'n',
          tone: 'danger',
          action: () => {
            this.overlay = null;
            skip.add(dirty);
            this.promptQuitNextDirty(skip);
          },
        },
        {
          label: 'Cancel',
          key: 'c',
          action: () => {
            this.overlay = null;
            this.emit();
          },
        },
      ],
    };
    this.emit();
  }

  // -------------------------------------------------------------------------
  // Buffer switching / closing
  // -------------------------------------------------------------------------

  private bufferLabel(doc: DocState): string {
    return doc.path ? displayPath(doc.path) : 'untitled';
  }

  /**
   * One label per open buffer, in tab order. File names are shown as-is; when
   * two buffers share a name, each gets just enough parent directories to be
   * told apart (`sub/todo.org` rather than the whole path).
   */
  tabLabels(): string[] {
    const paths = this.buffers.map((b) => b.path);
    const scratchTotal = paths.filter((p) => !p).length;
    let scratchSeen = 0;
    const names = this.buffers.map((b) => {
      if (b.path) return basename(b.path);
      scratchSeen++;
      return scratchTotal > 1 ? `untitled ${scratchSeen}` : 'untitled';
    });
    const depth = paths.map(() => 0);
    const label = (i: number) => {
      const p = paths[i];
      if (!p) return names[i];
      const segs = displayPath(p).split('/');
      return segs.slice(Math.max(0, segs.length - 1 - depth[i])).join('/');
    };
    for (let round = 0; round <= paths.length; round++) {
      // Widen a colliding group in one pass so symmetric files get symmetric
      // labels (`org/a.org` + `org/sub/a.org`, not one shortened variant).
      const clash = new Set<number>();
      for (let i = 0; i < paths.length; i++) {
        for (let j = i + 1; j < paths.length; j++) {
          if (label(i) === label(j)) {
            clash.add(i);
            clash.add(j);
          }
        }
      }
      if (clash.size === 0) break;
      let widened = false;
      for (const i of clash) {
        const p = paths[i];
        if (!p) continue;
        const max = displayPath(p).split('/').length - 1;
        if (depth[i] < max) {
          depth[i]++;
          widened = true;
        }
      }
      if (!widened) break;
    }
    return paths.map((_, i) => label(i));
  }

  /** Index of the active buffer in the tab bar, or -1 when nothing is open. */
  get activeTabIndex(): number {
    return this.doc ? this.buffers.indexOf(this.doc) : -1;
  }

  /** Activate the buffer at `index` (tab click, `M-1`..`M-9`, switch-to-buffer). */
  selectBuffer(index: number): void {
    const doc = this.buffers[index];
    if (!doc) {
      this.setMessage(`No buffer #${index + 1}`, 'error');
      this.emit();
      return;
    }
    if (doc === this.doc) {
      if (this.mode !== 'editor') {
        this.mode = 'editor';
        this.emit();
      }
      return;
    }
    this.activateBuffer(doc);
    this.mode = 'editor';
    this.setMessage(`Switched to ${this.bufferLabel(doc)}`, 'info');
    this.emit();
  }

  private cycleBuffer(dir: 1 | -1): void {
    if (this.buffers.length === 0) return;
    if (this.buffers.length === 1) {
      this.setMessage('Only one buffer open', 'info');
      this.emit();
      return;
    }
    const idx = this.doc ? this.buffers.indexOf(this.doc) : -1;
    const next = this.buffers[(idx + dir + this.buffers.length) % this.buffers.length];
    if (!next || next === this.doc) return;
    this.activateBuffer(next);
    this.mode = 'editor';
    this.setMessage(`Switched to ${this.bufferLabel(next)}`, 'info');
    this.emit();
  }

  /** C-x o / C-x RIGHT: switch to the next open buffer. */
  otherBuffer(): void {
    this.cycleBuffer(1);
  }

  /** C-x LEFT: switch to the previous open buffer. */
  prevTab(): void {
    this.cycleBuffer(-1);
  }

  /** M-x switch-to-buffer: pick one of the open tabs in the minibuffer. */
  switchToBufferPrompt(): void {
    const labels = this.tabLabels();
    if (labels.length === 0) {
      this.setMessage('No open buffers', 'info');
      this.emit();
      return;
    }
    this.prompt(
      'Switch to buffer: ',
      '',
      (value) => {
        const raw = value.trim().toLowerCase();
        if (!raw) {
          this.setMessage('No buffer selected', 'info');
          this.emit();
          return;
        }
        let idx = labels.findIndex((l) => l.toLowerCase() === raw);
        if (idx < 0) idx = labels.findIndex((l) => l.toLowerCase().includes(raw));
        if (idx < 0) {
          this.setMessage(`No open buffer matching ${value.trim()}`, 'error');
          this.emit();
          return;
        }
        this.selectBuffer(idx);
      },
      'Tab 补全 · ↑↓ 选择 · Enter 切换',
      {
        replaceOnType: true,
        complete: (v) => {
          const hits = completeFromList(v, labels);
          if (hits.length) return hits;
          const q = v.trim().toLowerCase();
          return q ? labels.filter((l) => l.toLowerCase().includes(q)) : labels;
        },
      },
    );
  }

  /** C-x k: close the current buffer, prompting if it has unsaved changes. */
  killBuffer(): void {
    const doc = this.doc;
    if (!doc) return;
    this.killBufferDoc(doc);
  }

  /** Close the tab at `index` (middle-click on the tab bar). */
  killBufferAt(index: number): void {
    const doc = this.buffers[index];
    if (!doc) return;
    this.killBufferDoc(doc);
  }

  private killBufferDoc(doc: DocState): void {
    if (doc.modified) {
      const name = doc.path ? displayPath(doc.path) : 'untitled buffer';
      this.overlay = {
        kind: 'confirm',
        message: `Save changes to ${name} before closing?`,
        selected: 0,
        options: [
          {
            label: 'Save',
            key: 'y',
            tone: 'primary',
            action: () => {
              this.overlay = null;
              this.saveBuffer(doc, () => this.doKillBuffer(doc));
            },
          },
          {
            label: "Don't Save",
            key: 'n',
            tone: 'danger',
            action: () => {
              this.overlay = null;
              this.doKillBuffer(doc);
            },
          },
          {
            label: 'Cancel',
            key: 'c',
            action: () => {
              this.overlay = null;
              this.emit();
            },
          },
        ],
      };
      this.emit();
      return;
    }
    this.doKillBuffer(doc);
  }

  private doKillBuffer(doc: DocState): void {
    const idx = this.buffers.indexOf(doc);
    if (idx >= 0) this.buffers.splice(idx, 1);
    if (this.doc !== doc) {
      // Closing a background tab: the active buffer and its view stay put.
      this.setMessage(`Closed ${this.bufferLabel(doc)}`, 'info');
      this.emit();
      return;
    }
    const closed = this.bufferLabel(doc);
    const next = this.buffers.length > 0 ? this.buffers[Math.min(idx, this.buffers.length - 1)] : null;
    if (next) {
      this.activateBuffer(next);
      this.mode = 'editor';
      this.setMessage(`Closed ${closed} · Switched to ${this.bufferLabel(next)}`, 'info');
    } else {
      this.doc = null;
      this.todoCfg = parseTodoConfigFromLines([]);
      this.activeClock = null;
      this.resetView();
      this.message = null;
      this.mode = 'welcome';
      this.welcomeSelected = 0;
    }
    this.emit();
  }

  exit(): void {
    this.exitHandler?.();
  }

  // -------------------------------------------------------------------------
  // Undo / folds / cursor helpers
  // -------------------------------------------------------------------------

  private snapshot(doc: DocState): DocSnapshot {
    return {
      lines: [...doc.lines],
      cursor: { ...doc.cursor },
      folds: [...doc.folds],
      modified: doc.modified,
    };
  }

  private restore(doc: DocState, snap: DocSnapshot): void {
    doc.lines = [...snap.lines];
    doc.cursor = { ...snap.cursor };
    doc.folds = new Set(snap.folds);
    doc.modified = snap.modified;
    doc.selection = null;
    doc.markActive = false;
    doc.goalCol = null;
    this.clampCursor(doc);
    this.resyncClock();
    this.ensureCursorVisible(doc);
  }

  private beginEdit(doc: DocState, kind: string, coalesce = false): void {
    const now = Date.now();
    if (coalesce && doc.lastEdit && doc.lastEdit.kind === kind && now - doc.lastEdit.time < 700) {
      doc.lastEdit.time = now;
      doc.redoStack = [];
      return;
    }
    doc.undoStack.push(this.snapshot(doc));
    if (doc.undoStack.length > HISTORY_LIMIT) doc.undoStack.shift();
    doc.redoStack = [];
    doc.lastEdit = { kind, time: now };
  }

  private clampCursor(doc: DocState): void {
    if (doc.lines.length === 0) doc.lines.push('');
    doc.cursor.line = clamp(doc.cursor.line, 0, doc.lines.length - 1);
    const len = Array.from(doc.lines[doc.cursor.line]).length;
    doc.cursor.col = clamp(doc.cursor.col, 0, len);
  }

  private shiftFolds(folds: Set<number>, start: number, removed: number, inserted: number): Set<number> {
    if (removed === inserted) return new Set(folds);
    const next = new Set<number>();
    for (const f of folds) {
      if (f < start) next.add(f);
      else if (f >= start + removed) next.add(f + inserted - removed);
      // folds inside a replaced range are dropped
    }
    return next;
  }

  private applyLineChange(doc: DocState, start: number, removed: number, inserted: number): void {
    if (removed !== inserted) {
      doc.folds = this.shiftFolds(doc.folds, start, removed, inserted);
    }
    this.clampCursor(doc);
    this.resyncClock();
  }

  /** Apply a whole new line array, computing the minimal changed range and shifting folds/clocks. */
  private applyLinesDiff(doc: DocState, newLines: string[], cursorOverride?: Cursor): void {
    const old = doc.lines;
    let prefix = 0;
    while (prefix < old.length && prefix < newLines.length && old[prefix] === newLines[prefix]) prefix++;
    let suffix = 0;
    while (
      suffix < old.length - prefix &&
      suffix < newLines.length - prefix &&
      old[old.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
    ) {
      suffix++;
    }
    const removed = old.length - prefix - suffix;
    const inserted = newLines.length - prefix - suffix;
    doc.lines = newLines.length ? newLines : [''];
    doc.folds = this.shiftFolds(doc.folds, prefix, removed, inserted);
    if (cursorOverride) {
      doc.cursor = { ...cursorOverride };
    } else if (removed === 0 && inserted > 0) {
      if (doc.cursor.line >= prefix) doc.cursor.line += inserted;
    } else if (removed > 0 && inserted > 0) {
      if (doc.cursor.line >= prefix + removed) doc.cursor.line += inserted - removed;
      else if (doc.cursor.line >= prefix) doc.cursor.line = prefix;
    } else if (removed > 0 && inserted === 0) {
      if (doc.cursor.line >= prefix + removed) doc.cursor.line -= removed;
      else if (doc.cursor.line >= prefix) doc.cursor.line = Math.max(0, prefix - 1);
    }
    doc.selection = null;
    doc.goalCol = null;
    this.clampCursor(doc);
    this.resyncClock();
    this.ensureCursorVisible(doc);
  }

  private resyncClock(): void {
    const doc = this.doc;
    if (!doc) {
      this.activeClock = null;
      return;
    }
    const open = findOpenClock(doc.lines);
    if (!open) {
      this.activeClock = null;
      return;
    }
    const h = findHeadingAtOrBefore(doc.lines, open.line, this.todoCfg.keywords);
    this.activeClock = {
      line: open.line,
      headingLine: h?.line ?? 0,
      startMs: open.startMs,
    };
  }

  private bodyHeight(): number {
    return Math.max(4, this.viewport.rows - 3);
  }

  /** Width in terminal columns of the left gutter (line numbers + fold marker). */
  gutterWidth(): number {
    if (!this.showLineNumbers) return 2;
    const digits = Math.max(3, String(this.doc?.lines.length ?? 1).length);
    return digits + 3;
  }

  lineNumberWidth(): number {
    return Math.max(3, String(this.doc?.lines.length ?? 1).length);
  }

  toggleLineNumbers(): void {
    this.showLineNumbers = !this.showLineNumbers;
    if (this.doc) this.ensureCursorVisible(this.doc);
    this.setMessage(this.showLineNumbers ? 'Line numbers ON' : 'Line numbers OFF', 'info');
    this.emit();
  }

  ensureCursorVisible(doc: DocState, visible?: number[]): void {
    const vis = visible ?? visibleLineIndices(doc.lines, doc.folds, this.todoCfg.keywords);
    let idx = vis.indexOf(doc.cursor.line);
    if (idx < 0) {
      // Cursor on a hidden line: unfold ancestors.
      const anc = findAncestors(doc.lines, doc.cursor.line, this.todoCfg.keywords);
      for (const a of anc) doc.folds.delete(a);
      const vis2 = visibleLineIndices(doc.lines, doc.folds, this.todoCfg.keywords);
      idx = vis2.indexOf(doc.cursor.line);
      if (idx < 0) return;
    }
    const h = this.bodyHeight();
    if (idx < this.scrollTop) this.scrollTop = idx;
    else if (idx >= this.scrollTop + h) this.scrollTop = idx - h + 1;
    const maxScroll = Math.max(0, vis.length - h);
    this.scrollTop = clamp(this.scrollTop, 0, maxScroll);
    const line = doc.lines[doc.cursor.line] ?? '';
    const cx = displayWidthBefore(line, doc.cursor.col);
    const cols = this.viewport.cols;
    const maxVisible = Math.max(4, cols - this.gutterWidth() - 1);
    if (cx - this.hscroll >= maxVisible) this.hscroll = Math.max(0, cx - maxVisible + 1);
    if (cx < this.hscroll) this.hscroll = cx;
    if (this.hscroll < 0) this.hscroll = 0;
  }

  private hasSelection(doc: DocState): boolean {
    const s = doc.selection;
    if (!s) return false;
    return s.anchor.line !== doc.cursor.line || s.anchor.col !== doc.cursor.col;
  }

  private selectionRange(doc: DocState): { start: Cursor; end: Cursor } | null {
    const s = doc.selection;
    if (!s) return null;
    const a = s.anchor;
    const b = doc.cursor;
    if (a.line < b.line || (a.line === b.line && a.col <= b.col)) {
      return { start: { ...a }, end: { ...b } };
    }
    return { start: { ...b }, end: { ...a } };
  }

  getSelectedText(doc: DocState): string {
    const r = this.selectionRange(doc);
    if (!r) return '';
    if (r.start.line === r.end.line) {
      return chars(doc.lines[r.start.line]).slice(r.start.col, r.end.col).join('');
    }
    const out: string[] = [];
    out.push(chars(doc.lines[r.start.line]).slice(r.start.col).join(''));
    for (let i = r.start.line + 1; i < r.end.line; i++) out.push(doc.lines[i]);
    out.push(chars(doc.lines[r.end.line]).slice(0, r.end.col).join(''));
    return out.join('\n');
  }

  private deleteSelectionRaw(doc: DocState): boolean {
    const r = this.selectionRange(doc);
    if (!r) return false;
    const a = chars(doc.lines[r.start.line]);
    const b = chars(doc.lines[r.end.line]);
    if (r.start.line === r.end.line) {
      doc.lines[r.start.line] = [...a.slice(0, r.start.col), ...a.slice(r.end.col)].join('');
    } else {
      const merged = [...a.slice(0, r.start.col), ...b.slice(r.end.col)].join('');
      doc.lines.splice(r.start.line, r.end.line - r.start.line + 1, merged);
      // Adjust folds: remove folds in deleted header lines, shift lines after
      const removedLines = r.end.line - r.start.line;
      doc.folds = this.shiftFolds(doc.folds, r.start.line + 1, removedLines, 0);
    }
    doc.cursor = { line: r.start.line, col: r.start.col };
    doc.selection = null;
    doc.markActive = false;
    doc.goalCol = null;
    this.clampCursor(doc);
    return true;
  }

  // -------------------------------------------------------------------------
  // Editing primitives
  // -------------------------------------------------------------------------

  private insertRaw(doc: DocState, text: string): void {
    const parts = text.replace(/\r\n?/g, '\n').split('\n');
    const lineIdx = doc.cursor.line;
    const line = doc.lines[lineIdx] ?? '';
    const a = chars(line);
    const before = a.slice(0, doc.cursor.col);
    const after = a.slice(doc.cursor.col);
    if (parts.length === 1) {
      doc.lines[lineIdx] = [...before, ...chars(parts[0]), ...after].join('');
      doc.cursor.col += chars(parts[0]).length;
      doc.modified = true;
      return;
    }
    const newLines: string[] = [];
    for (let i = 0; i < parts.length; i++) {
      if (i === 0) newLines.push([...before, ...chars(parts[i])].join(''));
      else if (i === parts.length - 1) newLines.push([...chars(parts[i]), ...after].join(''));
      else newLines.push(parts[i]);
    }
    doc.lines.splice(lineIdx, 1, ...newLines);
    doc.folds = this.shiftFolds(doc.folds, lineIdx, 1, newLines.length);
    doc.cursor = { line: lineIdx + parts.length - 1, col: chars(parts[parts.length - 1]).length };
    doc.modified = true;
  }

  insertText(text: string, opts: { coalesce?: boolean; kind?: string } = {}): void {
    const doc = this.doc;
    if (!doc) return;
    const isSingle = !text.includes('\n');
    this.beginEdit(doc, opts.kind ?? 'insert', (opts.coalesce ?? true) && isSingle && !doc.selection);
    if (doc.selection) this.deleteSelectionRaw(doc);
    this.insertRaw(doc, text);
    doc.modified = true;
    doc.selection = null;
    doc.markActive = false;
    doc.goalCol = null;
    this.clampCursor(doc);
    this.resyncClock();
    this.ensureCursorVisible(doc);
    this.emit();
  }

  insertNewline(): void {
    const doc = this.doc;
    if (!doc) return;
    if (this.inTable(doc)) {
      this.tableInsertRow('below');
      return;
    }
    const line = doc.lines[doc.cursor.line];
    const before = chars(line).slice(0, doc.cursor.col).join('');
    const bullet = /^(\s*)([-+*]|\d+[.)])(\s+)/.exec(before);
    let extra = '';
    if (bullet) {
      const indent = bullet[1];
      const marker = bullet[2];
      const space = bullet[3];
      if (/^\d/.test(marker)) {
        const n = parseInt(marker, 10) + 1;
        const sep = marker.endsWith(')') ? ')' : '.';
        extra = `${indent}${n}${sep}${space}`;
      } else {
        extra = `${indent}${marker}${space}`;
      }
    }
    this.insertText('\n' + extra, { coalesce: false, kind: 'newline' });
  }

  private backspace(): void {
    const doc = this.doc;
    if (!doc) return;
    if (this.hasSelection(doc)) {
      this.beginEdit(doc, 'delete', false);
      this.deleteSelectionRaw(doc);
      doc.modified = true;
      this.applyLineChangeAfterRaw(doc);
      this.emit();
      return;
    }
    if (doc.cursor.col > 0) {
      this.beginEdit(doc, 'backspace', true);
      const a = chars(doc.lines[doc.cursor.line]);
      a.splice(doc.cursor.col - 1, 1);
      doc.lines[doc.cursor.line] = a.join('');
      doc.cursor.col--;
      doc.modified = true;
    } else if (doc.cursor.line > 0) {
      this.beginEdit(doc, 'backspace', false);
      const cur = doc.lines[doc.cursor.line];
      const prev = doc.lines[doc.cursor.line - 1];
      const prevLen = chars(prev).length;
      doc.lines.splice(doc.cursor.line - 1, 2, prev + cur);
      doc.folds = this.shiftFolds(doc.folds, doc.cursor.line, 1, 0);
      doc.lines = doc.lines;
      doc.cursor = { line: doc.cursor.line - 1, col: prevLen };
      doc.modified = true;
    } else {
      return;
    }
    doc.selection = null;
    doc.goalCol = null;
    this.clampCursor(doc);
    this.resyncClock();
    this.ensureCursorVisible(doc);
    this.emit();
  }

  private applyLineChangeAfterRaw(doc: DocState): void {
    this.clampCursor(doc);
    this.resyncClock();
    this.ensureCursorVisible(doc);
  }

  private deleteForward(): void {
    const doc = this.doc;
    if (!doc) return;
    if (this.hasSelection(doc)) {
      this.backspace();
      return;
    }
    const len = chars(doc.lines[doc.cursor.line]).length;
    if (doc.cursor.col < len) {
      this.beginEdit(doc, 'delete', true);
      const a = chars(doc.lines[doc.cursor.line]);
      a.splice(doc.cursor.col, 1);
      doc.lines[doc.cursor.line] = a.join('');
      doc.modified = true;
    } else if (doc.cursor.line < doc.lines.length - 1) {
      this.beginEdit(doc, 'delete', false);
      const cur = doc.lines[doc.cursor.line];
      const next = doc.lines[doc.cursor.line + 1];
      doc.lines.splice(doc.cursor.line, 2, cur + next);
      doc.folds = this.shiftFolds(doc.folds, doc.cursor.line + 1, 1, 0);
      doc.modified = true;
    } else {
      return;
    }
    doc.selection = null;
    doc.goalCol = null;
    this.clampCursor(doc);
    this.resyncClock();
    this.ensureCursorVisible(doc);
    this.emit();
  }

  killLine(): void {
    const doc = this.doc;
    if (!doc) return;
    if (this.hasSelection(doc)) {
      this.cutSelection();
      return;
    }
    const line = doc.lines[doc.cursor.line];
    const a = chars(line);
    if (doc.cursor.col >= a.length) {
      if (doc.cursor.line >= doc.lines.length - 1) return;
      this.beginEdit(doc, 'kill', false);
      const nextLine = doc.lines[doc.cursor.line + 1];
      const removed = '\n' + nextLine;
      this.clipboard = removed;
      doc.lines.splice(doc.cursor.line, 2, line + nextLine);
      doc.folds = this.shiftFolds(doc.folds, doc.cursor.line + 1, 1, 0);
      doc.modified = true;
    } else {
      this.beginEdit(doc, 'kill', false);
      this.clipboard = a.slice(doc.cursor.col).join('');
      doc.lines[doc.cursor.line] = a.slice(0, doc.cursor.col).join('');
      doc.modified = true;
    }
    doc.goalCol = null;
    this.clampCursor(doc);
    this.resyncClock();
    this.ensureCursorVisible(doc);
    this.emit();
  }

  undo(): void {
    const doc = this.doc;
    if (!doc) return;
    const snap = doc.undoStack.pop();
    if (!snap) {
      this.setMessage('No more undo', 'info');
      this.emit();
      return;
    }
    doc.redoStack.push(this.snapshot(doc));
    this.restore(doc, snap);
    doc.lastEdit = undefined;
    this.setMessage('Undo', 'info');
    this.emit();
  }

  redo(): void {
    const doc = this.doc;
    if (!doc) return;
    const snap = doc.redoStack.pop();
    if (!snap) {
      this.setMessage('No more redo', 'info');
      this.emit();
      return;
    }
    doc.undoStack.push(this.snapshot(doc));
    this.restore(doc, snap);
    doc.lastEdit = undefined;
    this.setMessage('Redo', 'info');
    this.emit();
  }

  // -------------------------------------------------------------------------
  // CUA clipboard
  // -------------------------------------------------------------------------

  copySelection(): void {
    const doc = this.doc;
    if (!doc || !this.hasSelection(doc)) {
      this.setMessage('No selection', 'info');
      this.emit();
      return;
    }
    const text = this.getSelectedText(doc);
    this.clipboard = text;
    copyToSystemClipboard(text);
    doc.markActive = false;
    this.setMessage(`Copied ${text.length} char${text.length === 1 ? '' : 's'}`, 'success');
    this.emit();
  }

  cutSelection(): void {
    const doc = this.doc;
    if (!doc || !this.hasSelection(doc)) {
      this.setMessage('No selection', 'info');
      this.emit();
      return;
    }
    const text = this.getSelectedText(doc);
    this.clipboard = text;
    copyToSystemClipboard(text);
    doc.markActive = false;
    this.beginEdit(doc, 'cut', false);
    this.deleteSelectionRaw(doc);
    doc.modified = true;
    doc.lastEdit = { kind: 'cut', time: Date.now() };
    this.clampCursor(doc);
    this.resyncClock();
    this.ensureCursorVisible(doc);
    this.setMessage(`Cut ${text.length} char${text.length === 1 ? '' : 's'}`, 'success');
    this.emit();
  }

  pasteText(text?: string): void {
    const doc = this.doc;
    if (!doc) return;
    let data: string | null = null;
    if (text !== undefined) data = text;
    else {
      data = readSystemClipboard() ?? (this.clipboard || null);
    }
    if (data === null || data === '') {
      // fall back to internal clipboard if system was empty but internal exists
      if (this.clipboard) data = this.clipboard;
      else {
        this.setMessage('Clipboard is empty', 'info');
        this.emit();
        return;
      }
    }
    this.beginEdit(doc, 'paste', false);
    if (doc.selection) this.deleteSelectionRaw(doc);
    this.insertRaw(doc, data);
    doc.modified = true;
    doc.selection = null;
    doc.markActive = false;
    doc.goalCol = null;
    doc.lastEdit = { kind: 'paste', time: Date.now() };
    this.clampCursor(doc);
    this.resyncClock();
    this.ensureCursorVisible(doc);
    this.setMessage(`Pasted ${data.length} chars`, 'info');
    this.emit();
  }

  // -------------------------------------------------------------------------
  // Movement
  // -------------------------------------------------------------------------

  private startSelectionIfNeeded(doc: DocState): void {
    if (!doc.selection) doc.selection = { anchor: { ...doc.cursor } };
  }

  private prepareMove(doc: DocState, extend: boolean): void {
    if (!doc.selection) doc.markActive = false;
    const keep = extend || (doc.markActive === true && doc.selection !== null);
    if (!keep) {
      doc.selection = null;
      doc.markActive = false;
    } else if (!doc.selection) {
      doc.selection = { anchor: { ...doc.cursor } };
    }
    if (extend) doc.markActive = false;
  }

  private finishMove(doc: DocState, visible?: number[]): void {
    this.clampCursor(doc);
    if (doc.selection) {
      const a = doc.selection.anchor;
      if (a.line === doc.cursor.line && a.col === doc.cursor.col) {
        doc.selection = null;
        doc.markActive = false;
      }
    }
    this.ensureCursorVisible(doc, visible);
    this.emit();
  }

  private moveHorizontal(delta: number, extend: boolean): void {
    const doc = this.doc;
    if (!doc) return;
    this.prepareMove(doc, extend);
    doc.goalCol = null;
    const targetCol = doc.cursor.col + delta;
    if (targetCol < 0) {
      if (doc.cursor.line > 0) {
        // move to previous visible line
        const vis = visibleLineIndices(doc.lines, doc.folds, this.todoCfg.keywords);
        const idx = vis.indexOf(doc.cursor.line);
        const prevLine = idx > 0 ? vis[idx - 1] : null;
        if (prevLine !== null) {
          doc.cursor = { line: prevLine, col: chars(doc.lines[prevLine]).length };
        }
      }
    } else if (targetCol > chars(doc.lines[doc.cursor.line]).length) {
      const vis = visibleLineIndices(doc.lines, doc.folds, this.todoCfg.keywords);
      const idx = vis.indexOf(doc.cursor.line);
      const nextLine = idx >= 0 && idx < vis.length - 1 ? vis[idx + 1] : null;
      if (nextLine !== null) doc.cursor = { line: nextLine, col: 0 };
    } else {
      doc.cursor.col = targetCol;
    }
    this.finishMove(doc);
  }

  private moveVertical(delta: number, extend: boolean): void {
    const doc = this.doc;
    if (!doc) return;
    this.prepareMove(doc, extend);
    const vis = visibleLineIndices(doc.lines, doc.folds, this.todoCfg.keywords);
    if (vis.length === 0) return;
    let idx = vis.indexOf(doc.cursor.line);
    if (idx < 0) idx = 0;
    if (doc.goalCol === null) doc.goalCol = doc.cursor.col;
    const goal = doc.goalCol;
    const newIdx = clamp(idx + delta, 0, vis.length - 1);
    doc.cursor.line = vis[newIdx];
    doc.cursor.col = Math.min(goal, chars(doc.lines[doc.cursor.line]).length);
    this.finishMove(doc, vis);
  }

  private moveLineEdge(edge: 'start' | 'end', extend: boolean): void {
    const doc = this.doc;
    if (!doc) return;
    this.prepareMove(doc, extend);
    doc.goalCol = null;
    if (edge === 'start') {
      // Emacs-like: first press to first non-space, second to column 0
      const line = doc.lines[doc.cursor.line];
      const a = chars(line);
      let firstNonSpace = 0;
      while (firstNonSpace < a.length && /\s/.test(a[firstNonSpace])) firstNonSpace++;
      doc.cursor.col = doc.cursor.col === firstNonSpace ? 0 : firstNonSpace;
    } else {
      doc.cursor.col = chars(doc.lines[doc.cursor.line]).length;
    }
    this.finishMove(doc);
  }

  private moveWord(dir: 1 | -1, extend: boolean): void {
    const doc = this.doc;
    if (!doc) return;
    this.prepareMove(doc, extend);
    doc.goalCol = null;
    const line = doc.lines[doc.cursor.line];
    if (dir === 1) {
      const next = wordForward(line, doc.cursor.col);
      if (next === doc.cursor.col) {
        if (doc.cursor.line < doc.lines.length - 1) {
          const vis = visibleLineIndices(doc.lines, doc.folds, this.todoCfg.keywords);
          const idx = vis.indexOf(doc.cursor.line);
          if (idx >= 0 && idx < vis.length - 1) doc.cursor = { line: vis[idx + 1], col: 0 };
        }
      } else doc.cursor.col = next;
    } else {
      const prev = wordBackward(line, doc.cursor.col);
      if (prev === doc.cursor.col) {
        const vis = visibleLineIndices(doc.lines, doc.folds, this.todoCfg.keywords);
        const idx = vis.indexOf(doc.cursor.line);
        if (idx > 0) {
          const pl = vis[idx - 1];
          doc.cursor = { line: pl, col: chars(doc.lines[pl]).length };
        }
      } else doc.cursor.col = prev;
    }
    this.finishMove(doc);
  }

  private moveBufferEdge(edge: 'start' | 'end', extend: boolean): void {
    const doc = this.doc;
    if (!doc) return;
    this.prepareMove(doc, extend);
    doc.goalCol = null;
    if (edge === 'start') {
      doc.folds.clear();
      doc.cursor = { line: 0, col: 0 };
    } else {
      const last = doc.lines.length - 1;
      doc.folds.clear();
      doc.cursor = { line: last, col: chars(doc.lines[last]).length };
    }
    this.finishMove(doc);
  }

  private pageMove(dir: 1 | -1, extend: boolean): void {
    const step = Math.max(1, this.bodyHeight() - 1);
    this.moveVertical(dir * step, extend);
  }

  gotoLinePrompt(): void {
    this.prompt('Goto line: ', '', (value) => {
      const doc = this.doc;
      if (!doc) return;
      const n = parseInt(value.trim(), 10);
      if (!Number.isFinite(n)) {
        this.setMessage('Invalid line number', 'error');
        this.emit();
        return;
      }
      const line = clamp(n - 1, 0, doc.lines.length - 1);
      doc.folds.clear();
      doc.cursor = { line, col: 0 };
      doc.selection = null;
      this.setMessage(`Line ${line + 1}`, 'info');
      this.ensureCursorVisible(doc);
      this.emit();
    });
  }

  recenter(): void {
    const doc = this.doc;
    if (!doc) return;
    const vis = visibleLineIndices(doc.lines, doc.folds, this.todoCfg.keywords);
    const idx = vis.indexOf(doc.cursor.line);
    if (idx < 0) return;
    const h = this.bodyHeight();
    this.scrollTop = clamp(idx - Math.floor(h / 2), 0, Math.max(0, vis.length - h));
    this.emit();
  }

  private overlayScrollMax(o: Overlay): number {
    if (o.kind === 'help' || o.kind === 'output') {
      const lineCount = o.kind === 'help' ? HELP_LINES.length : o.lines.length;
      const height = Math.min(this.viewport.rows - 2, lineCount + 2);
      const innerH = Math.max(1, height - 2);
      return Math.max(0, lineCount - innerH);
    }
    return 0;
  }

  scrollBy(delta: number): void {
    if (this.overlay) {
      if (this.overlay.kind === 'help' || this.overlay.kind === 'output') {
        const max = this.overlayScrollMax(this.overlay);
        this.overlay = { ...this.overlay, scroll: clamp(this.overlay.scroll + delta, 0, max) };
        this.emit();
        return;
      }
      if (this.overlay.kind === 'palette' || this.overlay.kind === 'filePicker') {
        const items = this.overlay.kind === 'palette' ? this.filteredPalette() : this.filteredFiles();
        const o = this.overlay;
        const count = items.length;
        if (count === 0) return;
        const selected = clamp(o.selected + (delta > 0 ? 1 : -1), 0, count - 1);
        this.overlay = { ...o, selected };
        this.emit();
        return;
      }
      return;
    }
    if (this.mode === 'agenda') {
      const totalRows = this.agendaEntries.length + this.agendaGroups.length;
      const bodyH = Math.max(4, this.bodyHeight());
      const max = Math.max(0, totalRows - bodyH);
      this.agendaScroll = clamp(this.agendaScroll + delta * 2, 0, max);
      this.emit();
      return;
    }
    if (this.mode === 'editor' && this.doc) {
      const vis = visibleLineIndices(this.doc.lines, this.doc.folds, this.todoCfg.keywords);
      const h = this.bodyHeight();
      this.scrollTop = clamp(this.scrollTop + delta * 3, 0, Math.max(0, vis.length - h));
      this.emit();
    }
  }

  setHover(x: number, y: number): void {
    if (this.hover && this.hover.x === x && this.hover.y === y) return;
    this.hover = { x, y };
    this.emit();
  }

  clearHover(): void {
    if (this.hover === null) return;
    this.hover = null;
    this.emit();
  }

  placeCursor(line: number, col: number): void {
    const doc = this.doc;
    if (!doc) return;
    const l = clamp(line, 0, doc.lines.length - 1);
    const c = clamp(col, 0, chars(doc.lines[l]).length);
    doc.cursor = { line: l, col: c };
    doc.selection = null;
    doc.goalCol = null;
    this.ensureCursorVisible(doc);
    this.pendingKeys = [];
    this.emit();
  }

  agendaRowOfEntry(entryIndex: number): number {
    let row = 0;
    for (const g of this.agendaGroups) {
      row++; // group header row
      for (const e of g.entries) {
        if (this.agendaEntries.indexOf(e) === entryIndex) return row;
        row++;
      }
    }
    return Math.max(0, row - 1);
  }

  // -------------------------------------------------------------------------
  // Folding & headings
  // -------------------------------------------------------------------------

  toggleFoldAtCursor(): void {
    const doc = this.doc;
    if (!doc) return;
    const h = findHeadingAtOrBefore(doc.lines, doc.cursor.line, this.todoCfg.keywords);
    if (!h) {
      this.setMessage('Not on a heading', 'info');
      this.emit();
      return;
    }
    if (!headingHasChildren(doc.lines, h.line, this.todoCfg.keywords)) {
      this.setMessage('Heading has no children', 'info');
      this.emit();
      return;
    }
    if (doc.folds.has(h.line)) {
      doc.folds.delete(h.line);
      this.setMessage('Unfolded', 'info');
    } else {
      doc.folds.add(h.line);
      const end = subtreeEnd(doc.lines, h.line, this.todoCfg.keywords);
      if (doc.cursor.line > h.line && doc.cursor.line < end) {
        doc.cursor = { line: h.line, col: doc.cursor.col };
      }
      this.setMessage('Folded', 'info');
    }
    doc.selection = null;
    doc.goalCol = null;
    this.ensureCursorVisible(doc);
    this.emit();
  }

  foldAtLine(line: number): void {
    const doc = this.doc;
    if (!doc) return;
    if (!parseHeading(doc.lines[line] ?? '', this.todoCfg.keywords)) return;
    if (!headingHasChildren(doc.lines, line, this.todoCfg.keywords)) return;
    if (doc.folds.has(line)) {
      doc.folds.delete(line);
      this.setMessage('Unfolded', 'info');
    } else {
      doc.folds.add(line);
      const end = subtreeEnd(doc.lines, line, this.todoCfg.keywords);
      if (doc.cursor.line > line && doc.cursor.line < end) {
        doc.cursor = { line, col: doc.cursor.col };
      }
      this.setMessage('Folded', 'info');
    }
    this.ensureCursorVisible(doc);
    this.emit();
  }

  foldCycleAll(): void {
    const doc = this.doc;
    if (!doc) return;
    if (doc.folds.size > 0) {
      doc.folds.clear();
      this.setMessage('Unfolded all', 'info');
    } else {
      let count = 0;
      for (let i = 0; i < doc.lines.length; i++) {
        if (
          parseHeading(doc.lines[i], this.todoCfg.keywords) &&
          headingHasChildren(doc.lines, i, this.todoCfg.keywords)
        ) {
          doc.folds.add(i);
          count++;
        }
      }
      if (doc.cursor.line > 0) {
        // keep cursor visible
        const anc = findAncestors(doc.lines, doc.cursor.line, this.todoCfg.keywords);
        if (anc.length > 0) {
          const visibleAnc = anc.filter((a) => a === doc.cursor.line);
          if (visibleAnc.length === 0) {
            doc.cursor = { line: Math.min(...anc), col: 0 };
            doc.folds.delete(doc.cursor.line);
          }
        }
      }
      this.setMessage(`Folded ${count} headings`, 'info');
    }
    doc.goalCol = null;
    this.ensureCursorVisible(doc);
    this.emit();
  }

  private headingContext(doc: DocState): { line: number; info: ReturnType<typeof parseHeading> & object } | null {
    const h = findHeadingAtOrBefore(doc.lines, doc.cursor.line, this.todoCfg.keywords);
    if (!h) return null;
    return { line: h.line, info: h.info };
  }

  cycleTodoAtCursor(reverse = false): void {
    const doc = this.doc;
    if (!doc) return;
    const h = this.headingContext(doc);
    if (!h) {
      this.setMessage('Not on a heading', 'info');
      this.emit();
      return;
    }
    const next = cycleTodo(h.info, this.todoCfg, reverse);
    this.setHeadingOnLine(doc, h.line, { todo: next ?? undefined });
    this.setMessage(`TODO -> ${next ?? '(none)'}`, 'success');
    this.emit();
  }

  cycleTodoOnLine(line: number, reverse = false): void {
    const doc = this.doc;
    if (!doc) return;
    const info = parseHeading(doc.lines[line] ?? '', this.todoCfg.keywords);
    if (!info) return;
    const next = cycleTodo(info, this.todoCfg, reverse);
    const oldLen = chars(doc.lines[line]).length;
    this.setHeadingOnLine(doc, line, { todo: next ?? undefined });
    this.setMessage(`TODO -> ${next ?? '(none)'}`, 'success');
    this.emit();
  }

  private setHeadingOnLine(
    doc: DocState,
    line: number,
    patch: { todo?: string; priority?: string; tags?: string[]; title?: string },
  ): void {
    const info = parseHeading(doc.lines[line] ?? '', this.todoCfg.keywords);
    if (!info) return;
    const nextLine = rebuildHeading(info, patch);
    if (nextLine === doc.lines[line]) return;
    this.beginEdit(doc, 'heading', false);
    const next = [...doc.lines];
    next[line] = nextLine;
    const oldPrefixLen = doc.cursor.line === line ? chars(doc.lines[line]).length - chars(info.title).length : 0;
    const newPrefixLen = chars(nextLine).length - chars(patch.title ?? info.title).length;
    if (doc.cursor.line === line) {
      doc.cursor.col = clamp(doc.cursor.col + (newPrefixLen - oldPrefixLen), 0, chars(nextLine).length);
    }
    this.applyLinesDiff(doc, next);
    doc.modified = true;
    this.ensureCursorVisible(doc);
  }

  setTagsPrompt(): void {
    const doc = this.doc;
    if (!doc) return;
    const h = this.headingContext(doc);
    if (!h) {
      this.setMessage('Not on a heading', 'info');
      this.emit();
      return;
    }
    const line = h.line;
    this.prompt(
      'Tags (colon separated, empty clears): ',
      h.info.tags.join(':'),
      (value) => {
        const d = this.doc;
        if (!d) return;
        const tags = value
          .split(/[:\s]+/)
          .map((t) => t.trim())
          .filter(Boolean);
        this.setHeadingOnLine(d, line, { tags });
        this.setMessage(tags.length ? `Tags: :${tags.join(':')}:` : 'Tags cleared', 'success');
        this.emit();
      },
      undefined,
      {
        replaceOnType: true,
        complete: (v) => completeTags(v, this.docTagList()),
      },
    );
  }

  setPriorityPrompt(): void {
    const doc = this.doc;
    if (!doc) return;
    const h = this.headingContext(doc);
    if (!h) {
      this.setMessage('Not on a heading', 'info');
      this.emit();
      return;
    }
    const line = h.line;
    this.prompt(
      'Priority [#A/B/C, empty clears]: ',
      h.info.priority ?? '',
      (value) => {
        const d = this.doc;
        if (!d) return;
        const v = value.trim().toUpperCase();
        if (v && !/^[A-Z0-9]$/.test(v)) {
          this.setMessage('Priority must be one character A-Z or 0-9', 'error');
          this.emit();
          return;
        }
        this.setHeadingOnLine(d, line, { priority: v || undefined });
        this.setMessage(v ? `Priority [#${v}]` : 'Priority cleared', 'success');
        this.emit();
      },
      undefined,
      {
        replaceOnType: true,
        complete: completePriority,
      },
    );
  }

  private planningPrompt(kind: 'SCHEDULED' | 'DEADLINE'): void {
    const doc = this.doc;
    if (!doc) return;
    const h = this.headingContext(doc);
    if (!h) {
      this.setMessage('Not on a heading', 'info');
      this.emit();
      return;
    }
    const line = h.line;
    const plan = this.findPlanningForHeading(doc, line);
    const existing = kind === 'SCHEDULED' ? plan?.plan?.scheduledRaw : plan?.plan?.deadlineRaw;
    const label = kind === 'SCHEDULED' ? 'Scheduled' : 'Deadline';
    this.prompt(
      `${label} (YYYY-MM-DD, today, +3d, empty clears): `,
      existing ?? '',
      (value) => {
        const d = this.doc;
        if (!d) return;
        const raw = value.trim();
        let date: Date | null = null;
        if (raw) {
          date = parseDateInput(raw);
          if (!date) {
            this.setMessage(`Invalid date: ${raw}`, 'error');
            this.emit();
            return;
          }
        }
        this.setPlanning(d, line, kind, date, raw);
        this.setMessage(date ? `${label}: ${formatOrgDate(date)}` : `${label} cleared`, 'success');
        this.emit();
      },
      undefined,
      {
        replaceOnType: true,
        complete: completeDate,
      },
    );
  }

  schedulePrompt(): void {
    this.planningPrompt('SCHEDULED');
  }

  deadlinePrompt(): void {
    this.planningPrompt('DEADLINE');
  }

  private findPlanningForHeading(
    doc: DocState,
    headingLine: number,
  ): { line: number; plan: ReturnType<typeof parsePlanning> } | null {
    for (let i = headingLine + 1; i < doc.lines.length; i++) {
      const h = parseHeading(doc.lines[i], this.todoCfg.keywords);
      if (h) break;
      const p = parsePlanning(doc.lines[i]);
      if (p) return { line: i, plan: p };
      if (doc.lines[i].trim() === '') continue;
      // stop at first non-planning body line (allow planning line first only)
      break;
    }
    return null;
  }

  private setPlanning(
    doc: DocState,
    headingLine: number,
    kind: 'SCHEDULED' | 'DEADLINE',
    date: Date | null,
    rawInput: string,
  ): void {
    const existing = this.findPlanningForHeading(doc, headingLine);
    const plan = existing?.plan ?? {};
    const withTime = rawInput.includes(':');
    const formatted = date ? (withTime ? formatOrgDateTime(date, 'active') : formatOrgDate(date, 'active')) : undefined;
    if (kind === 'SCHEDULED') {
      plan.scheduled = date ?? undefined;
      plan.scheduledRaw = formatted;
    } else {
      plan.deadline = date ?? undefined;
      plan.deadlineRaw = formatted;
    }
    const parts: string[] = [];
    if (plan.scheduledRaw) parts.push(`SCHEDULED: ${plan.scheduledRaw}`);
    if (plan.deadlineRaw) parts.push(`DEADLINE: ${plan.deadlineRaw}`);
    if (plan.closedRaw) parts.push(`CLOSED: ${plan.closedRaw}`);
    const text = parts.join(' ');
    this.beginEdit(doc, 'planning', false);
    const next = [...doc.lines];
    if (existing) {
      if (text) next[existing.line] = text;
      else next.splice(existing.line, 1);
    } else if (text) {
      next.splice(headingLine + 1, 0, text);
    }
    this.applyLinesDiff(doc, next);
    doc.modified = true;
    const cursorLine =
      doc.cursor.line > headingLine ? doc.cursor.line + (next.length - doc.lines.length) : doc.cursor.line;
    doc.cursor.line = clamp(cursorLine, 0, doc.lines.length - 1);
    this.ensureCursorVisible(doc);
  }

  promoteDemoteHeading(dir: -1 | 1): void {
    const doc = this.doc;
    if (!doc) return;
    const h = this.headingContext(doc);
    if (!h) {
      this.setMessage('Not on a heading', 'info');
      this.emit();
      return;
    }
    const newLevel = clamp(h.info.level + dir, 1, 20);
    if (newLevel === h.info.level) return;
    this.beginEdit(doc, 'heading-level', false);
    const next = [...doc.lines];
    next[h.line] = '*'.repeat(newLevel) + next[h.line].slice(h.info.level);
    const colShift = newLevel - h.info.level;
    if (doc.cursor.line === h.line) doc.cursor.col = Math.max(0, doc.cursor.col + colShift);
    this.applyLinesDiff(doc, next);
    doc.modified = true;
    this.setMessage(`Heading level -> ${newLevel}`, 'success');
    this.ensureCursorVisible(doc);
    this.emit();
  }

  // -------------------------------------------------------------------------
  // Checkboxes / context / tables
  // -------------------------------------------------------------------------

  toggleCheckboxAtCursor(): void {
    const doc = this.doc;
    if (!doc) return;
    const line = doc.lines[doc.cursor.line];
    if (!parseCheckbox(line)) {
      this.setMessage('Not on a checkbox line', 'info');
      this.emit();
      return;
    }
    this.beginEdit(doc, 'checkbox', false);
    const next = [...doc.lines];
    next[doc.cursor.line] = toggleCheckbox(line);
    this.applyLinesDiff(doc, next);
    doc.modified = true;
    this.emit();
  }

  toggleCheckboxAtLine(line: number): void {
    const doc = this.doc;
    if (!doc) return;
    const cur = doc.lines[line];
    if (!parseCheckbox(cur ?? '')) return;
    this.beginEdit(doc, 'checkbox', false);
    const next = [...doc.lines];
    next[line] = toggleCheckbox(cur);
    this.applyLinesDiff(doc, next, { line, col: 0 });
    doc.modified = true;
    this.emit();
  }

  private inTable(doc: DocState): boolean {
    return findTableRange(doc.lines, doc.cursor.line) !== null;
  }

  private tableFormatSilently(doc: DocState): void {
    const res = formatTableAt(doc.lines, doc.cursor.line);
    if (!res) return;
    if (res.lines.every((l, i) => l === doc.lines[i])) return;
    this.beginEdit(doc, 'table-format', false);
    this.applyLinesDiff(doc, res.lines);
    doc.modified = true;
  }

  /** Handle TAB / S-TAB. Returns true when consumed by a table or heading fold. */
  handleTab(reverse: boolean): void {
    const doc = this.doc;
    if (!doc) return;
    if (this.inTable(doc)) {
      this.tableMoveCell(reverse);
      return;
    }
    // Heading fold
    const info = parseHeading(doc.lines[doc.cursor.line], this.todoCfg.keywords);
    if (info) {
      if (!reverse) {
        this.toggleFoldAtCursor();
      } else {
        if (!this.toggleFoldAtLineSafe()) return;
      }
      return;
    }
    if (reverse) {
      this.foldCycleAll();
      return;
    }
    // List indent or insert spaces
    const line = doc.lines[doc.cursor.line];
    if (/^\s*(?:[-+*]|\d+[.)])\s*/.test(line)) {
      this.insertText('  ', { coalesce: false, kind: 'indent' });
    } else {
      this.insertText('  ', { coalesce: false, kind: 'indent' });
    }
  }

  private toggleFoldAtLineSafe(): boolean {
    this.foldCycleAll();
    return true;
  }

  private tableMoveCell(reverse: boolean): void {
    const doc = this.doc;
    if (!doc) return;
    this.tableFormatSilently(doc);
    const range = findTableRange(doc.lines, doc.cursor.line);
    if (!range) return;
    const dataRows = tableDataRowIndices(doc.lines, range.start, range.end);
    if (dataRows.length === 0) return;
    let rowIdx = dataRows.indexOf(doc.cursor.line);
    if (rowIdx < 0) {
      // cursor on separator: pick nearest data row
      rowIdx = dataRows.findIndex((l) => l > doc.cursor.line);
      if (rowIdx < 0) rowIdx = dataRows.length - 1;
      doc.cursor.line = dataRows[rowIdx];
    }
    const line = doc.lines[doc.cursor.line];
    const cells = tableCellSpans(line);
    const cellCount = Math.max(1, cells.length);
    const currentCell = tableCellIndexAt(line, doc.cursor.col);
    if (!reverse) {
      if (currentCell < cellCount - 1) {
        doc.cursor.col = tableCellCursorStart(line, currentCell + 1);
      } else if (rowIdx < dataRows.length - 1) {
        const nl = dataRows[rowIdx + 1];
        doc.cursor = { line: nl, col: tableCellCursorStart(doc.lines[nl], 0) };
      } else {
        // append new row
        const res = insertTableRow(doc.lines, doc.cursor.line, 'below');
        if (res) {
          this.beginEdit(doc, 'table-row', false);
          this.applyLinesDiff(doc, res.lines, res.cursor);
          doc.modified = true;
        }
      }
    } else {
      if (currentCell > 0) {
        doc.cursor.col = tableCellCursorStart(line, currentCell - 1);
      } else if (rowIdx > 0) {
        const pl = dataRows[rowIdx - 1];
        const pcells = tableCellSpans(doc.lines[pl]);
        doc.cursor = { line: pl, col: tableCellCursorStart(doc.lines[pl], Math.max(0, pcells.length - 1)) };
      }
    }
    doc.selection = null;
    doc.goalCol = null;
    this.clampCursor(doc);
    this.ensureCursorVisible(doc);
    this.emit();
  }

  tableAlign(): void {
    const doc = this.doc;
    if (!doc) return;
    const res = formatTableAt(doc.lines, doc.cursor.line);
    if (!res) {
      this.setMessage('Not in a table', 'info');
      this.emit();
      return;
    }
    const changed = res.lines.some((l, i) => l !== doc.lines[i]);
    if (!changed) {
      this.setMessage('Table already aligned', 'info');
      this.emit();
      return;
    }
    const cell = tableCellIndexAt(doc.lines[doc.cursor.line], doc.cursor.col);
    this.beginEdit(doc, 'table-align', false);
    this.applyLinesDiff(doc, res.lines);
    doc.cursor.col = tableCellCursorStart(doc.lines[doc.cursor.line], cell);
    doc.modified = true;
    this.setMessage('Table aligned', 'success');
    this.ensureCursorVisible(doc);
    this.emit();
  }

  tableRecalculate(): void {
    const doc = this.doc;
    if (!doc) return;
    const res = recalcTableAt(doc.lines, doc.cursor.line);
    if (!res) {
      const range = findTableRange(doc.lines, doc.cursor.line);
      if (!range) this.setMessage('Not in a table', 'error');
      else this.setMessage('No #+TBLFM formula found for this table', 'error');
      this.emit();
      return;
    }
    this.beginEdit(doc, 'table-recalc', false);
    this.applyLinesDiff(doc, res.lines, { line: res.cursorLine, col: res.cursorCol });
    doc.modified = true;
    this.setMessage('Table recalculated', 'success');
    this.ensureCursorVisible(doc);
    this.emit();
  }

  private applyTableResult(res: { lines: string[]; cursor: Cursor } | null, kind: string, msg: string): void {
    const doc = this.doc;
    if (!doc) return;
    if (!res) {
      this.setMessage('Not in a table', 'error');
      this.emit();
      return;
    }
    this.beginEdit(doc, kind, false);
    this.applyLinesDiff(doc, res.lines, res.cursor);
    doc.modified = true;
    this.setMessage(msg, 'success');
    this.ensureCursorVisible(doc);
    this.emit();
  }

  tableInsertRow(where: 'above' | 'below' = 'below'): void {
    const doc = this.doc;
    if (!doc) return;
    const res = insertTableRow(doc.lines, doc.cursor.line, where);
    this.applyTableResult(res, 'table-row', 'Row inserted');
  }

  tableDeleteRow(): void {
    const doc = this.doc;
    if (!doc) return;
    const res = deleteTableRow(doc.lines, doc.cursor.line);
    this.applyTableResult(res, 'table-row', 'Row deleted');
  }

  tableAddColumn(): void {
    const doc = this.doc;
    if (!doc) return;
    const range = findTableRange(doc.lines, doc.cursor.line);
    if (!range) {
      this.setMessage('Not in a table', 'error');
      this.emit();
      return;
    }
    const line = doc.lines[doc.cursor.line];
    const cell = tableCellIndexAt(line, doc.cursor.col);
    const idx = cell + 1;
    const res = addTableColumn(doc.lines, doc.cursor.line, idx);
    this.applyTableResult(res, 'table-col', 'Column inserted');
  }

  tableDeleteColumn(): void {
    const doc = this.doc;
    if (!doc) return;
    const range = findTableRange(doc.lines, doc.cursor.line);
    if (!range) {
      this.setMessage('Not in a table', 'error');
      this.emit();
      return;
    }
    const line = doc.lines[doc.cursor.line];
    const cell = tableCellIndexAt(line, doc.cursor.col);
    const res = deleteTableColumn(doc.lines, doc.cursor.line, cell);
    this.applyTableResult(res, 'table-col', 'Column deleted');
  }

  // -------------------------------------------------------------------------
  // Clocking
  // -------------------------------------------------------------------------

  clockIn(): void {
    const doc = this.doc;
    if (!doc) return;
    const now = new Date();
    const res = clockIn(doc.lines, doc.cursor.line, now, this.todoCfg);
    if (!res.ok) {
      this.setMessage(res.error, 'error');
      this.emit();
      return;
    }
    this.beginEdit(doc, 'clock', false);
    this.applyLinesDiff(doc, res.lines, doc.cursor);
    doc.modified = true;
    this.resyncClock();
    const h = findHeadingAtOrBefore(doc.lines, doc.cursor.line, this.todoCfg.keywords);
    this.setMessage(`Clocked in at ${now.toTimeString().slice(0, 5)}${h ? ' — ' + h.info.title : ''}`, 'success');
    this.ensureCursorVisible(doc);
    this.emit();
  }

  clockOut(): void {
    const doc = this.doc;
    if (!doc || !this.activeClock) {
      this.setMessage('No active clock', 'info');
      this.emit();
      return;
    }
    const now = new Date();
    const res = clockOut(doc.lines, this.activeClock, now);
    this.beginEdit(doc, 'clock', false);
    this.applyLinesDiff(doc, res.lines);
    doc.modified = true;
    this.activeClock = null;
    this.resyncClock();
    this.setMessage(`Clocked out — ${formatHM(res.durationMs)}`, 'success');
    this.emit();
  }

  clockReport(): void {
    const doc = this.doc;
    if (!doc) return;
    const report = buildClockReport(doc.lines, new Date(), this.todoCfg.keywords);
    const lines = formatClockReport(report);
    const todayTotal = clockTotalForDay(report.intervals, new Date(), new Date());
    lines.push('');
    lines.push(`Today: ${formatHM(todayTotal)}`);
    if (this.activeClock) {
      lines.push(
        `Running clock since ${new Date(this.activeClock.startMs).toTimeString().slice(0, 5)} (${formatHM(Date.now() - this.activeClock.startMs)})`,
      );
    }
    this.showOutput('Clock report', lines);
  }

  // -------------------------------------------------------------------------
  // Code blocks
  // -------------------------------------------------------------------------

  async executeBlockAtCursor(): Promise<void> {
    const doc = this.doc;
    if (!doc) return;
    const block = findCodeBlockAt(doc.lines, doc.cursor.line);
    if (!block) {
      this.setMessage('Not inside a #+BEGIN_SRC block', 'info');
      this.emit();
      return;
    }
    if (this.busy) {
      this.setMessage('A code block is already running', 'info');
      this.emit();
      return;
    }
    const code = doc.lines.slice(block.bodyStart, block.bodyEnd).join('\n');
    const cwd = doc.path ? dirname(doc.path) : process.cwd();
    this.busy = `Running ${block.lang || 'code'} block…`;
    this.setMessage(`Running ${block.lang || 'code'} block...`, 'info');
    this.emit();
    const result = await executeCodeBlock(block.lang, code, cwd);
    this.busy = null;
    if (this.doc !== doc) {
      this.emit();
      return;
    }
    const outputLines = result.output ? result.output.split('\n') : [];
    const finalOutput = result.ok
      ? outputLines
      : [result.error ?? `Exit code ${result.exitCode}`, ...outputLines].filter(Boolean);
    if (this.doc === doc && block.endLine < doc.lines.length) {
      this.beginEdit(doc, 'code-result', false);
      const res = replaceResults(doc.lines, block.endLine, finalOutput);
      const newCount = res.end - res.start;
      const oldCount = doc.lines.length - (res.lines.length - newCount);
      const next = [...res.lines];
      doc.lines = next;
      doc.folds = this.shiftFolds(doc.folds, res.start, oldCount, newCount);
      doc.modified = true;
      this.clampCursor(doc);
      this.resyncClock();
      this.ensureCursorVisible(doc);
    }
    const title = `Code result — ${block.lang || 'shell'} · ${result.ok ? 'ok' : 'failed'} · ${result.durationMs}ms`;
    const displayLines = result.ok
      ? outputLines.length
        ? outputLines
        : ['(no output)']
      : [result.error ?? `Exit code ${result.exitCode}`, ...outputLines].filter(Boolean);
    this.showOutput(title, displayLines);
    this.setMessage(
      result.ok ? `Executed in ${result.durationMs}ms` : `Execution failed (exit ${result.exitCode ?? 'error'})`,
      result.ok ? 'success' : 'error',
    );
    this.emit();
  }

  runContextAction(): void {
    const doc = this.doc;
    if (!doc) return;
    if (this.inTable(doc)) {
      const hasFormula = recalcTableAt(doc.lines, doc.cursor.line) !== null;
      if (hasFormula) this.tableRecalculate();
      else this.tableAlign();
      return;
    }
    if (findCodeBlockAt(doc.lines, doc.cursor.line)) {
      void this.executeBlockAtCursor();
      return;
    }
    if (parseCheckbox(doc.lines[doc.cursor.line])) {
      this.toggleCheckboxAtCursor();
      return;
    }
    this.setMessage('Nothing to do here (C-c C-c works in tables, code blocks, checkboxes)', 'info');
    this.emit();
  }

  // -------------------------------------------------------------------------
  // Overlays: prompt, output, help, palette, file picker, search, confirm
  // -------------------------------------------------------------------------

  prompt(
    promptText: string,
    initial: string,
    onSubmit: (value: string) => void,
    hint?: string,
    opts?: { replaceOnType?: boolean; complete?: (value: string) => string[] },
  ): void {
    this.pendingKeys = [];
    const complete = opts?.complete;
    const completions = complete ? complete(initial) : undefined;
    this.overlay = {
      kind: 'minibuffer',
      prompt: promptText,
      value: initial,
      cursor: chars(initial).length,
      hint,
      replaceOnType: opts?.replaceOnType ?? false,
      complete,
      completions,
      completionIndex: -1,
      completionSource: initial,
      cycling: false,
      onSubmit,
    };
    this.emit();
  }

  private docTagList(): string[] {
    const doc = this.doc;
    if (!doc) return [];
    const tags = new Set<string>();
    for (const line of doc.lines) {
      const h = parseHeading(line, this.todoCfg.keywords);
      if (h) for (const t of h.tags) tags.add(t);
    }
    return [...tags].sort((a, b) => a.localeCompare(b));
  }

  /** Build a minibuffer overlay with live recomputed completion candidates. */
  private minibufferEdit(
    o: Extract<Overlay, { kind: 'minibuffer' }>,
    value: string,
    cursor = chars(value).length,
  ): Extract<Overlay, { kind: 'minibuffer' }> {
    const completions = o.complete ? o.complete(value) : undefined;
    return {
      ...o,
      value,
      cursor,
      replaceOnType: false,
      completions,
      completionIndex: -1,
      completionSource: value,
      cycling: false,
    };
  }

  /** Click a candidate in the completion popup: enter directories, submit files/values. */
  clickCompletion(index: number): void {
    const o = this.overlay;
    if (!o || o.kind !== 'minibuffer') return;
    const items = o.completions ?? [];
    const cand = items[index];
    if (cand === undefined) return;
    if (cand.endsWith('/')) {
      const children = o.complete ? o.complete(cand) : [];
      this.overlay = {
        ...o,
        value: cand,
        cursor: chars(cand).length,
        completions: children,
        completionIndex: -1,
        completionSource: cand,
        cycling: false,
        replaceOnType: false,
      };
      this.emit();
      return;
    }
    const submit = o.onSubmit;
    this.overlay = null;
    submit(cand);
    this.emit();
  }

  showOutput(title: string, lines: string[]): void {
    this.overlay = { kind: 'output', title, lines, scroll: 0 };
    this.emit();
  }

  openHelp(): void {
    this.pendingKeys = [];
    this.overlay = { kind: 'help', scroll: 0 };
    this.emit();
  }

  openPalette(): void {
    this.pendingKeys = [];
    this.overlay = { kind: 'palette', query: '', selected: 0, scroll: 0 };
    this.emit();
  }

  getCommands(): PaletteCommand[] {
    return [
      {
        id: 'save-buffer',
        name: 'save-buffer',
        keys: 'C-x C-s',
        description: 'Save the current file',
        run: () => this.save(),
      },
      {
        id: 'write-file',
        name: 'write-file',
        keys: 'C-x C-w',
        description: 'Save under a different path',
        run: () => this.writeFilePrompt(),
      },
      {
        id: 'find-file',
        name: 'find-file',
        keys: 'C-x C-f',
        description: 'Open a file by path',
        run: () => this.findFilePrompt(),
      },
      {
        id: 'new-file',
        name: 'new-file',
        keys: 'C-x C-n',
        description: 'Create a new org buffer',
        run: () => this.newFilePrompt(),
      },
      {
        id: 'open-file-picker',
        name: 'open-file-picker',
        keys: 'C-x C-d',
        description: 'Browse org files in ~/org',
        run: () => this.openFilePicker(),
      },
      {
        id: 'other-buffer',
        name: 'other-buffer',
        keys: 'C-x o',
        description: 'Switch to the next open buffer',
        run: () => this.otherBuffer(),
      },
      {
        id: 'next-tab',
        name: 'next-tab',
        keys: 'C-x RIGHT',
        description: 'Switch to the next tab in the tab bar',
        run: () => this.cycleBuffer(1),
      },
      {
        id: 'previous-tab',
        name: 'previous-tab',
        keys: 'C-x LEFT',
        description: 'Switch to the previous tab in the tab bar',
        run: () => this.cycleBuffer(-1),
      },
      {
        id: 'switch-to-buffer',
        name: 'switch-to-buffer',
        keys: 'M-1…M-9',
        description: 'Pick an open tab from the tab bar',
        run: () => this.switchToBufferPrompt(),
      },
      {
        id: 'close-tab',
        name: 'close-tab',
        keys: 'C-x k',
        description: 'Close a tab (asks to save unsaved changes)',
        run: () => this.killBuffer(),
      },
      {
        id: 'kill-buffer',
        name: 'kill-buffer',
        keys: 'C-x k',
        description: 'Close the current buffer',
        run: () => this.killBuffer(),
      },
      {
        id: 'agenda',
        name: 'org-agenda',
        keys: 'C-c C-a',
        description: 'Show agenda across ~/org',
        run: () => this.openAgenda(),
      },
      {
        id: 'cycle-todo',
        name: 'org-todo',
        keys: 'C-c C-t',
        description: 'Cycle TODO state on heading',
        run: () => this.cycleTodoAtCursor(),
      },
      {
        id: 'set-tags',
        name: 'org-set-tags',
        keys: 'C-c C-q',
        description: 'Edit heading tags',
        run: () => this.setTagsPrompt(),
      },
      {
        id: 'set-priority',
        name: 'org-priority',
        keys: 'C-c C-,',
        description: 'Set heading priority',
        run: () => this.setPriorityPrompt(),
      },
      {
        id: 'schedule',
        name: 'org-schedule',
        keys: 'C-c C-s',
        description: 'Schedule the heading',
        run: () => this.schedulePrompt(),
      },
      {
        id: 'deadline',
        name: 'org-deadline',
        keys: 'C-c C-d',
        description: 'Set a deadline',
        run: () => this.deadlinePrompt(),
      },
      {
        id: 'clock-in',
        name: 'org-clock-in',
        keys: 'C-c C-x C-i',
        description: 'Start clocking under this heading',
        run: () => this.clockIn(),
      },
      {
        id: 'clock-out',
        name: 'org-clock-out',
        keys: 'C-c C-x C-o',
        description: 'Stop the running clock',
        run: () => this.clockOut(),
      },
      {
        id: 'clock-report',
        name: 'org-clock-report',
        keys: 'C-c C-x C-r',
        description: 'Show time clocked per heading',
        run: () => this.clockReport(),
      },
      {
        id: 'toggle-checkbox',
        name: 'org-toggle-checkbox',
        keys: 'C-c C-c',
        description: 'Toggle checkbox on list item',
        run: () => this.toggleCheckboxAtCursor(),
      },
      {
        id: 'context',
        name: 'org-ctrl-c-ctrl-c',
        keys: 'C-c C-c',
        description: 'Align/recalc table, run code block, toggle checkbox',
        run: () => this.runContextAction(),
      },
      {
        id: 'table-align',
        name: 'org-table-align',
        keys: 'C-c C-c',
        description: 'Align the table at point',
        run: () => this.tableAlign(),
      },
      {
        id: 'table-add-row',
        name: 'org-table-insert-row',
        keys: 'M-RET',
        description: 'Insert a table row',
        run: () => this.tableInsertRow('below'),
      },
      {
        id: 'table-delete-row',
        name: 'org-table-delete-row',
        keys: '',
        description: 'Delete current table row',
        run: () => this.tableDeleteRow(),
      },
      {
        id: 'table-add-column',
        name: 'org-table-insert-column',
        keys: '',
        description: 'Insert a table column to the right',
        run: () => this.tableAddColumn(),
      },
      {
        id: 'table-delete-column',
        name: 'org-table-delete-column',
        keys: '',
        description: 'Delete current table column',
        run: () => this.tableDeleteColumn(),
      },
      {
        id: 'table-recalc',
        name: 'org-table-recalculate',
        keys: 'C-c C-c',
        description: 'Evaluate #+TBLFM formulas',
        run: () => this.tableRecalculate(),
      },
      {
        id: 'execute-block',
        name: 'org-babel-execute-src-block',
        keys: 'C-c C-c',
        description: 'Execute the code block at point',
        run: () => void this.executeBlockAtCursor(),
      },
      {
        id: 'toggle-fold',
        name: 'org-cycle',
        keys: 'TAB',
        description: 'Fold/unfold heading at point',
        run: () => this.toggleFoldAtCursor(),
      },
      {
        id: 'fold-all',
        name: 'org-shifttab',
        keys: 'S-TAB',
        description: 'Cycle global folds',
        run: () => this.foldCycleAll(),
      },
      {
        id: 'toggle-line-numbers',
        name: 'toggle-line-numbers',
        keys: '',
        description: 'Toggle absolute line numbers in the editor',
        run: () => this.toggleLineNumbers(),
      },
      {
        id: 'search',
        name: 'isearch-forward',
        keys: 'C-s',
        description: 'Incremental search in buffer',
        run: () => this.startSearch(),
      },
      {
        id: 'goto-line',
        name: 'goto-line',
        keys: '',
        description: 'Jump to a line number',
        run: () => this.gotoLinePrompt(),
      },
      {
        id: 'promote',
        name: 'org-do-promote',
        keys: 'M-LEFT',
        description: 'Promote heading',
        run: () => this.promoteDemoteHeading(-1),
      },
      {
        id: 'demote',
        name: 'org-do-demote',
        keys: 'M-RIGHT',
        description: 'Demote heading',
        run: () => this.promoteDemoteHeading(1),
      },
      {
        id: 'welcome',
        name: 'welcome-screen',
        keys: '',
        description: 'Return to the welcome screen',
        run: () => this.showWelcome(),
      },
      {
        id: 'help',
        name: 'jojo-help',
        keys: 'C-h',
        description: 'Show keybindings and help',
        run: () => this.openHelp(),
      },
      {
        id: 'quit',
        name: 'save-buffers-kill-terminal',
        keys: 'C-x C-c',
        description: 'Quit JOJO',
        run: () => this.requestQuit(),
      },
    ];
  }

  filteredPalette(): PaletteCommand[] {
    if (this.overlay?.kind !== 'palette') return [];
    const q = this.overlay.query.trim().toLowerCase();
    const all = this.getCommands();
    if (!q) return all;
    const terms = q.split(/\s+/);
    return all
      .filter((c) => {
        const hay = `${c.name} ${c.description} ${c.keys ?? ''}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      })
      .sort((a, b) => {
        const an = a.name.toLowerCase().startsWith(q) ? 0 : 1;
        const bn = b.name.toLowerCase().startsWith(q) ? 0 : 1;
        return an - bn || a.name.localeCompare(b.name);
      });
  }

  filteredFiles(): OrgFileInfo[] {
    if (this.overlay?.kind !== 'filePicker') return [];
    const q = this.overlay.query.trim().toLowerCase();
    if (!q) return this.orgFiles;
    return this.orgFiles.filter((f) => f.path.toLowerCase().includes(q) || f.name.toLowerCase().includes(q));
  }

  runCommand(cmd: PaletteCommand): void {
    this.overlay = null;
    this.pendingKeys = [];
    cmd.run();
    this.emit();
  }

  showWelcome(): void {
    this.mode = 'welcome';
    this.overlay = null;
    this.pendingKeys = [];
    this.welcomeSelected = 0;
    this.emit();
  }

  // -------------------------------------------------------------------------
  // Search
  // -------------------------------------------------------------------------

  startSearch(): void {
    const doc = this.doc;
    if (!doc) return;
    this.pendingKeys = [];
    const cur = { ...doc.cursor };
    this.overlay = {
      kind: 'search',
      query: '',
      startCursor: { ...cur },
      originalCursor: { ...cur },
      originalFolds: [...doc.folds],
      wrapped: false,
    };
    doc.selection = null;
    this.emit();
  }

  private updateSearch(query: string): void {
    const doc = this.doc;
    const o = this.overlay;
    if (!doc || !o || o.kind !== 'search') return;
    o.query = query;
    if (!query) {
      doc.cursor = { ...o.originalCursor };
      doc.folds = new Set(o.originalFolds);
      o.wrapped = false;
      this.ensureCursorVisible(doc);
      return;
    }
    const q = query.toLowerCase();
    let found: Cursor | null = null;
    const { line: sl, col: sc } = o.startCursor;
    const n = doc.lines.length;
    for (let k = 0; k < n; k++) {
      const li = (sl + k) % n;
      const line = doc.lines[li];
      const lower = line.toLowerCase();
      let from = 0;
      if (k === 0) {
        // from start cursor col in codepoints -> approximate codepoint index using slice
        from = chars(line).slice(0, sc).join('').length;
        from = Math.min(from, lower.length);
      }
      let idx = lower.indexOf(q, from);
      if (idx < 0 && k === 0) idx = lower.indexOf(q, 0);
      if (idx >= 0) {
        const codeCol = chars(line.slice(0, idx)).length;
        found = { line: li, col: codeCol };
        o.wrapped = k > 0 || (k === 0 && idx < from);
        break;
      }
    }
    if (found) {
      // unfold ancestors of found line
      const anc = findAncestors(doc.lines, found.line, this.todoCfg.keywords);
      for (const a of anc) doc.folds.delete(a);
      doc.cursor = found;
      this.ensureCursorVisible(doc);
    } else {
      o.wrapped = false;
    }
  }

  private closeSearch(accept: boolean): void {
    const doc = this.doc;
    const o = this.overlay;
    if (!doc || !o || o.kind !== 'search') return;
    if (!accept) {
      doc.cursor = { ...o.originalCursor };
      doc.folds = new Set(o.originalFolds);
      this.ensureCursorVisible(doc);
      this.setMessage('Search cancelled', 'info');
    } else {
      this.setMessage(o.query ? `Search: ${o.query}` : 'Search', 'info');
    }
    this.overlay = null;
    this.emit();
  }

  // -------------------------------------------------------------------------
  // Agenda
  // -------------------------------------------------------------------------

  openAgenda(): void {
    const doc = this.doc;
    this.pendingKeys = [];
    this.overlay = null;
    const entries = gatherAgenda(doc?.path ?? null, doc?.lines ?? null, this.todoCfg);
    this.agendaGroups = groupAgenda(entries);
    this.agendaEntries = this.agendaGroups.flatMap((g) => g.entries);
    this.agendaSelected = 0;
    this.agendaScroll = 0;
    const report = doc ? buildClockReport(doc.lines, new Date(), this.todoCfg.keywords) : null;
    const summary: string[] = [];
    if (report) {
      summary.push(`Total clocked: ${formatHM(report.totalMs)}`);
      summary.push(`Today: ${formatHM(clockTotalForDay(report.intervals, new Date(), new Date()))}`);
    }
    if (this.activeClock) {
      summary.push(`⏱ running ${formatHM(Date.now() - this.activeClock.startMs)}`);
    }
    this.agendaSummary = summary;
    this.mode = 'agenda';
    this.emit();
  }

  refreshAgenda(): void {
    this.openAgenda();
    this.setMessage('Agenda refreshed', 'success');
    this.emit();
  }

  closeAgenda(): void {
    this.mode = 'editor';
    this.overlay = null;
    if (!this.doc) {
      this.makeScratch();
    }
    this.ensureCursorVisible(this.doc!);
    this.emit();
  }

  private makeScratch(): void {
    this.openDoc(this.makeDoc(null, [''], false, true));
  }

  agendaMove(delta: number): void {
    const max = Math.max(0, this.agendaEntries.length - 1);
    if (this.agendaEntries.length === 0) return;
    this.agendaSelected = clamp(this.agendaSelected + delta, 0, max);
    const h = Math.max(4, this.bodyHeight() - 1);
    const row = this.agendaRowOfEntry(this.agendaSelected);
    if (row < this.agendaScroll) this.agendaScroll = row;
    else if (row >= this.agendaScroll + h) this.agendaScroll = row - h + 1;
    this.emit();
  }

  agendaPage(delta: number): void {
    this.agendaMove(delta * Math.max(1, this.bodyHeight() - 3));
  }

  jumpToAgendaEntry(entry: AgendaEntry): void {
    // Jumping to an entry opens/switches to its buffer and keeps the current
    // buffer open (with any unsaved edits intact).
    this.doJumpToAgenda(entry);
  }

  private doJumpToAgenda(entry: AgendaEntry): void {
    const p = resolveUserPath(entry.file);
    if (!this.doc || this.doc.path !== p) {
      try {
        this.loadFileInternal(p, { silent: true });
      } catch (err) {
        this.setMessage(`Cannot open ${p}: ${err instanceof Error ? err.message : String(err)}`, 'error');
        this.emit();
        return;
      }
    }
    this.mode = 'editor';
    this.overlay = null;
    this.pendingKeys = [];
    const doc = this.doc!;
    const line = clamp(entry.line, 0, doc.lines.length - 1);
    const anc = findAncestors(doc.lines, line, this.todoCfg.keywords);
    for (const a of anc) doc.folds.delete(a);
    doc.folds.delete(line);
    doc.cursor = { line, col: 0 };
    doc.selection = null;
    doc.goalCol = null;
    this.ensureCursorVisible(doc);
    this.setMessage(`Jumped to ${displayPath(p)}:${line + 1}`, 'info');
    this.emit();
  }

  // -------------------------------------------------------------------------
  // Keyboard dispatch
  // -------------------------------------------------------------------------

  handleKey(input: string, key: InkKey): void {
    const norm = normalizeKey(input, key);
    if (!norm.token) return;
    if (norm.isPaste && norm.printable !== null) {
      this.routePaste(norm.printable);
      return;
    }
    if (this.overlay) {
      this.handleOverlayKey(norm);
      return;
    }
    if (this.mode === 'welcome') {
      this.handleWelcomeKey(norm);
      return;
    }
    if (this.mode === 'agenda') {
      this.handleAgendaKey(norm);
      return;
    }
    if (this.mode === 'editor') {
      this.handleEditorKey(norm);
    }
  }

  handlePaste(text: string): void {
    this.routePaste(text);
  }

  private routePaste(text: string): void {
    if (this.mode === 'welcome') {
      this.welcomeDismiss();
    }
    const o = this.overlay;
    if (o) {
      if (o.kind === 'minibuffer') {
        const baseValue = o.replaceOnType ? '' : o.value;
        const baseCursor = o.replaceOnType ? 0 : o.cursor;
        const a = chars(baseValue);
        const insert = text.replace(/\r?\n/g, ' ');
        a.splice(baseCursor, 0, ...chars(insert));
        this.overlay = this.minibufferEdit(o, a.join(''), baseCursor + chars(insert).length);
        this.emit();
        return;
      }
      if (o.kind === 'search') {
        this.updateSearch(o.query + text.replace(/\r?\n/g, ' '));
        this.emit();
        return;
      }
      if (o.kind === 'palette') {
        this.overlay = { ...o, query: o.query + text.replace(/\r?\n/g, ' '), selected: 0, scroll: 0 };
        this.emit();
        return;
      }
      if (o.kind === 'filePicker') {
        this.overlay = { ...o, query: o.query + text.replace(/\r?\n/g, ' '), selected: 0, scroll: 0 };
        this.emit();
        return;
      }
      return;
    }
    if (this.mode === 'editor') {
      this.pasteText(text);
    }
  }

  private handleWelcomeKey(norm: NormalizedKey): void {
    const t = norm.token;
    if (this.pendingKeys.length > 0) {
      if (t === 'ESC' || t === 'C-g') {
        this.pendingKeys = [];
        this.setMessage('Quit', 'info');
        this.emit();
        return;
      }
      const seq = [...this.pendingKeys, t].join(' ');
      const res = this.dispatchChord(seq);
      if (this.message && /^(?:C-[xc])(?: C-x)?-$/.test(this.message.text)) {
        this.message = null;
      }
      if (res === 'prefix') {
        this.pendingKeys.push(t);
      } else {
        this.pendingKeys = [];
        if (res === 'unknown') this.setMessage(`${seq} is not bound`, 'error');
      }
      this.emit();
      return;
    }
    if (t === 'C-x') {
      this.pendingKeys = ['C-x'];
      this.setMessage('C-x-', 'info');
      this.emit();
      return;
    }
    if (t === 'C-c') {
      this.requestQuit();
      return;
    }
    if (t === 'UP' || t === 'k' || t === 'C-p') {
      if (this.recents.length > 0) this.welcomeMove(-1);
      return;
    }
    if (t === 'DOWN' || t === 'j' || t === 'C-n') {
      if (this.recents.length > 0) this.welcomeMove(1);
      return;
    }
    if (norm.printable && /^[1-9]$/.test(norm.printable)) {
      const idx = Number(norm.printable) - 1;
      if (this.openWelcomeIndex(idx)) return;
    }
    if (t === 'RET' || t === 'C-m') {
      if (this.openWelcomeIndex(this.welcomeSelected)) return;
      if (this.doc) {
        this.welcomeDismiss();
        return;
      }
      // No recent files to open: stay on the welcome screen rather than
      // silently creating a new empty file.
      return;
    }
    // A file passed on the command line is already loaded; any key enters it.
    if (this.doc) {
      this.welcomeDismiss();
      return;
    }
    // When recent files exist, keep focus on the list instead of opening a
    // new file by default. Only fall back to a scratch buffer when there is
    // no history to select from.
    if (this.recents.length === 0) {
      this.welcomeDismiss();
    }
  }

  private welcomeRecents(): string[] {
    return this.recents.slice(0, 5);
  }

  private welcomeMove(delta: number): void {
    const count = this.welcomeRecents().length;
    if (count === 0) return;
    const next = clamp(this.welcomeSelected + delta, 0, count - 1);
    if (next === this.welcomeSelected) return;
    this.welcomeSelected = next;
    this.emit();
  }

  /** Sync the highlighted recent file (used by mouse hover and tests). */
  setWelcomeSelected(index: number): void {
    const count = this.welcomeRecents().length;
    if (count === 0) {
      if (this.welcomeSelected !== 0) {
        this.welcomeSelected = 0;
        this.emit();
      }
      return;
    }
    const next = clamp(index, 0, count - 1);
    if (next === this.welcomeSelected) return;
    this.welcomeSelected = next;
    this.emit();
  }

  private openWelcomeIndex(index: number): boolean {
    const file = this.recents[index];
    if (!file || !existsSync(file)) return false;
    this.welcomeSelected = index;
    this.loadFileInternal(file);
    this.mode = 'editor';
    this.overlay = null;
    this.pendingKeys = [];
    this.ensureCursorVisible(this.doc!);
    this.emit();
    return true;
  }

  private handleAgendaKey(norm: NormalizedKey): void {
    const t = norm.token;
    if (t === 'UP' || t === 'k' || t === 'C-p') this.agendaMove(-1);
    else if (t === 'DOWN' || t === 'j' || t === 'C-n') this.agendaMove(1);
    else if (t === 'PGUP' || t === 'M-v') this.agendaPage(-1);
    else if (t === 'PGDN' || t === 'C-v') this.agendaPage(1);
    else if (t === 'RET' || t === 'C-m') {
      const e = this.agendaEntries[this.agendaSelected];
      if (e) this.jumpToAgendaEntry(e);
    } else if (t === 'ESC' || t === 'q' || t === 'C-g' || t === 'C-x' || t === 'C-c') this.closeAgenda();
    else if (t === 'r') this.refreshAgenda();
    else if (t === 'C-h' || t === 'F1') this.openHelp();
    else if (t === 'c') this.clockReport();
    else if (t === 'HOME' || t === 'M-<') {
      this.agendaSelected = 0;
      this.agendaScroll = 0;
      this.emit();
    } else if (t === 'END' || t === 'M->') {
      this.agendaSelected = Math.max(0, this.agendaEntries.length - 1);
      this.emit();
    }
  }

  private handleOverlayKey(norm: NormalizedKey): void {
    const o = this.overlay;
    if (!o) return;
    const t = norm.token;
    if (o.kind === 'minibuffer') {
      if (t === 'RET' || t === 'C-m') {
        let value = o.value;
        if (
          o.complete &&
          o.completionIndex !== undefined &&
          o.completionIndex >= 0 &&
          o.completions &&
          o.completions[o.completionIndex] !== undefined
        ) {
          const cand = o.completions[o.completionIndex];
          if (cand.endsWith('/')) {
            const children = o.complete(cand);
            this.overlay = {
              ...o,
              value: cand,
              cursor: chars(cand).length,
              completions: children,
              completionIndex: -1,
              completionSource: cand,
              cycling: false,
              replaceOnType: false,
            };
            this.emit();
            return;
          }
          value = cand;
        }
        const submit = o.onSubmit;
        this.overlay = null;
        submit(value);
        this.emit();
        return;
      }
      if (t === 'ESC' || t === 'C-g') {
        this.overlay = null;
        this.setMessage('Cancelled', 'info');
        this.emit();
        return;
      }
      if (t === 'TAB' || t === 'S-TAB') {
        if (!o.complete) return;
        let items = o.completions ?? [];
        let idx = o.completionIndex ?? -1;
        if (!o.cycling) {
          items = o.complete(o.value);
          if (items.length === 0) {
            this.setMessage('没有匹配的补全项', 'info');
            this.emit();
            return;
          }
          idx = t === 'S-TAB' ? items.length - 1 : 0;
        } else {
          if (items.length === 0) items = o.complete(o.value);
          if (items.length === 0) return;
          idx =
            idx < 0
              ? t === 'S-TAB'
                ? items.length - 1
                : 0
              : (idx + (t === 'S-TAB' ? -1 : 1) + items.length) % items.length;
        }
        const cand = items[idx];
        if (cand.endsWith('/')) {
          const children = o.complete(cand);
          this.overlay = {
            ...o,
            value: cand,
            cursor: chars(cand).length,
            completions: children,
            completionIndex: -1,
            completionSource: cand,
            cycling: false,
            replaceOnType: false,
          };
          this.emit();
          return;
        }
        this.overlay = {
          ...o,
          value: cand,
          cursor: chars(cand).length,
          completions: items,
          completionIndex: idx,
          completionSource: o.cycling ? (o.completionSource ?? o.value) : o.value,
          cycling: true,
          replaceOnType: false,
        };
        this.emit();
        return;
      }
      if (t === 'UP' || t === 'DOWN') {
        if (!o.complete) return;
        const items = o.completions ?? [];
        if (items.length === 0) return;
        let idx = o.completionIndex ?? -1;
        if (idx < 0) idx = t === 'DOWN' ? 0 : items.length - 1;
        else idx = (idx + (t === 'DOWN' ? 1 : -1) + items.length) % items.length;
        const cand = items[idx];
        this.overlay = {
          ...o,
          value: cand,
          cursor: chars(cand).length,
          completionIndex: idx,
          completionSource: o.cycling ? (o.completionSource ?? o.value) : o.value,
          cycling: true,
          replaceOnType: false,
        };
        this.emit();
        return;
      }
      if (t === 'LEFT' || t === 'C-b') {
        this.overlay = {
          ...o,
          cursor: Math.max(0, o.cursor - 1),
          replaceOnType: false,
          completionIndex: -1,
          cycling: false,
        };
      } else if (t === 'RIGHT' || t === 'C-f') {
        this.overlay = {
          ...o,
          cursor: Math.min(chars(o.value).length, o.cursor + 1),
          replaceOnType: false,
          completionIndex: -1,
          cycling: false,
        };
      } else if (t === 'HOME' || t === 'C-a') {
        this.overlay = { ...o, cursor: 0, replaceOnType: false, completionIndex: -1, cycling: false };
      } else if (t === 'END' || t === 'C-e') {
        this.overlay = {
          ...o,
          cursor: chars(o.value).length,
          replaceOnType: false,
          completionIndex: -1,
          cycling: false,
        };
      } else if (t === 'BS' || t === 'C-h') {
        if (o.cursor > 0) {
          const a = chars(o.value);
          a.splice(o.cursor - 1, 1);
          this.overlay = this.minibufferEdit(o, a.join(''), o.cursor - 1);
        }
      } else if (t === 'DEL' || t === 'C-d') {
        const a = chars(o.value);
        if (o.cursor < a.length) {
          a.splice(o.cursor, 1);
          this.overlay = this.minibufferEdit(o, a.join(''), o.cursor);
        }
      } else if (t === 'C-k') {
        const a = chars(o.value);
        if (o.cursor < a.length) {
          this.clipboard = a.slice(o.cursor).join('');
          this.overlay = this.minibufferEdit(o, a.slice(0, o.cursor).join(''), o.cursor);
        }
      } else if (norm.printable !== null && norm.printable !== undefined) {
        const text = norm.printable.replace(/\r?\n/g, ' ');
        const baseValue = o.replaceOnType ? '' : o.value;
        const baseCursor = o.replaceOnType ? 0 : o.cursor;
        const a = chars(baseValue);
        a.splice(baseCursor, 0, ...chars(text));
        this.overlay = this.minibufferEdit(o, a.join(''), baseCursor + chars(text).length);
      } else {
        return;
      }
      this.emit();
      return;
    }
    if (o.kind === 'search') {
      if (t === 'RET' || t === 'C-m') {
        this.closeSearch(true);
      } else if (t === 'ESC' || t === 'C-g') {
        this.closeSearch(false);
      } else if (t === 'BS' || t === 'C-h') {
        if (o.query === '') this.closeSearch(false);
        else {
          const a = chars(o.query);
          a.pop();
          this.updateSearch(a.join(''));
          this.emit();
        }
      } else if (norm.printable) {
        this.updateSearch(o.query + norm.printable.replace(/\r?\n/g, ''));
        this.emit();
      } else if (t === 'C-s') {
        // find next by advancing start cursor a little
        const next = { ...this.doc!.cursor };
        const line = this.doc!.lines[next.line];
        next.col = Math.min(chars(line).length, next.col + 1);
        this.overlay = { ...o, startCursor: next };
        if (o.query) this.updateSearch(o.query);
        this.emit();
      }
      return;
    }
    if (o.kind === 'palette') {
      const items = this.filteredPalette();
      if (t === 'TAB' || t === 'S-TAB') {
        const q = o.query.trim();
        const allNames = this.getCommands().map((c) => c.name);
        const prefixMatches = allNames.filter((n) => n.toLowerCase().startsWith(q.toLowerCase()));
        if (prefixMatches.length > 0) {
          const lcp = longestCommonPrefix(prefixMatches);
          if (lcp.length > q.length) {
            this.overlay = { ...o, query: lcp, selected: 0, scroll: 0 };
            this.emit();
            return;
          }
          if (prefixMatches.length === 1) {
            this.overlay = { ...o, query: prefixMatches[0], selected: 0, scroll: 0 };
            this.emit();
            return;
          }
        }
        const sel = items[Math.min(o.selected, items.length - 1)];
        if (sel) {
          this.overlay = { ...o, query: sel.name, selected: 0, scroll: 0 };
          this.emit();
        }
        return;
      }
      if (t === 'ESC' || t === 'C-g') {
        this.overlay = null;
        this.emit();
        return;
      }
      if (t === 'RET' || t === 'C-m') {
        const cmd = items[o.selected];
        if (cmd) this.runCommand(cmd);
        return;
      }
      if (t === 'UP' || t === 'C-p') {
        this.overlay = { ...o, selected: clamp(o.selected - 1, 0, Math.max(0, items.length - 1)) };
        this.emit();
        return;
      }
      if (t === 'DOWN' || t === 'C-n') {
        this.overlay = { ...o, selected: clamp(o.selected + 1, 0, Math.max(0, items.length - 1)) };
        this.emit();
        return;
      }
      if (t === 'BS' || t === 'C-h') {
        if (o.query) {
          const a = chars(o.query);
          a.pop();
          this.overlay = { ...o, query: a.join(''), selected: 0, scroll: 0 };
          this.emit();
        }
        return;
      }
      if (norm.printable) {
        this.overlay = { ...o, query: o.query + norm.printable, selected: 0, scroll: 0 };
        this.emit();
      }
      return;
    }
    if (o.kind === 'filePicker') {
      const items = this.filteredFiles();
      if (t === 'TAB' || t === 'S-TAB') {
        const sel = items[Math.min(o.selected, items.length - 1)];
        if (sel) {
          this.overlay = { ...o, query: sel.name, selected: 0, scroll: 0 };
          this.emit();
        }
        return;
      }
      if (t === 'ESC' || t === 'C-g') {
        this.overlay = null;
        this.emit();
        return;
      }
      if (t === 'RET' || t === 'C-m') {
        const f = items[o.selected];
        if (f) {
          this.overlay = null;
          this.openPathWithConfirm(f.path);
        }
        return;
      }
      if (t === 'UP' || t === 'C-p') {
        this.overlay = { ...o, selected: clamp(o.selected - 1, 0, Math.max(0, items.length - 1)) };
        this.emit();
        return;
      }
      if (t === 'DOWN' || t === 'C-n') {
        this.overlay = { ...o, selected: clamp(o.selected + 1, 0, Math.max(0, items.length - 1)) };
        this.emit();
        return;
      }
      if (t === 'BS' || t === 'C-h') {
        if (o.query) {
          const a = chars(o.query);
          a.pop();
          this.overlay = { ...o, query: a.join(''), selected: 0, scroll: 0 };
          this.emit();
        }
        return;
      }
      if (norm.printable) {
        this.overlay = { ...o, query: o.query + norm.printable, selected: 0, scroll: 0 };
        this.emit();
      }
      return;
    }
    if (o.kind === 'confirm') {
      if (t === 'ESC' || t === 'C-g') {
        const cancel = o.options.find((x) => x.key === 'c') ?? o.options[o.options.length - 1];
        cancel.action();
        return;
      }
      if (t === 'RET' || t === 'C-m') {
        const opt = o.options[o.selected] ?? o.options[0];
        opt?.action();
        return;
      }
      if (t === 'LEFT' || t === 'S-TAB') {
        this.overlay = { ...o, selected: (o.selected - 1 + o.options.length) % o.options.length };
        this.emit();
        return;
      }
      if (t === 'RIGHT' || t === 'TAB') {
        this.overlay = { ...o, selected: (o.selected + 1) % o.options.length };
        this.emit();
        return;
      }
      if (norm.printable) {
        const ch = norm.printable.toLowerCase();
        const idx = o.options.findIndex((x) => x.key === ch);
        if (idx >= 0) {
          this.overlay = { ...o, selected: idx };
          o.options[idx].action();
          return;
        }
      }
      return;
    }
    if (o.kind === 'help' || o.kind === 'output') {
      if (t === 'ESC' || t === 'C-g' || t === 'q' || t === 'RET') {
        this.overlay = null;
        this.emit();
        return;
      }
      if (t === 'UP' || t === 'k') {
        this.overlay = { ...o, scroll: clamp(o.scroll - 1, 0, this.overlayScrollMax(o)) };
        this.emit();
      } else if (t === 'DOWN' || t === 'j') {
        this.overlay = { ...o, scroll: clamp(o.scroll + 1, 0, this.overlayScrollMax(o)) };
        this.emit();
      } else if (t === 'PGUP' || t === 'C-v') {
        const page = Math.max(1, this.bodyHeight() - 4);
        this.overlay = { ...o, scroll: clamp(o.scroll - page, 0, this.overlayScrollMax(o)) };
        this.emit();
      } else if (t === 'PGDN' || t === 'M-v') {
        const page = Math.max(1, this.bodyHeight() - 4);
        this.overlay = { ...o, scroll: clamp(o.scroll + page, 0, this.overlayScrollMax(o)) };
        this.emit();
      }
    }
  }

  private dispatchChord(seq: string): 'handled' | 'prefix' | 'unknown' {
    const chords: Record<string, () => void> = {
      'C-x C-s': () => this.save(),
      'C-x C-w': () => this.writeFilePrompt(),
      'C-x C-f': () => this.findFilePrompt(),
      'C-x C-c': () => this.requestQuit(),
      'C-x C-n': () => this.newFilePrompt(),
      'C-x C-d': () => this.openFilePicker(),
      'C-x k': () => this.killBuffer(),
      'C-x o': () => this.otherBuffer(),
      'C-x LEFT': () => this.cycleBuffer(-1),
      'C-x RIGHT': () => this.cycleBuffer(1),
      'C-x h': () => this.selectAll(),
      'C-c C-t': () => this.cycleTodoAtCursor(),
      'C-c C-q': () => this.setTagsPrompt(),
      'C-c C-s': () => this.schedulePrompt(),
      'C-c C-d': () => this.deadlinePrompt(),
      'C-c C-a': () => this.openAgenda(),
      'C-c C-c': () => this.runContextAction(),
      'C-c C-,': () => this.setPriorityPrompt(),
      'C-c p': () => this.setPriorityPrompt(),
      'C-c C-x C-i': () => this.clockIn(),
      // Terminals send Ctrl+I as TAB (0x09); accept both spellings.
      'C-c C-x TAB': () => this.clockIn(),
      'C-c C-x C-o': () => this.clockOut(),
      'C-c C-x C-r': () => this.clockReport(),
    };
    const prefixes = new Set(['C-x', 'C-c', 'C-c C-x']);
    if (prefixes.has(seq)) return 'prefix';
    if (chords[seq]) {
      chords[seq]();
      this.emit();
      return 'handled';
    }
    return 'unknown';
  }

  private selectAll(): void {
    const doc = this.doc;
    if (!doc) return;
    const last = doc.lines.length - 1;
    doc.selection = { anchor: { line: 0, col: 0 } };
    doc.markActive = true;
    doc.cursor = { line: last, col: chars(doc.lines[last]).length };
    this.ensureCursorVisible(doc);
    this.setMessage('Region marked', 'info');
    this.emit();
  }

  private handleEditorKey(norm: NormalizedKey): void {
    const doc = this.doc;
    if (!doc) return;
    const t = norm.token;

    // Pending prefix chord
    if (this.pendingKeys.length > 0) {
      if (t === 'ESC' || t === 'C-g') {
        this.pendingKeys = [];
        this.setMessage('Quit', 'info');
        this.emit();
        return;
      }
      const seq = [...this.pendingKeys, t].join(' ');
      const res = this.dispatchChord(seq);
      if (this.message && /^(?:C-[xc])(?: C-x)?-$/.test(this.message.text)) {
        this.message = null;
      }
      if (res === 'prefix') {
        this.pendingKeys.push(t);
        this.emit();
      } else {
        this.pendingKeys = [];
        if (res === 'unknown') {
          this.setMessage(`${seq} is not bound`, 'error');
        }
        this.emit();
      }
      return;
    }

    // CUA / prefixes
    if (t === 'C-x') {
      if (this.hasSelection(doc)) {
        this.cutSelection();
      } else {
        this.pendingKeys = ['C-x'];
        this.setMessage('C-x-', 'info');
        this.emit();
      }
      return;
    }
    if (t === 'C-c') {
      if (this.hasSelection(doc)) {
        this.copySelection();
      } else {
        this.pendingKeys = ['C-c'];
        this.setMessage('C-c-', 'info');
        this.emit();
      }
      return;
    }
    if (t === 'C-z' || t === 'C-/') {
      this.undo();
      return;
    }
    if (t === 'C-y') {
      this.redo();
      return;
    }
    if (t === 'C-v') {
      this.pasteText();
      return;
    }
    if (t === 'C-w' || t === 'M-w') {
      if (!this.hasSelection(doc)) {
        this.setMessage('No selection', 'info');
        this.emit();
        return;
      }
      if (t === 'M-w') this.copySelection();
      else this.cutSelection();
      return;
    }
    if (t === 'M-x') {
      this.openPalette();
      return;
    }
    if (t === 'C-h' || t === 'F1') {
      this.openHelp();
      return;
    }
    if (t === 'C-s') {
      this.startSearch();
      return;
    }
    if (t === 'C-g') {
      if (doc.selection) {
        doc.selection = null;
        this.setMessage('Selection cleared', 'info');
      } else {
        this.setMessage('Quit', 'info');
      }
      this.pendingKeys = [];
      this.emit();
      return;
    }
    if (t === 'C-SPC' || t === 'C-@') {
      if (doc.selection) {
        doc.selection = null;
        doc.markActive = false;
      } else {
        doc.selection = { anchor: { ...doc.cursor } };
        doc.markActive = true;
      }
      this.setMessage(doc.selection ? 'Mark set' : 'Mark cleared', 'info');
      this.emit();
      return;
    }
    if (t === 'C-l') {
      this.recenter();
      return;
    }
    if (t === 'TAB') {
      this.handleTab(false);
      return;
    }
    if (t === 'S-TAB') {
      this.handleTab(true);
      return;
    }
    if (t === 'RET' || t === 'C-m') {
      this.insertNewline();
      return;
    }
    if (t === 'M-RET') {
      this.metaRet();
      return;
    }
    if (t === 'BS') {
      this.backspace();
      return;
    }
    if (t === 'DEL' || t === 'C-d') {
      this.deleteForward();
      return;
    }
    if (t === 'C-k') {
      this.killLine();
      return;
    }
    if (t === 'C-a' || t === 'HOME') {
      this.moveLineEdge('start', false);
      return;
    }
    if (t === 'C-e' || t === 'END') {
      this.moveLineEdge('end', false);
      return;
    }
    if (t === 'C-f' || t === 'RIGHT') {
      this.moveHorizontal(1, false);
      return;
    }
    if (t === 'C-b' || t === 'LEFT') {
      this.moveHorizontal(-1, false);
      return;
    }
    if (t === 'C-n' || t === 'DOWN') {
      this.moveVertical(1, false);
      return;
    }
    if (t === 'C-p' || t === 'UP') {
      this.moveVertical(-1, false);
      return;
    }
    if (t === 'M-f') {
      this.moveWord(1, false);
      return;
    }
    if (t === 'M-b') {
      this.moveWord(-1, false);
      return;
    }
    if (t === 'C-v') {
      this.pageMove(1, false);
      return;
    }
    if (t === 'M-v') {
      this.pageMove(-1, false);
      return;
    }
    if (t === 'M-<') {
      this.moveBufferEdge('start', false);
      return;
    }
    if (t === 'M->') {
      this.moveBufferEdge('end', false);
      return;
    }
    // Shift+arrow selection (CUA)
    if (t === 'S-RIGHT') {
      this.moveHorizontal(1, true);
      return;
    }
    if (t === 'S-LEFT') {
      this.moveHorizontal(-1, true);
      return;
    }
    if (t === 'S-DOWN') {
      this.moveVertical(1, true);
      return;
    }
    if (t === 'S-UP') {
      this.moveVertical(-1, true);
      return;
    }
    if (t === 'S-HOME' || t === 'S-C-a') {
      this.moveLineEdge('start', true);
      return;
    }
    if (t === 'S-END' || t === 'S-C-e') {
      this.moveLineEdge('end', true);
      return;
    }
    // M-1 … M-9 jump straight to the nth tab of the tab bar.
    if (/^M-[1-9]$/.test(t)) {
      this.selectBuffer(Number(t[2]) - 1);
      return;
    }
    if (t === 'M-LEFT') {
      this.promoteDemoteHeading(-1);
      return;
    }
    if (t === 'M-RIGHT') {
      this.promoteDemoteHeading(1);
      return;
    }
    if (t === 'M-UP' || t === 'M-DOWN') {
      this.moveSubtree(t === 'M-UP' ? -1 : 1);
      return;
    }
    if (t === 'M-') {
      return;
    }
    if (norm.printable !== null && norm.printable !== undefined && !t.startsWith('C-') && !t.startsWith('M-')) {
      this.insertText(norm.printable, { coalesce: true, kind: 'insert' });
      return;
    }
    if (norm.printable === ' ' || t === 'SPC') {
      this.insertText(' ', { coalesce: true, kind: 'insert' });
      return;
    }
  }

  private metaRet(): void {
    const doc = this.doc;
    if (!doc) return;
    if (this.inTable(doc)) {
      this.tableInsertRow('below');
      return;
    }
    if (parseCheckbox(doc.lines[doc.cursor.line])) {
      // Insert a new checkbox item below
      const line = doc.lines[doc.cursor.line];
      const m = /^(\s*)([-+*]|\d+[.)])(\s+)\[[ X-]\]\s*/.exec(line);
      const prefix = m ? `${m[1]}${m[2]}${m[3]}[ ] ` : '- [ ] ';
      this.insertText('\n' + prefix, { coalesce: false, kind: 'item' });
      return;
    }
    const info = parseHeading(doc.lines[doc.cursor.line], this.todoCfg.keywords);
    if (info) {
      const h = findHeadingAtOrBefore(doc.lines, doc.cursor.line, this.todoCfg.keywords)!;
      const end = subtreeEnd(doc.lines, h.line, this.todoCfg.keywords);
      const next = [...doc.lines];
      next.splice(end, 0, '*'.repeat(info.level) + ' ');
      this.beginEdit(doc, 'item', false);
      this.applyLinesDiff(doc, next, { line: end, col: info.level + 1 });
      doc.modified = true;
      this.ensureCursorVisible(doc);
      this.emit();
      return;
    }
    this.insertNewline();
  }

  private moveSubtree(dir: -1 | 1): void {
    const doc = this.doc;
    if (!doc) return;
    const h = this.headingContext(doc);
    if (!h) {
      this.setMessage('Not on a heading', 'info');
      this.emit();
      return;
    }
    const end = subtreeEnd(doc.lines, h.line, this.todoCfg.keywords);
    const block = doc.lines.slice(h.line, end);
    const next = [...doc.lines];
    if (dir === -1) {
      // find previous sibling heading of same level before h.line
      let prev = -1;
      for (let i = h.line - 1; i >= 0; i--) {
        const p = parseHeading(next[i], this.todoCfg.keywords);
        if (!p) continue;
        if (p.level < h.info.level) break;
        if (p.level === h.info.level) {
          prev = i;
          break;
        }
      }
      if (prev < 0) {
        this.setMessage('No previous sibling heading', 'info');
        this.emit();
        return;
      }
      const prevEnd = subtreeEnd(next, prev, this.todoCfg.keywords);
      const before = next.slice(0, prev);
      const prevBlock = next.slice(prev, prevEnd);
      const between = next.slice(prevEnd, h.line);
      const after = next.slice(end);
      const inserted = [...before, ...block, ...between, ...prevBlock, ...after];
      this.beginEdit(doc, 'move', false);
      this.applyLinesDiff(doc, inserted, { line: prev, col: 0 });
      doc.modified = true;
      this.setMessage('Subtree moved up', 'success');
      this.ensureCursorVisible(doc);
      this.emit();
    } else {
      // find next sibling
      let nextSib = -1;
      for (let i = end; i < next.length; i++) {
        const p = parseHeading(next[i], this.todoCfg.keywords);
        if (!p) continue;
        if (p.level < h.info.level) break;
        if (p.level === h.info.level) {
          nextSib = i;
          break;
        }
      }
      if (nextSib < 0) {
        this.setMessage('No next sibling heading', 'info');
        this.emit();
        return;
      }
      const nextEnd = subtreeEnd(next, nextSib, this.todoCfg.keywords);
      const before = next.slice(0, h.line);
      const nextBlock = next.slice(nextSib, nextEnd);
      const between = next.slice(end, nextSib);
      const after = next.slice(nextEnd);
      const inserted = [...before, ...nextBlock, ...between, ...block, ...after];
      this.beginEdit(doc, 'move', false);
      this.applyLinesDiff(doc, inserted, { line: nextSib, col: 0 });
      doc.modified = true;
      this.setMessage('Subtree moved down', 'success');
      this.ensureCursorVisible(doc);
      this.emit();
    }
  }
}
