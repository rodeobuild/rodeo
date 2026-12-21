// The editor's Align by Increment maths (src/app/alignIncrement.ts): each object's move, in plan and up, that puts its point (its
// insertion point, or the centre of its box) on the nearest multiple of the increment along the axes ticked; z goes by the middle
// of its 3D form above its layer's elevation, to the increment of its own. Pure: no document, no DOM, no words. incrementMoves
// runs in geom.wasm (module 33, op 3303, rust/src/align_distribute.rs) once the module is handed over, and in TypeScript
// (...Ts) until then; both give the same moves to the bit. The editor reads the document for the points and the heights, and
// writes each row straight into the kept input (incrementInput, setIncrementRow), so no row object is made: the TypeScript and
// the module read the same numbers, and the moves come back as one kept array (incrementMovesFromInput).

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

// The kept input and answer, made again only when the row count changes (the answer grows only for more rows). The input: the
// three flags (x, y, z on: 1 or 0), the plan and step increments, then four numbers a row: its x, its y, whether it has a z
// (1 or 0) and its z (NaN where none). With a module that has the fast lane (format's fastBuffer), the input IS the lane's
// buffer: the editor writes the rows into the module's memory directly, and the moves are read back in place. Otherwise
// (no module, or none with the lane) the kept array INC_IN is the input and INC_OUT the answer.
let INC_IN = new Float64Array(5);
let INC_OUT = new Float64Array(96);
// whether the input last made by incrementInput is the lane's buffer (the moves then come back in place)
let INC_LANE = false;

/**
 * The input for `n` rows, its header set from `axes`: write each row with setIncrementRow, then read the moves with
 * incrementMovesFromInput. In the lane's buffer the view goes stale after any call to the module (format's WasmSlot.fastBuffer):
 * write the rows at once, with no call to the module between.
 */
export function incrementInput(n: number, axes: IncrementAxes): Float64Array {
  const size = 5 + 4 * n;
  let IN = wasm.fastBuffer(size);
  INC_LANE = IN !== null;
  if (IN === null) {
    if (INC_IN.length !== size) INC_IN = new Float64Array(size);
    IN = INC_IN;
  }
  IN[0] = axes.x ? 1 : 0;
  IN[1] = axes.y ? 1 : 0;
  IN[2] = axes.z ? 1 : 0;
  IN[3] = axes.plan;
  IN[4] = axes.step;
  return IN;
}

/** Row `i` of the kept input: its point (atX, atY) and its z (null when the object has no 3D form). */
export function setIncrementRow(IN: Float64Array, i: number, atX: number, atY: number, z: number | null): void {
  const j = 5 + 4 * i;
  IN[j] = atX;
  IN[j + 1] = atY;
  IN[j + 2] = z !== null ? 1 : 0;
  IN[j + 3] = z ?? NaN;
}

/**
 * The moves of the `n` rows written into the input: dx, dy, dz for each row in order, no object made per row. The array is
 * the module's answer, read in place in its buffer (or the TypeScript's kept array): it goes stale after any call to the
 * module, and the next call writes over it. Read it before calling again.
 */
export function incrementMovesFromInput(IN: Float64Array, n: number): Float64Array {
  const size = 5 + 4 * n;
  if (INC_LANE) {
    // the input is in the lane's buffer: the module runs on it and the answer is read where it lies (no copy either way).
    // A trap renews the module and gives -1: the TypeScript then reads the input the caller wrote, which is still attached
    // unless the module grew its memory on the way out (it cannot grow for 3n numbers: the buffer already holds size).
    const k = wasm.fastRunIn(3303, size);
    if (k >= 0) {
      const moves = wasm.fastBuffer(k);
      if (moves !== null) return moves;
    }
    if (IN.length !== size) throw new Error("incrementMoves: the module lost the rows it was given");
    if (INC_OUT.length < 3 * n) INC_OUT = new Float64Array(3 * n);
    incrementMovesNumbersTs(IN, n, INC_OUT);
    return INC_OUT;
  }
  if (INC_OUT.length < 3 * n) INC_OUT = new Float64Array(3 * n);
  if (wasm.fastInto(3303, IN, INC_OUT) < 0) incrementMovesNumbersTs(IN, n, INC_OUT);
  return INC_OUT;
}
/** incrementMovesFromInput's TypeScript body: the same moves from the same kept numbers, written into `out` (dx, dy, dz a row). */
export function incrementMovesNumbersTs(IN: Float64Array, n: number, out: Float64Array): void {
  const onX = IN[0] === 1;
  const onY = IN[1] === 1;
  const onZ = IN[2] === 1;
  const plan = IN[3]!;
  const step = IN[4]!;
  for (let i = 0; i < n; i++) {
    const j = 5 + 4 * i;
    const atX = IN[j]!;
    const atY = IN[j + 1]!;
    out[3 * i] = onX ? nearest(atX, plan) - atX : 0;
    out[3 * i + 1] = onY ? nearest(atY, plan) - atY : 0;
    out[3 * i + 2] = onZ && IN[j + 2] === 1 ? nearest(IN[j + 3]!, step) - IN[j + 3]! : 0;
  }
}

/** Each row's move along the axes ticked, to put its point on the increment. */
export function incrementMoves(rows: readonly IncrementRow[], axes: IncrementAxes): IncrementMove[] {
  const flat = incrementMovesFlat(rows, axes);
  return rows.map((_, i) => ({ dx: flat[3 * i]!, dy: flat[3 * i + 1]!, dz: flat[3 * i + 2]! }));
}

/**
 * The same moves as one kept array: dx, dy, dz for each row in order, no object made per row. The array is the module's answer
 * (or the TypeScript's) and the next call writes over it: read it before calling again.
 */
export function incrementMovesFlat(rows: readonly IncrementRow[], axes: IncrementAxes): Float64Array {
  const IN = incrementInput(rows.length, axes);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    setIncrementRow(IN, i, r.atX, r.atY, r.z);
  }
  return incrementMovesFromInput(IN, rows.length);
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
