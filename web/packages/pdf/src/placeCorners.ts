// A flat mesh part's corners on placement (convert/place.ts's flatModel): each corner's (x, y, z) in millimetres, and a y-up
// file turned into z-up as (x, -z, y). Routed through pdf.wasm's operation 255 (rust/src/place.rs) with this body as the
// fallback. A tail that is not a whole corner stays 0.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** The part's corners placed, in a new Float64Array of the same length. */
export function placeCorners(xyz: Float64Array, yUp: boolean, mm: number): Float64Array {
  const got = wasm.call(255, [xyz, Float64Array.of(yUp ? 1 : 0, mm)]);
  return got === NO_WASM ? placeCornersTs(xyz, yUp, mm) : (got as Float64Array);
}

/** placeCorners in TypeScript (the fallback, and the reference the module is checked against). */
export function placeCornersTs(xyz: Float64Array, yUp: boolean, mm: number): Float64Array {
  const out = new Float64Array(xyz.length);
  for (let k = 0; k + 2 < xyz.length; k += 3) {
    const x = xyz[k]!;
    const y = xyz[k + 1]!;
    const z = xyz[k + 2]!;
    out[k] = x * mm;
    out[k + 1] = (yUp ? -z : y) * mm;
    out[k + 2] = (yUp ? y : z) * mm;
  }
  return out;
}
