// Shared helpers for the Photoshop palettes (Color, Swatches, History, Channels, Histogram,
// Adjustments): the target picture's pixels, the menu's Adjustments rows, and a redraw that runs
// once per frame when the drawing, the selection or the colours change.

import { onColors } from "../../../app/raster/colors.ts";
import { bitmapMenuRows } from "../../../app/raster/menu.ts";
import { readRaster, targetImage } from "../../../app/raster/pixels.ts";
import type { Raster } from "../../../app/raster/types.ts";
import type { Row } from "../../../app/menu.ts";
import type { ObjectInfo } from "../../../core/index.ts";
import { store, type Topic } from "../../../app/state.ts";

/** The last picture read, so a palette that asks again for the same one does not decode it twice. */
let last: { id: string; shape: object; raster: Raster } | null = null;

/** The target picture (the one selected image) and its pixels; null when no picture is selected. */
export async function targetRaster(): Promise<{ readonly obj: ObjectInfo; readonly raster: Raster } | null> {
  const obj = targetImage();
  if (!obj?.shape) return null;
  if (last && last.id === obj.id && last.shape === obj.shape) return { obj, raster: last.raster };
  const raster = await readRaster(obj);
  last = { id: obj.id, shape: obj.shape, raster };
  return { obj, raster };
}

/**
 * Calls `draw` now and again, once per frame, whenever one of `topics` changes or a colour does.
 * Palettes live as long as the page, so the subscriptions are never taken down.
 */
export function live(topics: readonly Topic[], draw: () => void): void {
  let queued = false;
  const run = (): void => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      draw();
    });
  };
  store.on(topics, run);
  onColors(run);
  draw();
}

/** Modify › Bitmap › Adjustments' rows, as the menu lists them (each runs its command). */
export function adjustmentRows(): Row[] {
  const adj = bitmapMenuRows().find((r): r is Exclude<Row, "-"> => r !== "-" && r.label === "Adjustments");
  const items = adj?.items;
  if (!items) return [];
  return [...(typeof items === "function" ? items() : items)];
}

/** Marks a palette's body as the picture tools' part of the page, where some words mean something else ("Levels", i18n.ts). */
export function sensed<T extends HTMLElement>(el: T): T {
  el.setAttribute("data-i18n-sense", "Bitmap");
  return el;
}
