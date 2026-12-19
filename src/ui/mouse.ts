import type { JojoStore } from '../store.ts';
import type { JojoMouseEvent } from '../input/mouse.ts';
import { buildView } from './view.ts';

export function dispatchMouse(store: JojoStore, ev: JojoMouseEvent, cols: number, rows: number): void {
  if (ev.type === 'move') {
    store.setHover(ev.x, ev.y);
    if (store.mode === 'welcome' && !store.overlay) {
      const view = buildView(store, cols, rows, 0);
      for (const r of view.regions) {
        if (
          r.welcomeIndex !== undefined &&
          ev.x >= r.x &&
          ev.x < r.x + r.w &&
          ev.y >= r.y &&
          ev.y < r.y + r.h
        ) {
          store.setWelcomeSelected(r.welcomeIndex);
          break;
        }
      }
    }
    return;
  }
  if (ev.type === 'wheel') {
    if (store.overlay && store.overlay.kind === 'minibuffer') return;
    store.scrollBy(ev.delta ?? 0);
    return;
  }
  if (ev.type !== 'click') return;
  const view = buildView(store, cols, rows, 0);
  for (let i = view.regions.length - 1; i >= 0; i--) {
    const r = view.regions[i];
    if (ev.x >= r.x && ev.x < r.x + r.w && ev.y >= r.y && ev.y < r.y + r.h) {
      r.onClick(ev.x, ev.y, ev.button);
      return;
    }
  }
}
