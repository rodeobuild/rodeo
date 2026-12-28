// outward: the triangles turned to face outward, as vwx's csg.ts turns them, through this package's own module (op 502,
// which is the csg crate's too), so the solids' welding (solidOps) needs no csg module.

import { NO_WASM } from "@rodeo.build/format";
import { outwardTs } from "@rodeo.build/vwx/csg";
import { wasm } from "./wasm.ts";

export { outwardTs };

/** `tris` turned to face outward, points within `weld` one (see outward in vwx's csg.ts). */
export function outward(tris: ArrayLike<number>, weld: number): Float64Array {
  const out = wasm.call(502, [Float64Array.from(tris), weld]);
  if (out === NO_WASM) return outwardTs(tris, weld);
  return Float64Array.from(out as ArrayLike<number>);
}
