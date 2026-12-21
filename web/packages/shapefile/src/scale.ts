// The export's scale from millimetres to the unit (the editor's shapefileExport.ts scaled): every coordinate divided by
// the unit's millimetres. One call per export group in shapefile.wasm (rust/src/lib.rs, operation 13) once the program has
// handed the module over; the TypeScript body is the reference and the fallback. A division is the same to the bit either way.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** Every coordinate of `xy` divided by `mm`, in TypeScript (the reference for operation 13). */
export function scaleXyTs(xy: Float64Array, mm: number): Float64Array {
  const out = new Float64Array(xy.length);
  for (let i = 0; i < xy.length; i++) out[i] = xy[i] / mm;
  return out;
}

/**
 * Every coordinate of `xy` divided by `mm`, in shapefile.wasm when the program has handed it over (operation 1013): the
 * coordinates are written once into a room of the module's memory (wasm.room), divided there in place, and read back
 * as a new array. The TypeScript loop answers when the module is not in use, or a room is not as it was left.
 */
export function scaleXy(xy: Float64Array, mm: number): Float64Array {
  const n = xy.length;
  if (n === 0) return new Float64Array(0);
  const room = wasm.room(n * 8 + 8);
  if (!room) return scaleXyTs(xy, mm);
  // the f64s at an 8-byte boundary of the room, where the module reads them in place
  const base = (8 - (room.at % 8)) % 8;
  new Float64Array(room.view.buffer, room.view.byteOffset + base, n).set(xy);
  const got = wasm.call(1013, [room.at + base, n, mm]);
  const out =
    got === NO_WASM || room.view.byteLength !== n * 8 + 8 ? null : new Float64Array(room.view.buffer, room.view.byteOffset + base, n).slice();
  room.free();
  return out ?? scaleXyTs(xy, mm);
}
