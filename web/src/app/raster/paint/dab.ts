// A brush tip's dab: which pixels a round tip of a size and hardness covers, and how much, cut to
// the pixel selection; and marking the pixels a stroke changed. Shared by every painting mode.

import type { PixelRect } from "@rodeo.build/raster/types";
import type { StrokeCtx } from "./mode.ts";

/**
 * How much a round tip covers a point `d` pixels from its middle, 0–1: fully inside the hard core
 * (hardness % of its radius), falling off smoothly to nothing at its radius.
 */
export function tipWeight(d: number, radius: number, hardness: number): number {
  if (radius <= 0.5) return d <= 0.5 ? 1 : 0;
  if (d >= radius) return 0;
  const core = radius * Math.min(1, Math.max(0, hardness / 100));
  if (d <= core) return 1;
  const t = (d - core) / (radius - core);
  // smoothstep: a soft brush's edge
  return 1 - t * t * (3 - 2 * t);
}

/** Widens ctx.dirty to hold `r`. */
export function markDirty(ctx: StrokeCtx, r: PixelRect): void {
  const d = ctx.dirty;
  if (!d) {
    ctx.dirty = { ...r };
    return;
  }
  const x0 = Math.min(d.x, r.x);
  const y0 = Math.min(d.y, r.y);
  ctx.dirty = { x: x0, y: y0, w: Math.max(d.x + d.w, r.x + r.w) - x0, h: Math.max(d.y + d.h, r.y + r.h) - y0 };
}

/**
 * Calls `fn` for each pixel a tip `size` pixels across with `hardness` (0–100) centred on (cx, cy)
 * covers, inside the raster and the selection: its byte index into ctx.raster.data, its weight
 * (tip coverage × selection, 0–1) and its x and y. Marks the dab's box dirty.
 */
export function forDab(ctx: StrokeCtx, cx: number, cy: number, size: number, hardness: number, fn: (i: number, w: number, x: number, y: number) => void): void {
  const { raster, mask } = ctx;
  const radius = Math.max(0.5, size / 2);
  const x0 = Math.max(0, Math.floor(cx - radius));
  const y0 = Math.max(0, Math.floor(cy - radius));
  const x1 = Math.min(raster.width - 1, Math.ceil(cx + radius));
  const y1 = Math.min(raster.height - 1, Math.ceil(cy + radius));
  if (x1 < x0 || y1 < y0) return;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      let w = tipWeight(Math.hypot(x + 0.5 - cx, y + 0.5 - cy), radius, hardness);
      if (w <= 0) continue;
      const p = y * raster.width + x;
      if (mask) {
        w *= mask.data[p] / 255;
        if (w <= 0) continue;
      }
      fn(p * 4, w, x, y);
    }
  }
  markDirty(ctx, { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
}
