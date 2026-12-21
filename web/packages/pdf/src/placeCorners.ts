// A flat mesh part's corners on placement (convert/place.ts's flatModel): each corner's (x, y, z) in millimetres, and a y-up
// file turned into z-up as (x, -z, y). Routed through pdf.wasm's operation 255 (rust/src/place.rs) with this body as the
// fallback. A tail that is not a whole corner stays 0.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** The part's corners placed, in a new Float64Array of the same length. */
export function placeCorners(xyz: Float64Array, yUp: boolean, mm: number): Float64Array {
  // the corners written once into a room of the module's memory, placed there in place (operation 1255), read back
  const n = xyz.length;
  if (n === 0) return new Float64Array(0);
  const room = wasm.room(n * 8 + 8);
  if (!room) return placeCornersTs(xyz, yUp, mm);
  const base = (8 - (room.at % 8)) % 8;
  new Float64Array(room.view.buffer, room.view.byteOffset + base, n).set(xyz);
  const got = wasm.call(1255, [room.at + base, n, yUp ? 1 : 0, mm]);
  const out =
    got === NO_WASM || room.view.byteLength !== n * 8 + 8 ? null : new Float64Array(room.view.buffer, room.view.byteOffset + base, n).slice();
  room.free();
  return out ?? placeCornersTs(xyz, yUp, mm);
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
