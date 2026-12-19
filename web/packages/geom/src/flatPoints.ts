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
