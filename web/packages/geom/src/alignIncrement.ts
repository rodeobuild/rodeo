// The editor's Align by Increment maths (src/app/alignIncrement.ts): each object's move, in plan and up, that puts its point (its
// insertion point, or the centre of its box) on the nearest multiple of the increment along the axes ticked; z goes by the middle
// of its 3D form above its layer's elevation, to the increment of its own. Pure: no document, no DOM, no words. incrementMoves
// runs in geom.wasm (module 33, op 3303, rust/src/align_distribute.rs) once the module is handed over, and in TypeScript
// (...Ts) until then; both give the same moves to the bit. The editor reads the document for the points and the heights, and
// turns the moves into its undo step.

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
// The fast lane's arrays (2026-12-21): the input (three flags, plan, step, then four numbers a row) and the answer, kept from
// call to call; the input is made again only when the row count changes, the answer grows only for more rows.
let INC_IN = new Float64Array(5);
let INC_OUT = new Float64Array(96);
export function incrementMoves(rows: readonly IncrementRow[], axes: IncrementAxes): IncrementMove[] {
  const flat = incrementMovesFlat(rows, axes);
  return rows.map((_, i) => ({ dx: flat[3 * i]!, dy: flat[3 * i + 1]!, dz: flat[3 * i + 2]! }));
}

/**
 * The same moves as one kept array: dx, dy, dz for each row in order, no object made per row. The array is the module's
 * answer (or the TypeScript's) and the next call writes over it: read it before calling again.
 */
export function incrementMovesFlat(rows: readonly IncrementRow[], axes: IncrementAxes): Float64Array {
  const n = 5 + 4 * rows.length;
  if (INC_IN.length !== n) INC_IN = new Float64Array(n);
  INC_IN[0] = axes.x ? 1 : 0;
  INC_IN[1] = axes.y ? 1 : 0;
  INC_IN[2] = axes.z ? 1 : 0;
  INC_IN[3] = axes.plan;
  INC_IN[4] = axes.step;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    const j = 5 + 4 * i;
    INC_IN[j] = r.atX;
    INC_IN[j + 1] = r.atY;
    INC_IN[j + 2] = r.z !== null ? 1 : 0;
    INC_IN[j + 3] = r.z ?? NaN;
  }
  if (INC_OUT.length < 3 * rows.length) INC_OUT = new Float64Array(3 * rows.length);
  if (wasm.fastInto(3303, INC_IN, INC_OUT) < 0) incrementMovesIntoTs(rows, axes, INC_OUT);
  return INC_OUT;
}

/** incrementMovesFlat's TypeScript body: the moves written into `out` (dx, dy, dz a row). */
export function incrementMovesIntoTs(rows: readonly IncrementRow[], axes: IncrementAxes, out: Float64Array): void {
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    out[3 * i] = axes.x ? nearest(r.atX, axes.plan) - r.atX : 0;
    out[3 * i + 1] = axes.y ? nearest(r.atY, axes.plan) - r.atY : 0;
    out[3 * i + 2] = axes.z && r.z !== null ? nearest(r.z, axes.step) - r.z : 0;
  }
}

/** incrementMoves' TypeScript body (the one that runs without geom.wasm). */
export function incrementMovesTs(rows: readonly IncrementRow[], axes: IncrementAxes): IncrementMove[] {
  return rows.map((r) => ({
    dx: axes.x ? nearest(r.atX, axes.plan) - r.atX : 0,
    dy: axes.y ? nearest(r.atY, axes.plan) - r.atY : 0,
    dz: axes.z && r.z !== null ? nearest(r.z, axes.step) - r.z : 0,
  }));
}
