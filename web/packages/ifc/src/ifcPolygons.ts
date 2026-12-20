import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

// Polygon faces for an IFC polygonal face set. A mesh keeps only its triangles, so the writer makes
// its polygons back: the triangles lying in one plane whose outlines make one closed loop each (the
// loops all turning the way the triangles face, so none is a hole) become one face per loop. A plane
// with holes (a square with a hole) becomes one face per outline, each hole under the outline that holds
// it, which IFC writes as an IfcIndexedPolygonalFaceWithVoids. A pinched corner, an open edge or a hole no
// outline holds keeps the triangles. The faces cover the same area as the triangles they replace.

/** A corner's position, in mm. */
export type Point = readonly [number, number, number];

/**
 * A face of a polygonal face set: its outer loop, and the loops of its holes (empty when it has none). Each loop is the
 * 1-based indices of its corners in `points` (IFC counts from 1), in the order they go round the face seen from the side
 * the triangles face; a hole runs the other way round, as the triangles' edges do.
 */
export interface PolygonFace {
  outer: number[];
  holes: number[][];
}

/**
 * The faces of a set of triangles. `triangles` are the corners' indices into `points` (0-based), counter-clockwise seen
 * from outside. A plane whose triangles make plain outlines (no holes) gives one face per outline; a plane with holes
 * gives one face per outline, the holes under the outline that holds them. A plane that can't be made into loops
 * keeps its triangles, one face each.
 */
export function polygonFaces(points: readonly Point[], triangles: readonly (readonly [number, number, number])[]): PolygonFace[] {
  const out = wasm.inUse() ? wasm.call(1, [points, triangles]) : NO_WASM;
  return out === NO_WASM ? polygonFacesTs(points, triangles) : (out as PolygonFace[]);
}

/** polygonFaces in TypeScript (the reference the module is checked against). */
export function polygonFacesTs(points: readonly Point[], triangles: readonly (readonly [number, number, number])[]): PolygonFace[] {
  // the triangles of each plane, keyed by its normal and its distance from the origin (rounded, so
  // triangles in one plane give one key)
  const planes = new Map<string, { normal: Point; tris: (readonly [number, number, number])[] }>();
  const loose: number[][] = [];
  for (const t of triangles) {
    const [a, b, c] = t.map((i) => points[i]) as [Point, Point, Point];
    const u = sub(b, a);
    const v = sub(c, a);
    const n = cross(u, v);
    const len = Math.hypot(n[0], n[1], n[2]);
    if (!(len > 0)) {
      loose.push([t[0] + 1, t[1] + 1, t[2] + 1]);
      continue;
    }
    const normal: Point = [n[0] / len, n[1] / len, n[2] / len];
    const offset = dot(normal, a);
    const key = `${normal.map((x) => Math.round(x * 1e4)).join(",")}|${Math.round(offset * 100)}`;
    const plane = planes.get(key);
    if (plane) plane.tris.push(t);
    else planes.set(key, { normal, tris: [t] });
  }
  const faces: PolygonFace[] = [];
  for (const { normal, tris } of planes.values()) {
    const outlines = outlinesOf(tris);
    // an outline that turns the way the triangles face is an outer edge; one that turns the other way bounds a hole
    const outer = outlines?.filter((loop) => areaAlong(points, loop, normal) > 0) ?? [];
    const holes = outlines?.filter((loop) => areaAlong(points, loop, normal) <= 0) ?? [];
    if (outlines && holes.length === 0) {
      for (const loop of outer) faces.push({ outer: loop.map((i) => i + 1), holes: [] });
      continue;
    }
    // each hole goes under the smallest outer loop that holds it (an island inside a hole is an outer loop of its own,
    // so the hole inside the island goes under the island); a hole no outer loop holds keeps the plane's triangles
    const grouped = outer.map((loop) => ({ outer: loop, holes: [] as number[][] }));
    let held = outlines !== null && outer.length > 0;
    for (const hole of holes) {
      if (!held) break;
      let best = -1;
      let bestArea = Infinity;
      outer.forEach((loop, i) => {
        if (!insideLoop(points, loop, points[hole[0]], normal)) return;
        const area = Math.abs(areaAlong(points, loop, normal));
        if (area < bestArea) {
          best = i;
          bestArea = area;
        }
      });
      if (best < 0) held = false;
      else grouped[best].holes.push(hole);
    }
    if (held) {
      // one face per outer loop, with the holes under it: one with its voids, or a plain outline
      for (const g of grouped) faces.push({ outer: g.outer.map((i) => i + 1), holes: g.holes.map((loop) => loop.map((i) => i + 1)) });
    } else {
      for (const t of tris) faces.push({ outer: [t[0] + 1, t[1] + 1, t[2] + 1], holes: [] });
    }
  }
  for (const f of loose) faces.push({ outer: f, holes: [] });
  return faces;
}

/**
 * The closed outlines of a plane's triangles, each as its corners' indices in the order they run,
 * or null when they don't make one closed loop per outline (a corner where two outlines meet, or an
 * edge with no triangle on its other side).
 */
function outlinesOf(tris: readonly (readonly [number, number, number])[]): number[][] | null {
  // the edges that have a triangle on one side only: each runs as its triangle runs
  const directed = new Set<string>();
  for (const [a, b, c] of tris) for (const [x, y] of [[a, b], [b, c], [c, a]]) directed.add(`${x},${y}`);
  const next = new Map<number, number>();
  for (const [a, b, c] of tris) {
    for (const [x, y] of [[a, b], [b, c], [c, a]]) {
      if (directed.has(`${y},${x}`)) continue;
      if (next.has(x)) return null;
      next.set(x, y);
    }
  }
  const loops: number[][] = [];
  const done = new Set<number>();
  for (const start of next.keys()) {
    if (done.has(start)) continue;
    const loop: number[] = [];
    let at = start;
    do {
      if (done.has(at) || loop.length > next.size) return null;
      done.add(at);
      loop.push(at);
      const to = next.get(at);
      if (to === undefined) return null;
      at = to;
    } while (at !== start);
    if (loop.length < 3) return null;
    loops.push(loop);
  }
  return loops;
}

/**
 * Whether a point of a plane lies inside a loop of the plane: the even-odd rule on the loop's corners, seen along the
 * plane's normal (the two axes the normal leans on least are the plane's own, so the projection keeps its shape).
 */
function insideLoop(points: readonly Point[], loop: readonly number[], p: Point, normal: Point): boolean {
  const drop = Math.abs(normal[0]) >= Math.abs(normal[1]) && Math.abs(normal[0]) >= Math.abs(normal[2]) ? 0 : Math.abs(normal[1]) >= Math.abs(normal[2]) ? 1 : 2;
  const [a, b] = [0, 1, 2].filter((i) => i !== drop);
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const pi = points[loop[i]];
    const pj = points[loop[j]];
    if (pi[b] > p[b] !== pj[b] > p[b] && p[a] < ((pj[a] - pi[a]) * (p[b] - pi[b])) / (pj[b] - pi[b]) + pi[a]) inside = !inside;
  }
  return inside;
}

/** Twice the signed area of a loop in its plane, measured against `normal` (Newell's method): positive when it turns counter-clockwise about the normal. */
function areaAlong(points: readonly Point[], loop: readonly number[], normal: Point): number {
  let sum: Point = [0, 0, 0];
  for (let i = 0; i < loop.length; i++) {
    const p = points[loop[i]];
    const q = points[loop[(i + 1) % loop.length]];
    const c = cross(p, q);
    sum = [sum[0] + c[0], sum[1] + c[1], sum[2] + c[2]];
  }
  return dot(sum, normal);
}

function sub(a: Point, b: Point): Point {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross(a: Point, b: Point): Point {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function dot(a: readonly number[], b: readonly number[]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
