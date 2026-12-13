// Drag to reorder the rows of a list with the pointer, instead of HTML5 drag and drop. In the
// Windows desktop app (WebView2, with Tauri's native file drop on) HTML5 drag inside the page does
// not work at all: every draggable shows the forbidden cursor and no dragover or drop fires. Pointer
// events work the same in every browser and in the desktop shell, so a list reorders with them.
//
// A press starts nothing until the pointer has moved a few pixels, so clicks and double-clicks
// reach the row as before. Presses on controls inside the row (buttons, fields, links) are left
// alone. Escape, pointercancel or losing focus cancels a drag; the click that ends a real drag is
// swallowed so the row does not also get activated. Touch drags only start on the handle, which
// gets touch-action: none, so the rest of the list still scrolls. Near the top or bottom of a
// scrolling list the list scrolls on its own.

import { capturePointer, releasePointer } from "./pointerCapture.ts";

export interface ReorderDragOptions {
  /** The element whose children are the rows. */
  list: HTMLElement;
  /** Which children of `list` are rows; all of them by default. */
  rowSelector?: string;
  /** Where a touch can start a drag; defaults to the row. Gets touch-action: none. */
  handle?: HTMLElement;
  /** Whether a drop may go on this row (the dragged row never counts). */
  canDropOn?: (target: HTMLElement) => boolean;
  /** Called on release with the row dropped on and whether the dragged row goes before it. */
  onDrop: (target: HTMLElement, before: boolean) => void;
  /** Pixels the pointer must move before a press becomes a drag. */
  threshold?: number;
}

/** Controls a press on a row leaves to themselves. */
const CONTROLS = 'button, input, select, textarea, a[href], label, [contenteditable=""], [contenteditable="true"]';
const EDGE_ZONE = 24;
const EDGE_SPEED = 14;

/** Set by a drop: the click that the release makes is swallowed, and any later press clears it. */
let swallowClick = false;
let cancelCurrent: (() => void) | null = null;
let clickGuardInstalled = false;

/**
 * Where a drop lands among rows with these rectangles when the pointer is at `y`: before the row
 * whose upper half holds it, else after the last row. Null when there are no rows.
 */
export function dropSlot(rows: readonly { readonly top: number; readonly bottom: number }[], y: number): { index: number; before: boolean } | null {
  if (rows.length === 0) return null;
  for (let i = 0; i < rows.length; i++) {
    const mid = (rows[i].top + rows[i].bottom) / 2;
    if (y < mid) return { index: i, before: true };
    if (y <= rows[i].bottom) return { index: i, before: false };
  }
  return { index: rows.length - 1, before: false };
}

/**
 * How far to scroll (negative up, positive down) while the pointer is at `y` in a list spanning
 * `top` to `bottom`: nothing away from its edges, faster the nearer the pointer is to the edge.
 */
export function edgeScroll(y: number, top: number, bottom: number, zone = EDGE_ZONE, speed = EDGE_SPEED): number {
  if (y < top + zone) return -Math.max(1, Math.round(speed * Math.min(1, (top + zone - y) / zone)));
  if (y > bottom - zone) return Math.max(1, Math.round(speed * Math.min(1, (y - (bottom - zone)) / zone)));
  return 0;
}

/** Makes `row` draggable within `opts.list` by the pointer. */
export function reorderDrag(row: HTMLElement, opts: ReorderDragOptions): void {
  installClickGuard();
  const handle = opts.handle ?? row;
  handle.style.touchAction = "none";
  const threshold = opts.threshold ?? 4;

  row.addEventListener("pointerdown", (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    const target = e.target instanceof Element ? e.target : null;
    const control = target?.closest(CONTROLS);
    if (control && row.contains(control)) return;
    if (e.pointerType === "touch" && target && !handle.contains(target)) return;
    cancelCurrent?.();
    startGesture(row, opts, threshold, e);
  });
}

function startGesture(row: HTMLElement, opts: ReorderDragOptions, threshold: number, down: PointerEvent): void {
  const id = down.pointerId;
  const ac = new AbortController();
  const listen = <K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void, capture = false): void => {
    window.addEventListener(type, fn as EventListener, { signal: ac.signal, passive: false, capture });
  };
  let dragging = false;
  let pointerY = down.clientY;
  let candidate: { target: HTMLElement; before: boolean } | null = null;
  let savedSelect = "";
  let frame = 0;
  const scroller = scrollerOf(opts.list);

  const rowsNow = (): HTMLElement[] =>
    Array.from(opts.list.children).filter((el): el is HTMLElement => el instanceof HTMLElement && (!opts.rowSelector || el.matches(opts.rowSelector)));

  const clearMarks = (): void => {
    opts.list.querySelectorAll(".drop-before, .drop-after").forEach((n) => n.classList.remove("drop-before", "drop-after"));
  };

  const update = (): void => {
    const rows = rowsNow();
    const slot = dropSlot(
      rows.map((r) => r.getBoundingClientRect()),
      pointerY,
    );
    clearMarks();
    candidate = null;
    if (!slot) return;
    const target = rows[slot.index];
    if (target === row || (opts.canDropOn && !opts.canDropOn(target))) return;
    candidate = { target, before: slot.before };
    target.classList.toggle("drop-before", slot.before);
    target.classList.toggle("drop-after", !slot.before);
  };

  const tick = (): void => {
    frame = 0;
    if (!dragging) return;
    if (scroller) {
      const r = scroller.getBoundingClientRect();
      const step = edgeScroll(pointerY, r.top, r.bottom);
      if (step !== 0) scroller.scrollTop += step;
    }
    update();
    frame = requestAnimationFrame(tick);
  };

  const begin = (): void => {
    dragging = true;
    row.classList.add("dragging");
    capturePointer(row, id);
    savedSelect = document.documentElement.style.userSelect;
    document.documentElement.style.userSelect = "none";
    window.getSelection()?.removeAllRanges();
    frame = requestAnimationFrame(tick);
  };

  const end = (): void => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    if (dragging) {
      row.classList.remove("dragging");
      clearMarks();
      document.documentElement.style.userSelect = savedSelect;
      releasePointer(row, id);
    }
    ac.abort();
    if (cancelCurrent === cancel) cancelCurrent = null;
  };

  const cancel = (): void => {
    candidate = null;
    end();
  };

  listen("pointermove", (e) => {
    if (e.pointerId !== id) return;
    if (!dragging) {
      if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < threshold) return;
      begin();
    }
    e.preventDefault();
    pointerY = e.clientY;
    update();
  });
  listen("pointerup", (e) => {
    if (e.pointerId !== id) return;
    const drop = dragging ? candidate : null;
    end();
    if (drop) {
      swallowClick = true;
      opts.onDrop(drop.target, drop.before);
    }
  });
  listen("pointercancel", (e) => {
    if (e.pointerId === id) cancel();
  });
  listen("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    cancel();
  }, true);
  listen("blur", () => cancel());
  cancelCurrent = cancel;
}

/** The nearest ancestor that scrolls its content vertically, if it has any to scroll. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const overflow = getComputedStyle(p).overflowY;
    if ((overflow === "auto" || overflow === "scroll") && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

/**
 * Swallows the click that a drag's release makes, so the row is not activated by it. A press
 * comes before any click of its own, so a press clears the flag and no later click is eaten.
 */
function installClickGuard(): void {
  if (clickGuardInstalled || typeof window === "undefined") return;
  clickGuardInstalled = true;
  window.addEventListener("pointerdown", () => (swallowClick = false), true);
  window.addEventListener(
    "click",
    (e) => {
      if (!swallowClick) return;
      swallowClick = false;
      e.stopPropagation();
      e.preventDefault();
    },
    true,
  );
}
