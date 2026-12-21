// Point lists crossing to the module as one flat Float64Array ([x0, y0, x1, y1, …]), not an object a point: the
// module reads them as they are, and the TypeScript gives back the objects it needs.

import type { Pt } from "@rodeo.build/vwx";

/** The points as one flat Float64Array. */
export function flatPts(pts: readonly Pt[]): Float64Array {
  const flat = new Float64Array(pts.length * 2);
  for (let i = 0; i < pts.length; i++) {
    flat[2 * i] = pts[i]!.x;
    flat[2 * i + 1] = pts[i]!.y;
  }
  return flat;
}

/** Points from a flat [x0, y0, …] list (the module's answer, or any array of numbers). */
export function ptsOfFlat(flat: ArrayLike<number>): Pt[] {
  const out: Pt[] = new Array(flat.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = { x: flat[2 * i]!, y: flat[2 * i + 1]! };
  return out;
}

/** The most points a fast-lane call (wasm.fastInto) takes here: a few points a call, not a whole drawing. */
export const FAST_PTS = 32;

const kept: Float64Array[] = [];

/** A kept Float64Array of exactly `len` numbers, made once per length: the fast lane reads the input's length, so a
 *  shape's few points are filled into it on each call instead of a new array. */
export function keptFlat(len: number): Float64Array {
  return (kept[len] ??= new Float64Array(len));
}

/** Points from the first `count` numbers of a kept flat list (a fast-lane answer). */
export function ptsOfKept(flat: Float64Array, count: number): Pt[] {
  const out: Pt[] = new Array(count >> 1);
  for (let i = 0; i < out.length; i++) out[i] = { x: flat[2 * i]!, y: flat[2 * i + 1]! };
  return out;
}
