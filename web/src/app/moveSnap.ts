// Snapping a selection as it is dragged: the points and edges the moved objects bring with them, which the Snapper
// (snap.ts, snapMoved) lines up with the other objects' own. Point to point first (a corner on a corner), then a point on
// an edge or an edge on a point (two sides flush), so an object meets its neighbour wherever it was picked up.

import type { ObjectInfo, Pt } from "@rodeo.build/vwx";
import { nearestOn, type SnapSeg } from "@rodeo.build/geom/snapCore";
import { flatShape, snapsOfFlatTs } from "@rodeo.build/geom/snapGrid";

type PointKind = "end" | "mid" | "center" | "quadrant";

/** What a moved selection snaps by, where it was before the drag. */
export interface MovedSnaps {
  readonly points: readonly { readonly x: number; readonly y: number; readonly kind: PointKind }[];
  readonly edges: readonly SnapSeg[];
}

/** Moved points tried against the drawing at each pointer move, and edges tried against its points. */
export const MAX_MOVED_POINTS = 48;
export const MAX_MOVED_EDGES = 64;
/** Shapes read for them: a selection of more snaps by the first of these alone. */
const MAX_MOVED_SHAPES = 4000;

/** The points and edges of the objects moved: all of a few, else the outermost ones, which are what meets other objects. */
export function movedSnaps(objects: readonly ObjectInfo[]): MovedSnaps {
  const flats = objects.slice(0, MAX_MOVED_SHAPES).flatMap((o) => (o.shape ? [flatShape(o.shape, o.id)] : []));
  const all = snapsOfFlatTs(flats);
  const seen = new Set<string>();
  const points = all.points.flatMap((p) => {
    const key = `${p.x} ${p.y}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ x: p.x, y: p.y, kind: p.kind }];
  });
  const edges = all.edges.flatMap((e) => (e.arc === null && (e.ax !== e.bx || e.ay !== e.by) ? [{ ax: e.ax, ay: e.ay, bx: e.bx, by: e.by }] : []));
  return { points: outermost(points, (p) => [p], MAX_MOVED_POINTS), edges: outermost(edges, (e) => [{ x: e.ax, y: e.ay }, { x: e.bx, y: e.by }], MAX_MOVED_EDGES) };
}

/** `items` when there are no more than `max`, else the ones reaching furthest each way, round the compass. */
function outermost<T>(items: readonly T[], pointsOf: (item: T) => readonly Pt[], max: number): T[] {
  if (items.length <= max) return [...items];
  const out = new Set<T>();
  for (let k = 0; k < max; k++) {
    const a = (2 * Math.PI * k) / max;
    const u = { x: Math.cos(a), y: Math.sin(a) };
    let best: T | null = null;
    let far = -Infinity;
    for (const item of items) {
      // how far the item reaches as a whole: a side facing this way before one that only touches the corner
      const pts = pointsOf(item);
      const reach = pts.reduce((sum, p) => sum + p.x * u.x + p.y * u.y, 0) / pts.length;
      if (reach > far) [far, best] = [reach, item];
    }
    if (best !== null) out.add(best);
  }
  return [...out];
}

/** The moved selection's own point nearest `at` within `r`, of the kinds `on` allows; null when it was not picked up by one. */
export function pickedPoint(own: MovedSnaps, at: Pt, r: number, on: (kind: PointKind) => boolean): Pt | null {
  let best: Pt | null = null;
  let d = r;
  for (const p of own.points) {
    if (!on(p.kind)) continue;
    const q = Math.hypot(p.x - at.x, p.y - at.y);
    if (q <= d) [best, d] = [{ x: p.x, y: p.y }, q];
  }
  return best;
}

/** The shift nearest `d` that puts one of the moved edges on one of `points` (x, y pairs), within `r`; null when none is near. */
export function edgeOnPoint(own: MovedSnaps, d: Pt, points: readonly Pt[], r: number): { d: Pt; pos: Pt; off: number } | null {
  let best: { d: Pt; pos: Pt; off: number } | null = null;
  for (const e of own.edges) {
    const moved = { ax: e.ax + d.x, ay: e.ay + d.y, bx: e.bx + d.x, by: e.by + d.y };
    for (const q of points) {
      if (q.x < Math.min(moved.ax, moved.bx) - r || q.x > Math.max(moved.ax, moved.bx) + r || q.y < Math.min(moved.ay, moved.by) - r || q.y > Math.max(moved.ay, moved.by) + r) continue;
      const on = nearestOn(q, moved);
      const off = Math.hypot(q.x - on.x, q.y - on.y);
      if (off <= r && (!best || off < best.off)) best = { d: { x: d.x + q.x - on.x, y: d.y + q.y - on.y }, pos: { x: q.x, y: q.y }, off };
    }
  }
  return best;
}
