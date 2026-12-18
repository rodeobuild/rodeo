// Shared pieces of the stamping retouch modes (Clone Stamp, Pattern Stamp, History Brush, Healing
// Brush, Spot Healing): the source point Alt-click sets and the offset it gives a stroke, the stamp
// dab that copies a source's colour under a round tip at the brush's Opacity and Flow, and
// shifting a picture by an offset. Pure: see mode.ts.

import { blendPixel, type BlendMode } from "@rodeo.build/raster/blend";
import { newRaster, type Raster } from "@rodeo.build/raster/types";
import { buildUp, coverOf, numOpt } from "./basicCommon.ts";
import { forDab } from "./dab.ts";
import type { StrokeCtx } from "./mode.ts";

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

/** A source picture for a stamp: its pixels, the offset to read them at, and whether they repeat (a pattern). */
export interface Source {
  readonly raster: Raster;
  readonly dx: number;
  readonly dy: number;
  readonly wrap: boolean;
  /** when set, each dab reads a pixel up to this far from the offset point (Impressionist) */
  readonly jitter?: number;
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

/** A small hash of two integers, 0–1, the same for the same pair (for Noise and Impressionist). */
export function hash01(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * One stamp dab centred on (x, y): each pixel under the tip takes the colour the source has at its
 * offset point, laid over the stroke's start picture at the Opacity capped by the stroke's coverage
 * (buildUp), so repeated dabs over one spot never pass Opacity. Only the pixel selection and the tip's
 * edge limit it. Marks the dab dirty.
 */
export function stampDab(ctx: StrokeCtx, x: number, y: number, src: Source, o: StampOpts): void {
  const cov = coverOf(ctx);
  const d = ctx.raster.data;
  const b = ctx.before.data;
  const a = o.opacity / 100;
  const flow = o.flow / 100;
  const sr = src.raster;
  forDab(ctx, x, y, o.size, o.hardness, (i, w, px, py) => {
    let sx = Math.round(px + src.dx);
    let sy = Math.round(py + src.dy);
    if (src.jitter) {
      sx += Math.round((hash01(px, py) * 2 - 1) * src.jitter);
      sy += Math.round((hash01(py, px) * 2 - 1) * src.jitter);
    }
    if (src.wrap) {
      sx = ((sx % sr.width) + sr.width) % sr.width;
      sy = ((sy % sr.height) + sr.height) % sr.height;
    } else if (sx < 0 || sy < 0 || sx >= sr.width || sy >= sr.height) {
      return;
    }
    const s = (sy * sr.width + sx) * 4;
    const p = i >> 2;
    const c = buildUp(cov, p, a, flow * w);
    d[i] = b[i];
    d[i + 1] = b[i + 1];
    d[i + 2] = b[i + 2];
    d[i + 3] = b[i + 3];
    blendPixel(d, i, sr.data[s], sr.data[s + 1], sr.data[s + 2], c, o.mode);
  });
}
