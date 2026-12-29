// Solids of one object in the very same place, in two materials. The 3D view merges faces by colour and texture, and two
// faces on one spot would show through each other in streaks. Vectorworks shows the later of the two (its own render of
// such a symbol does), so the earlier one's group is drawn a little behind.

/** The runs of one merged group of faces, a run a mesh. */
export interface PlacedRuns {
  /** the object each run belongs to */
  readonly obj: (run: number) => number;
  /** each run's place among all the model's meshes, rising */
  readonly order: ArrayLike<number>;
  /** each run's box: least x, y, z, then greatest, mm */
  readonly boxes: ArrayLike<number>;
}

/** Boxes are the same when every side falls in the same millimetre; the shift keeps whole and half millimetres clear of the split. */
const SPLIT = 0.2718;

/** Which groups hold a run whose object has a later run with the same box in another group. */
export function behindGroups(groups: readonly PlacedRuns[]): Set<number> {
  const out = new Set<number>();
  // only an object in more than one group can hide itself: most hold one material, so few boxes are looked at
  const home = new Map<number, number>();
  groups.forEach((g, i) => {
    for (let r = 0; r < g.order.length; r++) {
      const obj = g.obj(r);
      const first = home.get(obj);
      if (first === undefined) home.set(obj, i);
      else if (first !== i) home.set(obj, -1);
    }
  });
  // the last run seen on each spot, by a number made from its object and box: two spots with one number are told apart, the newer kept
  const last = new Map<number, { group: number; run: number }>();
  groups.forEach((g, i) => {
    for (let r = 0; r < g.order.length; r++) {
      if (home.get(g.obj(r)) !== -1) continue;
      let hash = g.obj(r);
      for (let k = 6 * r; k < 6 * r + 6; k++) hash = Math.imul(hash ^ Math.floor(g.boxes[k] + SPLIT), 0x01000193);
      const other = last.get(hash);
      const og = other && groups[other.group];
      const same = !!og && og.obj(other.run) === g.obj(r) && sameBox(og.boxes, other.run, g.boxes, r);
      const later = !same || g.order[r] > og.order[other.run];
      if (same && other.group !== i) out.add(later ? other.group : i);
      if (later) last.set(hash, { group: i, run: r });
    }
  });
  return out;
}

function sameBox(a: ArrayLike<number>, i: number, b: ArrayLike<number>, j: number): boolean {
  for (let k = 0; k < 6; k++) if (Math.floor(a[6 * i + k] + SPLIT) !== Math.floor(b[6 * j + k] + SPLIT)) return false;
  return true;
}
