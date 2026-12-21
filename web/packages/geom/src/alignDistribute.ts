// The editor's align and distribute maths (src/app/alignDistribute.ts, and alignDistribute3d.ts through it): how far each
// object moves along one axis to line up with the others (alignAxis), or to be spread evenly or with equal gaps (distributeAxis).
// Pure: no DOM, no words, no document. alignAxis and distributeAxis run in geom.wasm (module 33, ops 3301 and 3302,
// rust/src/align_distribute.rs) once the module is handed over, and in TypeScript (...Ts) until then. Both give the same moves to
// the bit. An object is given as its low and high corners along each axis, its insertion point (or none) and its locus point
// (or none); the editor works out the items and the reference object, and turns the moves into its undo step.
//
// The sort in distributeAxis is V8's own (js::sort_by in the Rust, Array.prototype.sort in the TypeScript), so NaN corners
// order the same way in both. The module answers in the order the TypeScript sets its Map, and the Map is built in that order.

import { wasm } from "./wasm.ts";

/** What lines up: the low edge (left, bottom), the centre, the high edge (right, top), the insertion point, or the gaps between. */
export type Measure = "min" | "center" | "max" | "insertion" | "spacing";

/**
 * An object lining up, in the frame it lines up in (a coordinate an axis): its bounds' low and high corners, its insertion point
 * and, for a locus, its point. Align/Distribute 3D lines up objects so too.
 */
export interface Item {
  readonly id: string;
  readonly lo: readonly number[];
  readonly hi: readonly number[];
  readonly insertion: readonly number[] | null;
  readonly locus: readonly number[] | null;
}

/** The measure's code for the module: the order of Measure. */
const BY: Record<Measure, number> = { min: 0, center: 1, max: 2, insertion: 3, spacing: 4 };


/** value (alignDistribute.ts): the number an object lines up by along an axis. */
function valueTs(it: Item, axis: number, by: Measure): number {
  if (it.locus) return it.locus[axis];
  if (by === "min") return it.lo[axis];
  if (by === "max") return it.hi[axis];
  // an object without an insertion point (along this axis) goes by its centre
  const at = by === "insertion" ? it.insertion?.[axis] : undefined;
  return at ?? (it.lo[axis] + it.hi[axis]) / 2;
}

/** How far each object moves along `axis` (0 x, 1 y, 2 z) to line up, the one it lines up with left out. */
// The fast lane's arrays (2026-12-21): the input (the header, then six numbers an item) and the answer, kept from call to
// call; the input is made again only when its length changes, the answer grows only for a longer list.
let ALIGN_IN = new Float64Array(0);
let DIST_IN = new Float64Array(0);
let AXIS_OUT = new Float64Array(64);
/** The three numbers an item along an axis, written from `at` into `buf`: its low, its high, and the number it lines up by (valueTs). */
function writeAxisItems(buf: Float64Array, at: number, list: readonly Item[], axis: number, by: Measure): void {
  for (let i = 0; i < list.length; i++) {
    const it = list[i]!;
    const j = at + 3 * i;
    buf[j] = it.lo[axis] ?? NaN;
    buf[j + 1] = it.hi[axis] ?? NaN;
    buf[j + 2] = valueTs(it, axis, by);
  }
}
/** Runs a fast-lane op on `input` into AXIS_OUT (made large enough for `need` numbers first, so one call): its count, or -1. */
function axisFast(op: number, input: Float64Array, need: number): number {
  if (AXIS_OUT.length < need) AXIS_OUT = new Float64Array(need);
  return wasm.fastInto(op, input, AXIS_OUT);
}

export function alignAxis(list: readonly Item[], axis: number, by: Measure, reference: string | null): Map<string, number> {
  // the anchor: the item with the reference's id, else the one locus when there is exactly one (loops, no filter or find made per call)
  let lociCount = 0;
  let lone: Item | null = null;
  let named: Item | undefined;
  for (const it of list) {
    if (it.locus) {
      lociCount++;
      lone = it;
    }
    if (named === undefined && it.id === reference) named = it;
  }
  const anchor = named ?? (lociCount === 1 ? lone : null);
  const anchorIndex = anchor ? list.indexOf(anchor) : -1;
  const n = 2 + 3 * list.length;
  if (ALIGN_IN.length !== n) ALIGN_IN = new Float64Array(n);
  ALIGN_IN[0] = BY[by];
  ALIGN_IN[1] = anchorIndex;
  writeAxisItems(ALIGN_IN, 2, list, axis, by);
  // the module answers the moves of the other items in order (no flags: a short answer, which the fast lane copies by a
  // loop up to 16 numbers, not a view made per call)
  const k = axisFast(3301, ALIGN_IN, list.length);
  if (k < 0) return alignAxisTs(list, axis, by, anchor);
  const moves = new Map<string, number>();
  for (let i = 0, j = 0; i < list.length; i++) {
    if (i === anchorIndex) continue;
    moves.set(list[i]!.id, AXIS_OUT[j++]!);
  }
  return moves;
}

/** alignAxis's TypeScript body (the one that runs without geom.wasm): `anchor` is the item that stays put, or null. */
export function alignAxisTs(list: readonly Item[], axis: number, by: Measure, anchor: Item | null): Map<string, number> {
  let target: number;
  if (anchor) target = valueTs(anchor, axis, by);
  else if (by === "min") target = Math.min(...list.map((it) => it.lo[axis]));
  else if (by === "max") target = Math.max(...list.map((it) => it.hi[axis]));
  else target = (Math.min(...list.map((it) => it.lo[axis])) + Math.max(...list.map((it) => it.hi[axis]))) / 2;
  const out = new Map<string, number>();
  for (const it of list) if (it !== anchor) out.set(it.id, target - valueTs(it, axis, by));
  return out;
}

/** How far each object moves along `axis` (0 x, 1 y, 2 z) to be spread evenly, the outermost two staying. */
export function distributeAxis(list: readonly Item[], axis: number, by: Measure): Map<string, number> {
  const n = 1 + 3 * list.length;
  if (DIST_IN.length !== n) DIST_IN = new Float64Array(n);
  DIST_IN[0] = BY[by];
  writeAxisItems(DIST_IN, 1, list, axis, by);
  const count = axisFast(3302, DIST_IN, 2 * list.length);
  if (count < 0) return distributeAxisTs(list, axis, by);
  // [index, move] pairs in the order the TypeScript sets them, so the Map has the same insertion order
  const moves = new Map<string, number>();
  for (let k = 0; k < count; k += 2) moves.set(list[AXIS_OUT[k]!]!.id, AXIS_OUT[k + 1]!);
  return moves;
}

// distributeMoves: the same moves as a kept array, the move of item i at index i (no Map made per call: the editor reads the
// moves by index). Read it before the next call. The order of the items is the one distributeAxis's Map is set in.
let MOVES = new Float64Array(0);
let KEY = new Float64Array(0);
/** distributeAxis's moves as one kept array, the move of list[i] at index i (the array is read before the next call). */
// Op 3305 (rust/src/align_distribute.rs distribute_moves): the input is the measure, then two numbers an item for spacing (its
// low and high, the only ones the spacing order and gaps read) or else the one number it lines up by; the answer is one move
// per item, in item order, written straight into MOVES.
let DENSE_IN = new Float64Array(0);
export function distributeMoves(list: readonly Item[], axis: number, by: Measure): Float64Array {
  const n = list.length;
  const spacing = by === "spacing";
  const size = 1 + (spacing ? 2 : 1) * n;
  if (DENSE_IN.length !== size) DENSE_IN = new Float64Array(size);
  const IN = DENSE_IN;
  IN[0] = BY[by];
  for (let i = 0; i < n; i++) {
    const it = list[i]!;
    if (spacing) {
      IN[1 + 2 * i] = it.lo[axis] ?? NaN;
      IN[2 + 2 * i] = it.hi[axis] ?? NaN;
    } else IN[1 + i] = valueTs(it, axis, by);
  }
  if (MOVES.length !== n) MOVES = new Float64Array(n);
  if (n > 0 && wasm.fastInto(3305, IN, MOVES) < 0) return distributeMovesTs(list, axis, by);
  return MOVES;
}

/** distributeMoves's TypeScript body (the one that runs without geom.wasm): the same order and sums as distributeAxisTs. */
export function distributeMovesTs(list: readonly Item[], axis: number, by: Measure): Float64Array {
  const n = list.length;
  if (MOVES.length !== n) MOVES = new Float64Array(n);
  const out = MOVES;
  if (n === 0) return out;
  // the items in the order a stable sort leaves them: indexes sorted by the same keys distributeAxisTs sorts the items by (each
  // key worked out once, as the comparator would work it out each time: the same numbers)
  if (KEY.length !== n) KEY = new Float64Array(n);
  const key = KEY;
  const order: number[] = [];
  for (let i = 0; i < n; i++) {
    order.push(i);
    key[i] = by === "spacing" ? list[i]!.lo[axis]! : valueTs(list[i]!, axis, by);
  }
  order.sort((p, q) => key[p]! - key[q]!);
  if (by === "spacing") {
    const start = list[order[0]!]!.lo[axis]!;
    let end = -Infinity;
    let sizes = 0;
    for (let k = 0; k < n; k++) {
      const it = list[order[k]!]!;
      end = Math.max(end, it.hi[axis]!);
      sizes += it.hi[axis]! - it.lo[axis]!;
    }
    const gap = (end - start - sizes) / (n - 1);
    let cursor = start;
    for (let k = 0; k < n; k++) {
      const it = list[order[k]!]!;
      out[order[k]!] = cursor - it.lo[axis]!;
      cursor += it.hi[axis]! - it.lo[axis]! + gap;
    }
    return out;
  }
  const first = key[order[0]!]!;
  const step = (key[order[n - 1]!]! - first) / (n - 1);
  for (let k = 0; k < n; k++) out[order[k]!] = first + k * step - key[order[k]!]!;
  return out;
}

/** distributeAxis's TypeScript body (the one that runs without geom.wasm). */
export function distributeAxisTs(list: readonly Item[], axis: number, by: Measure): Map<string, number> {
  const out = new Map<string, number>();
  if (by === "spacing") {
    const sorted = [...list].sort((p, q) => p.lo[axis] - q.lo[axis]);
    const start = sorted[0].lo[axis];
    let end = -Infinity;
    let sizes = 0;
    for (const it of sorted) {
      end = Math.max(end, it.hi[axis]);
      sizes += it.hi[axis] - it.lo[axis];
    }
    const gap = (end - start - sizes) / (sorted.length - 1);
    let cursor = start;
    for (const it of sorted) {
      out.set(it.id, cursor - it.lo[axis]);
      cursor += it.hi[axis] - it.lo[axis] + gap;
    }
    return out;
  }
  const sorted = [...list].sort((p, q) => valueTs(p, axis, by) - valueTs(q, axis, by));
  const first = valueTs(sorted[0], axis, by);
  const step = (valueTs(sorted[sorted.length - 1], axis, by) - first) / (sorted.length - 1);
  sorted.forEach((it, i) => out.set(it.id, first + i * step - valueTs(it, axis, by)));
  return out;
}
