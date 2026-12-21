// The editor's align and distribute maths (src/app/alignDistribute.ts, and alignDistribute3d.ts through it): how far each
// object moves along one axis to line up with the others (alignAxis), or to be spread evenly or with equal gaps (distributeAxis).
// Pure: no DOM, no words, no document. alignAxis and distributeAxis run in geom.wasm (module 33, ops 3301 and 3302,
// rust/src/align_distribute.rs) once the module is handed over, and in TypeScript (...Ts) until then. Both give the same moves to
// the bit. An object is given as its low and high corners along each axis, its insertion point (or none) and its locus point
// (or none); the editor works out the items and the reference object, and turns the moves into its undo step.
//
// The sort in distributeAxis is V8's own (js::sort_by in the Rust, Array.prototype.sort in the TypeScript), so NaN corners
// order the same way in both. The module answers in the order the TypeScript sets its Map, and the Map is built in that order.

import { NO_WASM } from "@rodeo.build/format";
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

/** The items along one axis, six numbers each: low, high, insertion point, whether it has one, locus point, whether it is a locus. */
function packAxis(list: readonly Item[], axis: number): number[] {
  const flat: number[] = [];
  for (const it of list) {
    const ins = it.insertion?.[axis];
    const loc = it.locus?.[axis];
    flat.push(it.lo[axis] ?? NaN, it.hi[axis] ?? NaN, ins ?? NaN, ins !== undefined && ins !== null ? 1 : 0, loc ?? NaN, it.locus ? 1 : 0);
  }
  return flat;
}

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
export function alignAxis(list: readonly Item[], axis: number, by: Measure, reference: string | null): Map<string, number> {
  const loci = list.filter((it) => it.locus);
  const anchor = list.find((it) => it.id === reference) ?? (loci.length === 1 ? loci[0] : null);
  const anchorIndex = anchor ? list.indexOf(anchor) : -1;
  const out = wasm.call(3301, [BY[by], anchorIndex, packAxis(list, axis)]);
  if (out === NO_WASM) return alignAxisTs(list, axis, by, anchor);
  const r = out as number[];
  const moves = new Map<string, number>();
  list.forEach((it, i) => {
    if (r[2 * i] === 1) moves.set(it.id, r[2 * i + 1]);
  });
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
  const out = wasm.call(3302, [BY[by], packAxis(list, axis)]);
  if (out === NO_WASM) return distributeAxisTs(list, axis, by);
  // [index, move] pairs in the order the TypeScript sets them, so the Map has the same insertion order
  const r = out as number[];
  const moves = new Map<string, number>();
  for (let k = 0; k < r.length; k += 2) moves.set(list[r[k]].id, r[k + 1]);
  return moves;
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
