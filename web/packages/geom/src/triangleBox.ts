// The box of several triangle lists (a section's cut meshes, rhinoLayouts.ts's boxOf), routed to the module (rust/src/
// triangle_box.rs, op 6601). Each list is a flat run of triangle corners, nine numbers a triangle; only whole triangles
// count. Null when there are none, or a NaN keeps the lower corner above the upper one.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export interface TriangleBox {
  readonly lo: [number, number, number];
  readonly hi: [number, number, number];
}

/** The box over every whole triangle of every list (6601 in the module; triangleBoxTs otherwise). */
export function triangleBoxOf(lists: readonly ArrayLike<number>[]): TriangleBox | null {
  const out = wasm.call(6601, [lists.map((l) => (l instanceof Float64Array ? l : Float64Array.from(l)))]);
  if (out === NO_WASM) return triangleBoxTs(lists);
  if (out === null) return null;
  const r = out as number[];
  return { lo: [r[0] as number, r[1] as number, r[2] as number], hi: [r[3] as number, r[4] as number, r[5] as number] };
}

/** triangleBoxOf in TypeScript alone: the fallback where the module is not in use. */
export function triangleBoxTs(lists: readonly ArrayLike<number>[]): TriangleBox | null {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const m of lists) {
    for (let i = 0; i + 2 < m.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k] as number, m[i + k] as number);
        hi[k] = Math.max(hi[k] as number, m[i + k] as number);
      }
    }
  }
  return (lo[0] as number) <= (hi[0] as number) ? { lo: lo as [number, number, number], hi: hi as [number, number, number] } : null;
}
