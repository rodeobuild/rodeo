// The box of the points in a selection's 3D shapes (Rotate 3D's selectionBox, rotate3d.ts): the least and greatest x, y
// and z over the x, y, z triples of each array, in order. The arrays are a Mesh3D's triangles and edges (Float32Array),
// read as Float64 so their values come across exactly; a trailing part short of a triple is left out, as the loop
// leaves it. One call (op 1470, vwx/rust/src/points_box.rs); pointsBoxTs when the module is not in use.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** A box: the least corner `lo` and the greatest `hi`, each [x, y, z]. Both are Infinity and -Infinity when there is no point. */
export interface PointsBox {
  readonly lo: number[];
  readonly hi: number[];
}

/** The box of the points in `arrays` (one call, op 1470); pointsBoxTs when the module is not in use. */
export function pointsBox(arrays: readonly ArrayLike<number>[]): PointsBox {
  let n = 0;
  for (const a of arrays) n += a.length - (a.length % 3);
  if (n === 0) return pointsBoxTs(arrays);
  const xyz = new Float64Array(n);
  let at = 0;
  for (const a of arrays) {
    const m = a.length - (a.length % 3);
    for (let i = 0; i < m; i++) xyz[at++] = a[i];
  }
  const out = wasm.call(1470, [xyz]);
  if (out === NO_WASM) return pointsBoxTs(arrays);
  const v = out as Float64Array;
  return { lo: [v[0], v[1], v[2]], hi: [v[3], v[4], v[5]] };
}

/** pointsBox's TypeScript body (the fallback when the module is not in use). */
export function pointsBoxTs(arrays: readonly ArrayLike<number>[]): PointsBox {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const pts of arrays) {
    for (let i = 0; i + 2 < pts.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], pts[i + k]);
        hi[k] = Math.max(hi[k], pts[i + k]);
      }
    }
  }
  return { lo, hi };
}
