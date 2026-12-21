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

/** Every coordinate of `xy` divided by `mm`, in shapefile.wasm when the program has handed it over (operation 13). */
export function scaleXy(xy: Float64Array, mm: number): Float64Array {
  const got = wasm.call(13, [xy, mm]);
  return got === NO_WASM ? scaleXyTs(xy, mm) : (got as Float64Array);
}
