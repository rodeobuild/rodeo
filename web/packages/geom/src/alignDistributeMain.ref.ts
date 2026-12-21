// Check-only: main's align and distribute maths (Measure, Item, value, alignAxis, distributeAxis), frozen from
// web/src/app/alignDistribute.ts at HEAD (before the move to geom). The check compares geom.wasm and alignDistribute.ts with
// these. Never imported by the app.

export type Measure = "min" | "center" | "max" | "insertion" | "spacing";
export interface Item {
  readonly id: string;
  readonly lo: readonly number[];
  readonly hi: readonly number[];
  readonly insertion: readonly number[] | null;
  readonly locus: readonly number[] | null;
}
export function value(it: Item, axis: number, by: Measure): number {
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
  let target: number;
  if (anchor) target = value(anchor, axis, by);
  else if (by === "min") target = Math.min(...list.map((it) => it.lo[axis]));
  else if (by === "max") target = Math.max(...list.map((it) => it.hi[axis]));
  else target = (Math.min(...list.map((it) => it.lo[axis])) + Math.max(...list.map((it) => it.hi[axis]))) / 2;
  const out = new Map<string, number>();
  for (const it of list) if (it !== anchor) out.set(it.id, target - value(it, axis, by));
  return out;
}

/** How far each object moves along `axis` (0 x, 1 y, 2 z) to be spread evenly, the outermost two staying. */
export function distributeAxis(list: readonly Item[], axis: number, by: Measure): Map<string, number> {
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
  const sorted = [...list].sort((p, q) => value(p, axis, by) - value(q, axis, by));
  const first = value(sorted[0], axis, by);
  const step = (value(sorted[sorted.length - 1], axis, by) - first) / (sorted.length - 1);
  sorted.forEach((it, i) => out.set(it.id, first + i * step - value(it, axis, by)));
  return out;
}

