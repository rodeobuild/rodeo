// Pictures being changed now: while a brush paints, or a dialog previews an adjustment, the image
// object draws from a canvas here instead of its saved picture (renderer.ts drawImage asks
// liveSource). Once the change is saved (pixels.ts commitRaster) the canvas is kept until the
// object's new picture has been decoded, so the drawing never shows the old one or a blank.

import type { PixelRect, Raster } from "@rodeo.build/raster/types";

interface Live {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  /** saved: drawn only until the scene has the object's new picture */
  handoff: boolean;
}

const lives = new Map<string, Live>();
const listeners = new Set<() => void>();
let version = 0;

function changed(): void {
  version++;
  for (const fn of listeners) fn();
}

/** Calls `fn` whenever a live picture changes (the renderer draws again). */
export function onLiveChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** Counts changes, for the renderer's kept picture (keptKey). */
export function liveVersion(): number {
  return version;
}

/**
 * Shows `raster` as object `id`'s picture from now on, or just its `dirty` part of it (pixels
 * already shown elsewhere stay). The first call for an object, or one with a new size, copies all of it.
 */
export function showLive(id: string, raster: Raster, dirty?: PixelRect): void {
  let live = lives.get(id);
  if (!live || live.canvas.width !== raster.width || live.canvas.height !== raster.height) {
    const canvas = document.createElement("canvas");
    canvas.width = raster.width;
    canvas.height = raster.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    live = { canvas, ctx, handoff: false };
    lives.set(id, live);
    dirty = undefined;
  }
  live.handoff = false;
  const r = dirty
    ? clip(dirty, raster.width, raster.height)
    : { x: 0, y: 0, w: raster.width, h: raster.height };
  if (r.w > 0 && r.h > 0) {
    const img = new ImageData(r.w, r.h);
    for (let y = 0; y < r.h; y++) {
      const from = ((r.y + y) * raster.width + r.x) * 4;
      img.data.set(raster.data.subarray(from, from + r.w * 4), y * r.w * 4);
    }
    live.ctx.putImageData(img, r.x, r.y);
  }
  changed();
}

/** Stops drawing object `id` from its live canvas: at once (`now`), or once its new picture is decoded. */
export function endLive(id: string, now = false): void {
  const live = lives.get(id);
  if (!live) return;
  if (now) lives.delete(id);
  else live.handoff = true;
  changed();
}

/** Every live picture goes (a drawing closed or swapped). */
export function clearLive(): void {
  if (!lives.size) return;
  lives.clear();
  changed();
}

/**
 * What the renderer draws for image object `id`: its live canvas, or null for its own picture.
 * `ready` says the scene has decoded the object's current picture; a saved live canvas then goes.
 */
export function liveSource(id: string, ready: boolean): CanvasImageSource | null {
  const live = lives.get(id);
  if (!live) return null;
  if (live.handoff && ready) {
    lives.delete(id);
    return null;
  }
  return live.canvas;
}

/** True while object `id` draws from a live canvas. */
export function isLive(id: string): boolean {
  return lives.has(id);
}

function clip(r: PixelRect, w: number, h: number): PixelRect {
  const x = Math.max(0, Math.floor(r.x));
  const y = Math.max(0, Math.floor(r.y));
  return { x, y, w: Math.max(0, Math.min(w, Math.ceil(r.x + r.w)) - x), h: Math.max(0, Math.min(h, Math.ceil(r.y + r.h)) - y) };
}
