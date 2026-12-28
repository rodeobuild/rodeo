// The filled outlines of a DXF placement: each outer ring with the holes directly inside it, joined in (placeDrawing's fills
// in src/app/dxfImport.ts). Every fill of an import goes to dxf.wasm in one call (rust/src/fill.rs, operation 180, the same
// ring maths as pdf's fillShapes); the hole joining is geom's joinHoles (surfaceBooleans.ts), copied here so the package
// imports nothing from the editor or another package.

import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx/types";
import polygonClipping, { type MultiPolygon, type Pair, type Polygon } from "polygon-clipping";
import { wasm } from "./wasm.ts";

/** read.ts's MAX_NESTED_SUBPATHS (the same number as pdf's): past it, every ring stands alone. */
const MAX_NESTED_SUBPATHS = 200;

/** geom's EPS (surfaceBooleans.ts). */
const EPS = 1e-7;

/** Twice a ring's signed area. */
function area2(pts: readonly Pt[]): number {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j].x - pts[i].x) * (pts[j].y + pts[i].y);
  return a;
}

function inside(p: Pt, ring: readonly Pt[]): boolean {
  let on = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) on = !on;
  }
  return on;
}

/**
 * A point inside a ring, off its outline: the middle of the first span a line across its middle height has inside it.
 * A ring's first corner can lie on an outline it shares (a band cut to the same clip as the shape holding it), so
 * nesting is tested from here instead. The first corner when the ring has no area.
 */
export function innerPoint(ring: readonly Pt[]): Pt {
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of ring) {
    y0 = Math.min(y0, p.y);
    y1 = Math.max(y1, p.y);
  }
  // a height a little off the middle, so the line passes no corner
  const y = y0 + (y1 - y0) * 0.4999;
  const xs: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (a.y > y !== b.y > y) xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
  }
  xs.sort((a, b) => a - b);
  return xs.length >= 2 && xs[1] > xs[0] ? { x: (xs[0] + xs[1]) / 2, y } : ring[0];
}

function samePoint(a: Pt, b: Pt): boolean {
  return Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;
}

function dist(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Which side of the line from a to b the point p is on: 1 left, -1 right, 0 on it. */
function sideOf(a: Pt, b: Pt, p: Pt): number {
  const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  return cross > EPS ? 1 : cross < -EPS ? -1 : 0;
}

/** True when p lies in the box of segment ab. */
function within(a: Pt, b: Pt, p: Pt): boolean {
  return p.x >= Math.min(a.x, b.x) - EPS && p.x <= Math.max(a.x, b.x) + EPS && p.y >= Math.min(a.y, b.y) - EPS && p.y <= Math.max(a.y, b.y) + EPS;
}

/** True when segments ab and cd meet, touching included. */
function meets(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const d1 = sideOf(c, d, a);
  const d2 = sideOf(c, d, b);
  const d3 = sideOf(a, b, c);
  const d4 = sideOf(a, b, d);
  if (d1 * d2 < 0 && d3 * d4 < 0) return true;
  return (d1 === 0 && within(c, d, a)) || (d2 === 0 && within(c, d, b)) || (d3 === 0 && within(a, b, c)) || (d4 === 0 && within(a, b, d));
}

function edgesOf(pts: readonly Pt[]): [Pt, Pt][] {
  return pts.map((p, i): [Pt, Pt] => [p, pts[(i + 1) % pts.length]]);
}

/** Index of the ring vertex the hole's bridge goes to: the nearest one the segment from m reaches without crossing an edge. */
function bridgeFrom(ring: readonly Pt[], hole: readonly Pt[], m: Pt): number {
  const edges = [...edgesOf(ring), ...edgesOf(hole)];
  const order = ring.map((_, i) => i).sort((i, j) => dist(ring[i], m) - dist(ring[j], m));
  for (const i of order) {
    const p = ring[i];
    const clear = edges.every(([a, b]) => samePoint(a, p) || samePoint(b, p) || samePoint(a, m) || samePoint(b, m) || !meets(m, p, a, b));
    if (clear) return i;
  }
  return order[0];
}

function maxX(pts: readonly Pt[]): number {
  return Math.max(...pts.map((p) => p.x));
}

function leftmost(pts: readonly Pt[]): number {
  let best = 0;
  for (let i = 1; i < pts.length; i++) if (pts[i].x < pts[best].x) best = i;
  return best;
}

/** geom's joinHoles: the holes (three corners or more) joined into the outline, the widest first. */
export function joinHolesTs(outer: readonly Pt[], holes: readonly Pt[][]): Pt[] {
  let ring: Pt[] = outer.map((p) => ({ x: p.x, y: p.y }));
  const pending = holes.filter((h) => h.length >= 3).sort((a, b) => maxX(b) - maxX(a));
  for (const hole of pending) {
    const m = leftmost(hole);
    const at = bridgeFrom(ring, hole, hole[m]);
    const loop = [...hole.slice(m), ...hole.slice(0, m), hole[m]];
    ring = [...ring.slice(0, at + 1), ...loop, ring[at], ...ring.slice(at + 1)];
  }
  return ring;
}

/** A HATCH loop's marks (group 92): the outer edge of an area that was picked, and the first loops inside one. */
const EXTERNAL = 1;
const OUTERMOST = 16;

/**
 * The loops a HATCH fills, by its island detection style (DXF group 75): 0 Normal keeps them all, and their nesting makes the
 * holes (fillShapesTs); 1 Outer leaves out the loops inside its first islands; 2 Ignore leaves out every loop inside another.
 * A loop's depth is how many larger loops hold it. One marked (92) as an area's outer edge or as a first island is kept
 * however deep it is: that area was picked too. More loops than fillShapes nests are kept as they are.
 */
export function islandRings(rings: readonly Pt[][], style: number, marks: readonly number[]): Pt[][] {
  if ((style !== 1 && style !== 2) || rings.length < 2 || rings.length > MAX_NESTED_SUBPATHS) return rings.slice();
  const areas = rings.map((r) => Math.abs(area2(r)));
  const kept = style === 1 ? EXTERNAL | OUTERMOST : EXTERNAL;
  return rings.filter((r, i) => {
    if (r.length === 0 || (marks[i]! & kept) !== 0) return true;
    const at = innerPoint(r);
    let depth = 0;
    rings.forEach((o, j) => {
      if (j !== i && areas[j]! > areas[i]! && inside(at, o)) depth++;
    });
    return depth < (style === 1 ? 2 : 1);
  });
}

/**
 * Two loops of a group cross when an edge of one crosses an edge of the other, not at a corner. The sweep tests an edge
 * only against the edges whose x range it shares, so nested loops cost about their edges, not every pair of edges. Each
 * crossing pair of loops goes to `visit`, which returns true to stop; the answer is whether it stopped. Edges with a
 * corner that is not finite are left out (fill.rs's loops_cross the same).
 */
function sweepCrossings(rings: readonly Pt[][], visit: (a: number, b: number) => boolean): boolean {
  const edges: { ring: number; a: Pt; b: Pt; x0: number; x1: number }[] = [];
  rings.forEach((r, ring) =>
    r.forEach((a, i) => {
      const b = r[(i + 1) % r.length]!;
      if (Number.isFinite(a.x + a.y + b.x + b.y)) edges.push({ ring, a, b, x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x) });
    }),
  );
  edges.sort((p, q) => p.x0 - q.x0);
  let active: typeof edges = [];
  for (const e of edges) {
    active = active.filter((f) => f.x1 >= e.x0);
    for (const f of active) {
      if (f.ring !== e.ring && sideOf(f.a, f.b, e.a) * sideOf(f.a, f.b, e.b) < 0 && sideOf(e.a, e.b, f.a) * sideOf(e.a, e.b, f.b) < 0 && visit(f.ring, e.ring)) return true;
    }
    active.push(e);
  }
  return false;
}

/** Whether any two loops of a group cross. */
export function loopsCross(rings: readonly Pt[][]): boolean {
  return sweepCrossings(rings, () => true);
}

/**
 * The even-odd fill of loops that cross (AutoCAD's fill of a HATCH): the points inside an odd number of loops, as polygons.
 * Built as the regions held by at least 1, 2, 3 ... loops (each one union and intersection of the last), so every piece is
 * union, intersection and difference of simple outlines. polygon-clipping's xor does not do: it returns the holes of two
 * crossing loops as two full rings that cross each other. Null when polygon-clipping takes a loop.
 */
function evenOddPieces(rings: readonly Pt[][]): MultiPolygon | null {
  try {
    const levels: MultiPolygon[] = []; // levels[k]: the points inside at least k + 1 loops
    for (const r of rings) {
      const loop: Polygon = [r.map((p): Pair => [p.x, p.y])];
      levels.push([]);
      for (let k = levels.length - 1; k >= 1; k--) {
        const inner = levels[k - 1]!.length ? polygonClipping.intersection(levels[k - 1]!, loop) : [];
        if (inner.length) levels[k] = levels[k]!.length ? polygonClipping.union(levels[k]!, inner) : inner;
      }
      levels[0] = levels[0]!.length ? polygonClipping.union(levels[0]!, loop) : [loop];
    }
    while (levels.length && levels[levels.length - 1]!.length === 0) levels.pop();
    const out: MultiPolygon = [];
    for (let k = 0; k < levels.length; k += 2) {
      const next = levels[k + 1];
      out.push(...(next && next.length ? polygonClipping.difference(levels[k]!, next) : levels[k]!));
    }
    return out;
  } catch {
    return null;
  }
}

/** fillShapes in TypeScript: the reference the module is checked against (fillShapesWasm.check.ts). */
export function fillShapesTs(rings: Pt[][]): { points: Pt[]; holes: boolean }[] {
  if (rings.length === 1 || rings.length > MAX_NESTED_SUBPATHS) return rings.map((points) => ({ points, holes: false }));
  if (loopsCross(rings)) {
    const pieces = evenOddPieces(rings);
    if (pieces) {
      return pieces.map((poly) => {
        const [outer, ...holes] = poly.map((ring) => ring.slice(0, -1).map(([x, y]): Pt => ({ x, y })));
        return { points: holes.length ? joinHolesTs(outer!, holes) : outer!, holes: holes.length > 0 };
      });
    }
  }
  return nestedFillsTs(rings);
}

/** fillShapesTs for loops that do not cross: each outline with the holes directly inside it, joined in. */
function nestedFillsTs(rings: Pt[][]): { points: Pt[]; holes: boolean }[] {
  const sized = rings.map((points) => ({ points, size: Math.abs(area2(points)), depth: 0, parent: -1 })).sort((a, b) => b.size - a.size);
  for (let i = 0; i < sized.length; i++) {
    // the smallest ring holding this one is the one checked last
    for (let j = i - 1; j >= 0; j--) {
      if (inside(innerPoint(sized[i].points), sized[j].points)) {
        sized[i].parent = j;
        sized[i].depth = sized[j].depth + 1;
        break;
      }
    }
  }
  const out: { points: Pt[]; holes: boolean }[] = [];
  sized.forEach((r, i) => {
    if (r.depth % 2 === 1) return;
    const holes = sized.filter((x) => x.parent === i && x.depth % 2 === 1).map((x) => x.points);
    out.push({ points: holes.length ? joinHolesTs(r.points, holes) : r.points, holes: holes.length > 0 });
  });
  return out;
}

/**
 * Every group's fills (`groups`: each a placement's rings), in dxf.wasm in one call when the program has handed it over
 * (operation 180); fillShapesTs for each group otherwise, or when the module hands the groups back.
 */
export function fillRingGroups(groups: readonly (readonly Pt[][])[]): { points: Pt[]; holes: boolean }[][] {
  let count = 0;
  let rings = 0;
  for (const g of groups) {
    rings += g.length;
    for (const r of g) count += r.length;
  }
  const xy = new Float64Array(2 * count);
  const counts = new Uint32Array(rings);
  const sizes = new Uint32Array(groups.length);
  let k = 0;
  let ring = 0;
  groups.forEach((g, gi) => {
    sizes[gi] = g.length;
    for (const r of g) {
      counts[ring++] = r.length;
      for (const p of r) {
        xy[k++] = p.x;
        xy[k++] = p.y;
      }
    }
  });
  const out = wasm.call(180, [xy, counts, sizes]);
  if (out === NO_WASM) return groups.map((g) => fillShapesTs(g as Pt[][]));
  // a null group has crossing loops: the module hands it back (rust/src/fill.rs)
  return (out as ({ xy: Float64Array; holes: boolean }[] | null)[]).map((fills, gi) =>
    fills === null
      ? fillShapesTs(groups[gi] as Pt[][])
      : fills.map((f) => {
          const points: Pt[] = [];
          for (let i = 0; i < f.xy.length; i += 2) points.push({ x: f.xy[i], y: f.xy[i + 1] });
          return { points, holes: f.holes };
        }),
  );
}
