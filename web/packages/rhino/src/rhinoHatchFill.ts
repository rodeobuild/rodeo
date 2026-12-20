// A hatch's loops as drawable rings for a fill. A fill paints the area inside a closed polyline, so a hatch with holes
// (its inner loops) would paint over them if each loop were its own shape. Here each hole is joined to the outer loop
// that holds it by a bridge: the ring goes out along the bridge, round the hole and back, and the two bridge edges are
// marked hidden (a polyline's hidden edges are not drawn, and its fill still uses them, see packages/vwx/src/types.ts). The outer
// loop and every hole are wound opposite ways, so the fill's nonzero rule leaves each hole open. A hole no outer loop
// holds stays a ring of its own, to be drawn as an outline only.

import { NO_WASM } from "@rodeo.build/format";
import type { HatchLoop } from "./rhinoHatch.ts";
import { wasm } from "./wasm.ts";

/** One closed ring in plan (file units): its points, the indices whose edge to the next point is hidden, and whether it is an outer loop. */
export interface HatchRing {
  readonly points: readonly (readonly [number, number])[];
  readonly hidden: readonly number[];
  readonly outer: boolean;
}

/** A ring point while it is joined: its edge to the next point is drawn unless `hide`. */
interface Node {
  x: number;
  y: number;
  hide: boolean;
}

/** The rings of a hatch's loops: each outer loop with the holes inside it joined to it, then any hole no outer loop holds. */
export function hatchRings(loops: readonly HatchLoop[]): HatchRing[] {
  const out = wasm.call(47, [loops]);
  return out === NO_WASM ? hatchRingsTs(loops) : (out as HatchRing[]);
}

/** hatchRings in TypeScript (what the module is checked against). */
export function hatchRingsTs(loops: readonly HatchLoop[]): HatchRing[] {
  const outers = loops.filter((l) => l.outer && l.points.length >= 3);
  const holes = loops.filter((l) => !l.outer && l.points.length >= 3);
  const hosted: Node[][][] = outers.map(() => []);
  const loose: HatchRing[] = [];
  for (const hole of holes) {
    const at = hole.points[0];
    let best = -1;
    let bestArea = Infinity;
    outers.forEach((o, k) => {
      const area = Math.abs(areaOf(o.points));
      if (area < bestArea && insideLoop(at, o.points)) {
        best = k;
        bestArea = area;
      }
    });
    if (best < 0) loose.push({ points: hole.points.map((q) => [q[0], q[1]] as const), hidden: [], outer: false });
    else hosted[best].push(nodesOf(hole.points, false));
  }
  const rings: HatchRing[] = outers.map((o, k) => {
    let nodes = nodesOf(o.points, true);
    for (const hole of hosted[k]) nodes = joinHole(nodes, hole);
    return {
      points: nodes.map((n) => [n.x, n.y] as const),
      hidden: nodes.flatMap((n, i) => (n.hide ? [i] : [])),
      outer: true,
    };
  });
  return [...rings, ...loose];
}

/** A loop as nodes, wound counter-clockwise when `ccw` and clockwise when not (every edge drawn). */
function nodesOf(points: readonly (readonly [number, number])[], ccw: boolean): Node[] {
  const pts = points.map((p) => ({ x: p[0], y: p[1], hide: false }));
  const isCcw = areaOf(points) > 0;
  return isCcw === ccw ? pts : pts.reverse();
}

/**
 * The ring with `hole` joined to it at the nearest pair of points: the outer ring up to its point, the bridge out, the
 * hole round from the point where the bridge meets it, the bridge back, then on round the outer ring. Both bridge edges
 * are hidden. `hole` is wound against the ring (it is clockwise, the ring counter-clockwise, see hatchRings).
 */
function joinHole(ring: Node[], hole: Node[]): Node[] {
  let bi = 0;
  let bj = 0;
  let bd = Infinity;
  ring.forEach((a, i) =>
    hole.forEach((b, j) => {
      const d = (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
      if (d < bd) {
        bd = d;
        bi = i;
        bj = j;
      }
    }),
  );
  const m = hole.length;
  const outerPoint = ring[bi];
  const round: Node[] = [];
  for (let k = 0; k < m; k++) round.push({ ...hole[(bj + k) % m] });
  const h = hole[bj];
  return [
    ...ring.slice(0, bi),
    { x: outerPoint.x, y: outerPoint.y, hide: true },
    ...round,
    { x: h.x, y: h.y, hide: true },
    { x: outerPoint.x, y: outerPoint.y, hide: outerPoint.hide },
    ...ring.slice(bi + 1),
  ];
}

/** The signed area of a loop in plan: positive counter-clockwise. */
function areaOf(points: readonly (readonly [number, number])[]): number {
  let s = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

/** Whether a point lies inside a loop (even-odd ray casting, the loop closed). */
function insideLoop(p: readonly [number, number], points: readonly (readonly [number, number])[]): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i];
    const b = points[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
