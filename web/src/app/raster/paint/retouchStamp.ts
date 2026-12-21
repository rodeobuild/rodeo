// Shared pieces of the stamping retouch modes (Clone Stamp, Pattern Stamp, History Brush, Healing
// Brush, Spot Healing): the source point Alt-click sets and the offset it gives a stroke, the stamp
// settings the Mode bar gives, and shifting a picture by an offset. The stamp's dab pass is the
// package's (@rodeo.build/raster/paint/retouchStroke: stampDabs). Pure: see mode.ts.

import type { BlendMode } from "@rodeo.build/raster/blend";
import { newRaster, type Raster } from "@rodeo.build/raster/types";
import { numOpt } from "./basicCommon.ts";
import type { StrokeCtx } from "./mode.ts";

export { hash01 } from "@rodeo.build/raster/paint/retouchStroke";

/** A point in a picture's pixels. */
export interface Pt {
  readonly x: number;
  readonly y: number;
}

/** How far a source lies from the point a stroke paints: the source pixel for (x, y) is (x + dx, y + dy). */
export interface Offset {
  readonly dx: number;
  readonly dy: number;
}

/** The stamp's settings: the tip, its Opacity and Flow (0–100), and the blend mode. */
export interface StampOpts {
  readonly size: number;
  readonly hardness: number;
  readonly opacity: number;
  readonly flow: number;
  readonly mode: BlendMode;
}

/** Alt-press: remembers the point as the source (and forgets the aligned offset) and returns true; any other press returns false. */
export function altSource(ctx: StrokeCtx, x: number, y: number): boolean {
  if (!ctx.alt) return false;
  ctx.memory.source = { x, y };
  delete ctx.memory.offset;
  return true;
}

/**
 * The offset a stroke starting at (x, y) reads its source at, or null when no source is set. Aligned
 * keeps the offset of the first stroke after the Alt-press for every later stroke; not aligned
 * starts each stroke from the source again.
 */
export function sourceOffset(ctx: StrokeCtx, x: number, y: number, aligned: boolean): Offset | null {
  const src = ctx.memory.source as Pt | undefined;
  if (!src) return null;
  if (!aligned) return { dx: Math.round(src.x - x), dy: Math.round(src.y - y) };
  if (!ctx.memory.offset) ctx.memory.offset = { dx: Math.round(src.x - x), dy: Math.round(src.y - y) };
  return ctx.memory.offset as Offset;
}

/** The stamp settings of a mode, read from its options. */
export function stampOpts(opts: StrokeCtx["opts"], size = 30, hardness = 0, opacity = 100, flow = 100): StampOpts {
  return {
    size: numOpt(opts, "size", size),
    hardness: numOpt(opts, "hardness", hardness),
    opacity: numOpt(opts, "opacity", opacity),
    flow: numOpt(opts, "flow", flow),
    mode: ((opts.mode as string | undefined) ?? "normal") as BlendMode,
  };
}

/** The picture `r` moved by (ox, oy): each pixel takes the colour of the one (ox, oy) away, at the picture's edge too. */
export function shiftedRaster(r: Raster, ox0: number, oy0: number): Raster {
  const ox = Math.round(ox0);
  const oy = Math.round(oy0);
  const out = newRaster(r.width, r.height);
  for (let y = 0; y < r.height; y++) {
    const sy = Math.min(r.height - 1, Math.max(0, y + oy));
    for (let x = 0; x < r.width; x++) {
      const sx = Math.min(r.width - 1, Math.max(0, x + ox));
      const s = (sy * r.width + sx) * 4;
      const i = (y * r.width + x) * 4;
      out.data[i] = r.data[s];
      out.data[i + 1] = r.data[s + 1];
      out.data[i + 2] = r.data[s + 2];
      out.data[i + 3] = r.data[s + 3];
    }
  }
  return out;
}
