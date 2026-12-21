// The editor's Align by Increment maths (src/app/alignIncrement.ts): each object's move, in plan and up, that puts its point (its
// insertion point, or the centre of its box) on the nearest multiple of the increment along the axes ticked; z goes by the middle
// of its 3D form above its layer's elevation, to the increment of its own. Pure: no document, no DOM, no words. incrementMoves
// runs in geom.wasm (module 33, op 3303, rust/src/align_distribute.rs) once the module is handed over, and in TypeScript
// (...Ts) until then; both give the same moves to the bit. The editor reads the document for the points and the heights, and
// turns the moves into its undo step.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** An object's point along x and y (its insertion point or its box's centre), and its z (null when it has no 3D form, else its height above the layer). */
export interface IncrementRow {
  readonly atX: number;
  readonly atY: number;
  readonly z: number | null;
}

/** The axes ticked, the increment in plan (x and y, the snap grid's size when the grid is used) and the increment up (z), in mm. */
export interface IncrementAxes {
  readonly x: boolean;
  readonly y: boolean;
  readonly z: boolean;
  readonly plan: number;
  readonly step: number;
}

export interface IncrementMove {
  readonly dx: number;
  readonly dy: number;
  readonly dz: number;
}

/** The nearest multiple of `step` to `v`. */
const nearest = (v: number, step: number): number => Math.round(v / step) * step;

/** Each row's move along the axes ticked, to put its point on the increment. */
export function incrementMoves(rows: readonly IncrementRow[], axes: IncrementAxes): IncrementMove[] {
  const flat: number[] = [];
  for (const r of rows) flat.push(r.atX, r.atY, r.z !== null ? 1 : 0, r.z ?? NaN);
  const out = wasm.call(3303, [[axes.x ? 1 : 0, axes.y ? 1 : 0, axes.z ? 1 : 0], axes.plan, axes.step, flat]);
  if (out === NO_WASM) return incrementMovesTs(rows, axes);
  const r = out as number[];
  return rows.map((_, i) => ({ dx: r[3 * i], dy: r[3 * i + 1], dz: r[3 * i + 2] }));
}

/** incrementMoves' TypeScript body (the one that runs without geom.wasm). */
export function incrementMovesTs(rows: readonly IncrementRow[], axes: IncrementAxes): IncrementMove[] {
  return rows.map((r) => ({
    dx: axes.x ? nearest(r.atX, axes.plan) - r.atX : 0,
    dy: axes.y ? nearest(r.atY, axes.plan) - r.atY : 0,
    dz: axes.z && r.z !== null ? nearest(r.z, axes.step) - r.z : 0,
  }));
}
