// The placing of a mesh part's corners on import (meshImport.ts): the file's units become millimetres, a y-up file turns
// z up (x, y, z) to (x, −z, y), and the offset moves the part. Pure, so meshPlace.check.ts covers it. Corners are
// flat x, y, z (a part's `xyz`, one face after another); the result has the same layout.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** How a file's corners are placed: its units in millimetres each, whether it is y up, and the offset in millimetres. */
export interface CornerPlacing {
  readonly mm: number;
  readonly yUp: boolean;
  readonly offset: readonly [number, number, number];
}

/** The corners placed, as one Float64Array the layout of `xyz`. */
export function placeCorners(xyz: Float64Array, placing: CornerPlacing): Float64Array {
  if (xyz.length % 3 === 0) {
    const out = wasm.call(3002, [xyz, Float64Array.of(placing.mm, placing.yUp ? 1 : 0, placing.offset[0], placing.offset[1], placing.offset[2])]);
    if (out !== NO_WASM) return out as Float64Array;
  }
  return placeCornersTs(xyz, placing);
}

/** placeCorners' TypeScript body. */
export function placeCornersTs(xyz: Float64Array, placing: CornerPlacing): Float64Array {
  const { mm, yUp } = placing;
  const [dx, dy, dz] = placing.offset;
  const out = new Float64Array(xyz.length);
  for (let i = 0; i < xyz.length; i += 3) {
    out[i] = xyz[i] * mm + dx;
    out[i + 1] = (yUp ? -xyz[i + 2] : xyz[i + 1]) * mm + dy;
    out[i + 2] = (yUp ? xyz[i + 1] : xyz[i + 2]) * mm + dz;
  }
  return out;
}

/** A part's faces as number arrays again, cut at `starts` (where each face begins in the flat corners, with one more at the end). */
export function facesAt(starts: Uint32Array, xyz: Float64Array): number[][] {
  const out: number[][] = new Array(starts.length - 1);
  for (let i = 0; i < out.length; i++) out[i] = Array.from(xyz.subarray(starts[i], starts[i + 1]));
  return out;
}
