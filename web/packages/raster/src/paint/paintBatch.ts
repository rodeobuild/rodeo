// Shared pieces of the painting modes' stroke passes: a stroke's dabs go to the module in one call (rust/src/paint_*.rs,
// modules 39 to 42), over the window of the picture its dabs touch, so a call moves the window's bytes and not the picture.
// This file holds the window, the cut and put of its arrays, the dirty box and the TypeScript forDab every mode's ...Ts body
// runs. Pure: no DOM, no editor. A mode's state (its cover, its carried colour) stays in the caller's state record.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "../wasm.ts";
import { heldStartAgain, heldStartKey } from "./heldStart.ts";
import type { Mask, PixelRect, Raster } from "../types.ts";

/** What a stroke changes: the picture (in place), the picture as the stroke began, the selection (null: all), the dirty box, and the mode's state. */
export interface PaintStroke {
  readonly raster: Raster;
  readonly before: Raster;
  readonly mask: Mask | null;
  dirty: PixelRect | null;
  readonly state: Record<string, unknown>;
}

/** A window of the picture: its top-left and size, in picture pixels. */
export interface Win {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** The window bytes a stroke's window-path moves have cut so far (from runBatch), the traffic that decides when it is worth holding. */
const cutOfStroke = new WeakMap<PaintStroke, number>();

/** Counts `bytes` of window-path cut for this stroke (heldStroke.ts holds the stroke once its count reaches the picture's bytes). */
export function noteWindowCut(s: PaintStroke, bytes: number): void {
  cutOfStroke.set(s, (cutOfStroke.get(s) ?? 0) + bytes);
}

/** The window bytes cut so far for this stroke. */
export function windowCutOf(s: PaintStroke): number {
  return cutOfStroke.get(s) ?? 0;
}

/** Forgets a stroke's window-path count (the stroke ended). */
export function forgetWindowCut(s: PaintStroke): void {
  cutOfStroke.delete(s);
}

/** What the module answers for a batch: the window's raster and cover, the mode's state, and the dirty box ([] when none). */
export interface BatchOut {
  readonly raster: Uint8Array;
  readonly cover: Float32Array;
  readonly state: Float64Array;
  readonly dirty: readonly number[];
}

/** markDirty (paint/dab.ts): widens the stroke's dirty box to hold `r`. */
export function markDirtyRect(s: PaintStroke, r: PixelRect): void {
  const d = s.dirty;
  if (!d) {
    s.dirty = { ...r };
    return;
  }
  const x0 = Math.min(d.x, r.x);
  const y0 = Math.min(d.y, r.y);
  s.dirty = { x: x0, y: y0, w: Math.max(d.x + d.w, r.x + r.w) - x0, h: Math.max(d.y + d.h, r.y + r.h) - y0 };
}

/** The stroke's coverage of each pixel (0–1), built up over its dabs and kept in s.state (cover.ts's coverOf). */
export function coverOfS(s: PaintStroke): Float32Array {
  const have = s.state.cover;
  if (have instanceof Float32Array) return have;
  const fresh = new Float32Array(s.raster.width * s.raster.height);
  s.state.cover = fresh;
  return fresh;
}

/** forDab (paint/dab.ts) on whole arrays: calls `fn(i, w, x, y)` for each pixel a round tip covers in the picture and the selection. */
export function forDabTs(s: PaintStroke, cx: number, cy: number, size: number, hardness: number, fn: (i: number, w: number, x: number, y: number) => void): void {
  const { raster, mask } = s;
  const radius = Math.max(0.5, size / 2);
  const x0 = Math.max(0, Math.floor(cx - radius));
  const y0 = Math.max(0, Math.floor(cy - radius));
  const x1 = Math.min(raster.width - 1, Math.ceil(cx + radius));
  const y1 = Math.min(raster.height - 1, Math.ceil(cy + radius));
  if (x1 < x0 || y1 < y0) return;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      let w = tipWeightOf(Math.hypot(x + 0.5 - cx, y + 0.5 - cy), radius, hardness);
      if (w <= 0) continue;
      const p = y * raster.width + x;
      if (mask) {
        w *= mask.data[p] / 255;
        if (w <= 0) continue;
      }
      fn(p * 4, w, x, y);
    }
  }
  markDirtyRect(s, { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
}

/** tipWeight (paint/dab.ts): how much a round tip covers a point d pixels from its middle, 0–1. */
export function tipWeightOf(d: number, radius: number, hardness: number): number {
  if (radius <= 0.5) return d <= 0.5 ? 1 : 0;
  if (d >= radius) return 0;
  const core = radius * Math.min(1, Math.max(0, hardness / 100));
  if (d <= core) return 1;
  const t = (d - core) / (radius - core);
  return 1 - t * t * (3 - 2 * t);
}

/** buildUp (basicCommon.ts): raises pixel p's coverage toward `target` by `step` of the gap; the cover is a Float32Array. */
export function buildUpS(cov: Float32Array, p: number, target: number, step: number): number {
  const c = cov[p] + (target - cov[p]) * step;
  cov[p] = c;
  return c;
}

/** Whether every dab is a finite point, which the module needs (a NaN dab goes to the TypeScript). */
export function dabsFinite(pts: ArrayLike<number>): boolean {
  for (let k = 0; k < pts.length; k++) if (!Number.isFinite(pts[k])) return false;
  return true;
}

/**
 * The window that holds every dab in `pts` (x, y pairs) and `pad` pixels around each, clipped to the picture; null when it
 * holds none of the picture.
 */
export function windowOfDabs(pic: Raster, pts: ArrayLike<number>, pad: number): Win | null {
  if (pts.length < 2) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let k = 0; k < pts.length; k += 2) {
    minX = Math.min(minX, pts[k]);
    maxX = Math.max(maxX, pts[k]);
    minY = Math.min(minY, pts[k + 1]);
    maxY = Math.max(maxY, pts[k + 1]);
  }
  return windowOfBox(pic, minX - pad, minY - pad, maxX + pad, maxY + pad);
}

/** The picture's window of the box (x0, y0)–(x1, y1), in picture pixels and clipped; null when it is outside. */
export function windowOfBox(pic: Raster, x0: number, y0: number, x1: number, y1: number): Win | null {
  const wx0 = Math.max(0, Math.floor(x0));
  const wy0 = Math.max(0, Math.floor(y0));
  const wx1 = Math.min(pic.width - 1, Math.ceil(x1));
  const wy1 = Math.min(pic.height - 1, Math.ceil(y1));
  if (wx1 < wx0 || wy1 < wy0) return null;
  return { x: wx0, y: wy0, w: wx1 - wx0 + 1, h: wy1 - wy0 + 1 };
}

/** The bytes of a window of a picture (bpp bytes a pixel), copied out. */
export function cutOf<T extends Uint8Array | Float32Array>(a: ArrayLike<number>, bpp: number, picW: number, win: Win, make: (n: number) => T): T {
  const out = make(win.w * win.h * bpp);
  const row = win.w * bpp;
  if (ArrayBuffer.isView(a)) {
    // a typed array is copied row by row: set is a memory copy, where an element loop costs as much as a whole dab pass
    const src = a as unknown as Uint8Array | Float32Array;
    for (let y = 0; y < win.h; y++) {
      const s = ((win.y + y) * picW + win.x) * bpp;
      out.set(src.subarray(s, s + row), y * row);
    }
    return out;
  }
  for (let y = 0; y < win.h; y++) {
    const s = ((win.y + y) * picW + win.x) * bpp;
    for (let k = 0; k < row; k++) out[y * row + k] = a[s + k];
  }
  return out;
}

/** Writes a window's bytes (cutOf's layout) back into the picture-sized array. */
export function putOf(a: { [n: number]: number }, bpp: number, picW: number, win: Win, part: ArrayLike<number>): void {
  const row = win.w * bpp;
  if (ArrayBuffer.isView(a) && ArrayBuffer.isView(part)) {
    const dst = a as unknown as Uint8ClampedArray | Uint8Array | Float32Array;
    const src = part as unknown as Uint8Array | Float32Array;
    for (let y = 0; y < win.h; y++) {
      const s = ((win.y + y) * picW + win.x) * bpp;
      dst.set(src.subarray(y * row, y * row + row), s);
    }
    return;
  }
  for (let y = 0; y < win.h; y++) {
    const s = ((win.y + y) * picW + win.x) * bpp;
    for (let k = 0; k < row; k++) a[s + k] = part[y * row + k];
  }
}

/**
 * Runs a batch op: the stroke's window arrays and numbers go to the module, and its answer comes back (null when the module
 * is not in use or gives the input to TypeScript). The caller writes the answer back with putBatch.
 */
export function runBatch(op: number, s: PaintStroke, win: Win, pts: Float64Array, cover: Float32Array | null, state: Float64Array, numbers: readonly number[], tail?: Uint8Array, readsBefore = true): BatchOut | null {
  if (!wasm.inUse()) return null;
  noteWindowCut(s, win.w * win.h * 4);
  const W = s.raster.width;
  const send = (before: Uint8Array | Float64Array) =>
    wasm.call(op, [
      cutOf(s.raster.data, 4, W, win, (n) => new Uint8Array(n)),
      before,
      s.mask ? cutOf(s.mask.data, 1, W, win, (n) => new Uint8Array(n)) : new Uint8Array(0),
      cover ? cutOf(cover, 1, W, win, (n) => new Float32Array(n)) : new Float32Array(0),
      pts,
      state,
      win.w,
      win.h,
      win.x,
      win.y,
      W,
      s.raster.height,
      s.mask ? 1 : 0,
      ...numbers,
      // the last input, after the numbers (the Eraser's History window; empty when a mode has none)
      tail ?? new Uint8Array(0),
    ]);
  let out = send(beforeInput(s, win, readsBefore));
  if (typeof out === "number") {
    // the module no longer holds the start picture (it was started afresh): hold it again and ask once more
    if (!heldStartAgain(s.before)) return null;
    out = send(beforeInput(s, win, readsBefore));
    if (typeof out === "number") return null;
  }
  if (out === NO_WASM) return null;
  return out as BatchOut;
}

/**
 * Input 1 of a batch: the key of the stroke's start picture held in the module (heldStart.ts), else the window's bytes of it,
 * else nothing for an op that does not read the start picture (smudge, dodge, sponge, mixer do not).
 */
function beforeInput(s: PaintStroke, win: Win, readsBefore: boolean): Uint8Array | Float64Array {
  if (!readsBefore) return new Uint8Array(0);
  const key = heldStartKey(s.before, win.w * win.h * 4);
  if (typeof key === "number") return Float64Array.of(key);
  return cutOf(s.before.data, 4, s.raster.width, win, (n) => new Uint8Array(n));
}

/** Writes a batch's answer back into the stroke, its cover and its dirty box. */
export function putBatch(s: PaintStroke, win: Win, out: BatchOut, cover: Float32Array | null): void {
  const W = s.raster.width;
  putOf(s.raster.data, 4, W, win, out.raster);
  if (cover && out.cover.length === win.w * win.h) putOf(cover, 1, W, win, out.cover);
  if (out.dirty.length === 4) markDirtyRect(s, { x: out.dirty[0], y: out.dirty[1], w: out.dirty[2], h: out.dirty[3] });
}

/** A Mode's index in BLEND_MODES (blend.ts) by its id. */
export function blendIndexOf(blendModes: readonly { readonly id: string }[], id: string): number {
  return blendModes.findIndex((m) => m.id === id);
}
