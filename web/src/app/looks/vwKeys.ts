// Vectorworks' keys that need code rather than a menu row, for the Vectorworks layout (vectorworks.ts):
// X X and C C (the tool's key pressed twice), zooming by a factor of two (Ctrl+1, Ctrl+2), the arrow
// keys (pan the drawing, nudge the selection, switch the active layer and class).

import { appContext } from "../ext.ts";
import { gridStep } from "../snap.ts";
import { moveObjects, setActiveClass, setActiveLayer, zoomBy } from "../commands.ts";
import { setSelection, store } from "../state.ts";
import type { Command } from "./types.ts";

/** Zooms by `factor` about the middle of the window, as a click of the zoom tool does. */
function zoom(factor: number): void {
  const ctx = appContext();
  if (ctx) zoomBy(ctx.view, factor);
}

/** X X: deselects everything (Vectorworks' "Deselect all selected objects"). */
export const DESELECT: Command = { run: () => setSelection([]) };

/** C C, Ctrl+1: zooms in by a factor of two (Rodeo's own zoom steps by 1.5). */
export const ZOOM_IN_TWICE: Command = { run: () => zoom(2) };

/** Ctrl+2: zooms out by a factor of two. */
export const ZOOM_OUT_TWICE: Command = { run: () => zoom(0.5) };

/** The plan's direction the arrow key names, as screen steps: left -1, right +1 across; up +1, down -1 along. */
function arrowStep(key: string): { readonly x: number; readonly y: number } {
  return {
    x: key === "ArrowLeft" ? -1 : key === "ArrowRight" ? 1 : 0,
    y: key === "ArrowUp" ? 1 : key === "ArrowDown" ? -1 : 0,
  };
}

/**
 * Arrow alone: pans the drawing a step, the way a window scrolls (the drawing moves the other way).
 * The step's size is a guess (50 px), not Vectorworks' own.
 */
export function pan(key: string): Command {
  return {
    run: () => {
      const ctx = appContext();
      if (!ctx) return;
      const s = arrowStep(key);
      ctx.view.pan(-s.x * 50, s.y * 50);
      store.emit("view");
      ctx.requestDraw();
    },
  };
}

/**
 * Shift+arrow nudges the selection by `times` grid steps (Shift: 1, Ctrl+Shift: 10); the step follows
 * Rodeo's grid at this zoom, as the nudge does in Rodeo's own layout.
 */
export function nudge(key: string, times: number): Command {
  return {
    run: () => {
      const ctx = appContext();
      const ids = [...store.selection];
      if (!ctx || ids.length === 0) return;
      const s = arrowStep(key);
      const step = gridStep(ctx.view.scale) * times;
      // along the screen, in a rotated plan too (as Rodeo's nudge works it out)
      const o = ctx.view.fromPlan({ x: 0, y: 0 });
      const to = ctx.view.fromPlan({ x: s.x * step, y: s.y * step });
      moveObjects(ids, to.x - o.x, to.y - o.y);
    },
  };
}

/** Ctrl+Arrow up or down: the next or previous design layer in the layer list (sheet layers are not taken). */
export function layerStep(dir: 1 | -1): Command {
  return {
    run: () => {
      const doc = store.session?.doc;
      if (!doc) return;
      const design = doc.layers().filter((l) => l.kind === "design");
      const at = design.findIndex((l) => l.id === store.activeLayerId);
      const next = design[at + dir];
      if (next) setActiveLayer(next.id);
    },
  };
}

/** Ctrl+Arrow left or right: the next or previous class in the class list. */
export function classStep(dir: 1 | -1): Command {
  return {
    run: () => {
      const doc = store.session?.doc;
      if (!doc) return;
      const classes = doc.classes();
      const at = classes.findIndex((c) => c.index === store.activeClassIndex);
      const next = classes[at + dir];
      if (next) setActiveClass(next.index);
    },
  };
}
