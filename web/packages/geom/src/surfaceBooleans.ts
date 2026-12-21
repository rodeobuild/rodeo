// Surface booleans: the union, intersection and difference of closed outlines (Modify > Surfaces' Add, Clip and Intersect
// Surface, the Clip tool and the Vegetation line), with polygon-clipping (0.15.7) and the holes of each result joined into
// its outline (joinHoles: one ring that fills as the outline less its holes). Pure, with no DOM and no app state.
//
// Each command is one call to the module (rust/src/surfaceBooleans.rs, module 15: op 1500 union, 1501 intersection, 1502
// difference, the same outlines in, the same answer to the bit). booleanRaw gives polygon-clipping's own MultiPolygon
// (mode 0); booleanShapes gives the polygon count and the result's shapes, each outer ring with its holes joined (mode 1).
// The TypeScript bodies (booleanRawTs, booleanShapesTs) are the fallback and the reference the check holds the module to.

import polygonClipping, { type MultiPolygon, type Pair, type Polygon } from "polygon-clipping";
import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { dist } from "./geom.ts";
import { wasm } from "./wasm.ts";

/** The boolean to take: the union, the intersection, or the first outline less the second. */
export type BooleanOp = "union" | "intersection" | "difference";

/** The shapes of a boolean: polygon-clipping's polygon count, and each result polygon's outline with its holes joined. */
export interface BooleanShapes {
  readonly polygons: number;
  readonly shapes: Pt[][];
}

/** Coordinates and cross products closer to zero than this are zero. */
const EPS = 1e-7;

const OP_CODE: Record<BooleanOp, number> = { union: 0, intersection: 1, difference: 2 };

// ---- the module's wire --------------------------------------------------------------

/** The outlines as the module takes them: [mode, the point count of each outline] and every outline's x, y in turn. */
export function encode(mode: number, outlines: readonly (readonly Pt[])[]): [Float64Array, Float64Array] {
  const head = new Float64Array(outlines.length + 1);
  head[0] = mode;
  let total = 0;
  outlines.forEach((o, i) => {
    head[i + 1] = o.length;
    total += o.length;
  });
  const pts = new Float64Array(total * 2);
  let at = 0;
  for (const o of outlines) {
    for (const p of o) {
      pts[at++] = p.x;
      pts[at++] = p.y;
    }
  }
  return [head, pts];
}

function flatPoints(flat: Float64Array): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < flat.length; i += 2) out.push({ x: flat[i], y: flat[i + 1] });
  return out;
}

// ---- the TypeScript bodies ------------------------------------------------------------

function regionOf(outline: readonly Pt[]): Polygon {
  return [outline.map((p): Pair => [p.x, p.y])];
}

/** polygon-clipping's answer for the boolean of the outlines (none gives none). */
export function booleanRawTs(op: BooleanOp, outlines: readonly (readonly Pt[])[]): MultiPolygon {
  if (outlines.length === 0) return [];
  const [first, ...rest] = outlines.map(regionOf);
  if (op === "union") return polygonClipping.union(first, ...rest);
  if (op === "intersection") return polygonClipping.intersection(first, ...rest);
  return polygonClipping.difference(first, ...rest);
}

/** The shapes of a polygon-clipping answer: one outline per polygon, its holes joined in. */
function shapesOfTs(result: MultiPolygon): Pt[][] {
  const out: Pt[][] = [];
  for (const rings of result) {
    // polygon-clipping repeats the first point at the end of each ring
    const [outer, ...holes] = rings.map((r) => dropRepeats(r.map(([x, y]): Pt => ({ x, y }))));
    if (!outer || outer.length < 3) continue;
    out.push(joinHoles(outer, holes.filter((h) => h.length >= 3)));
  }
  return out;
}

/** The boolean's polygon count and shapes, from the TypeScript body. */
export function booleanShapesTs(op: BooleanOp, outlines: readonly (readonly Pt[])[]): BooleanShapes {
  const result = booleanRawTs(op, outlines);
  return { polygons: result.length, shapes: shapesOfTs(result) };
}

// ---- the routed calls -----------------------------------------------------------------

/** polygon-clipping's own answer for the boolean (routed: the module's mode 0). */
export function booleanRaw(op: BooleanOp, outlines: readonly (readonly Pt[])[]): MultiPolygon {
  const out = wasm.call(1500 + OP_CODE[op], encode(0, outlines));
  if (out === NO_WASM) return booleanRawTs(op, outlines);
  return decodeRaw(out);
}

/** The module's mode 0 answer, read back as polygon-clipping's MultiPolygon. */
export function decodeRaw(out: unknown): MultiPolygon {
  return (out as Float64Array[][]).map((polygon) =>
    polygon.map((ring) => {
      const pairs: Pair[] = [];
      for (let i = 0; i < ring.length; i += 2) pairs.push([ring[i], ring[i + 1]]);
      return pairs;
    }),
  );
}

/**
 * polygon-clipping's xor of the outlines, the even-odd fill of several loops (a loop inside another is a hole in it, one
 * inside that an island again). Routed to the module's op 1503; none gives none.
 */
export function xorRawTs(outlines: readonly (readonly Pt[])[]): MultiPolygon {
  if (outlines.length === 0) return [];
  const [first, ...rest] = outlines.map(regionOf);
  return polygonClipping.xor(first, ...rest);
}

/** xorRawTs's answer (routed: the module's op 1503, mode 0). */
export function xorRaw(outlines: readonly (readonly Pt[])[]): MultiPolygon {
  const out = wasm.call(1503, encode(0, outlines));
  if (out === NO_WASM) return xorRawTs(outlines);
  return decodeRaw(out);
}

/** The boolean's polygon count and shapes, each outer ring with its holes joined (routed: the module's mode 1). */
export function booleanShapes(op: BooleanOp, outlines: readonly (readonly Pt[])[]): BooleanShapes {
  const out = wasm.call(1500 + OP_CODE[op], encode(1, outlines));
  if (out === NO_WASM) return booleanShapesTs(op, outlines);
  const [count, ...shapes] = out as [number, ...Float64Array[]];
  return { polygons: count, shapes: shapes.map(flatPoints) };
}

// ---- joining holes (the same as the editor's joinHoles) -------------------------------

/** Removes the repeats in a row, and a last point that repeats the first (as the ring's own closing point does). */
export function dropRepeats(pts: readonly Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || !samePoint(last, p)) out.push({ x: p.x, y: p.y });
  }
  while (out.length > 1 && samePoint(out[0], out[out.length - 1])) out.pop();
  return out;
}

function samePoint(a: Pt, b: Pt): boolean {
  return Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;
}

/**
 * Holes joined into their outline: one ring that fills as the outline less its holes, the way Clip Surface,
 * the PDF and Shapefile imports and the building writer give a shape its holes.
 */
export function joinHoles(outer: readonly Pt[], holes: readonly Pt[][]): Pt[] {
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

function maxX(pts: readonly Pt[]): number {
  return Math.max(...pts.map((p) => p.x));
}

function leftmost(pts: readonly Pt[]): number {
  let best = 0;
  for (let i = 1; i < pts.length; i++) if (pts[i].x < pts[best].x) best = i;
  return best;
}

/**
 * Index of the ring vertex the hole's bridge goes to: the nearest one that the segment from `m`
 * reaches without crossing an edge of the ring or of the hole.
 */
function bridgeFrom(ring: readonly Pt[], hole: readonly Pt[], m: Pt): number {
  const edges = [...edgesOf(ring), ...edgesOf(hole)];
  const order = ring.map((_, i) => i).sort((i, j) => dist(ring[i], m) - dist(ring[j], m));
  for (const i of order) {
    const p = ring[i];
    const clear = edges.every(
      ([a, b]) => samePoint(a, p) || samePoint(b, p) || samePoint(a, m) || samePoint(b, m) || !meets(m, p, a, b),
    );
    if (clear) return i;
  }
  return order[0];
}

function edgesOf(pts: readonly Pt[]): [Pt, Pt][] {
  return pts.map((p, i): [Pt, Pt] => [p, pts[(i + 1) % pts.length]]);
}

/** True when segments ab and cd meet, touching included. */
function meets(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const d1 = sideOf(c, d, a);
  const d2 = sideOf(c, d, b);
  const d3 = sideOf(a, b, c);
  const d4 = sideOf(a, b, d);
  if (d1 * d2 < 0 && d3 * d4 < 0) return true;
  return (
    (d1 === 0 && within(c, d, a)) ||
    (d2 === 0 && within(c, d, b)) ||
    (d3 === 0 && within(a, b, c)) ||
    (d4 === 0 && within(a, b, d))
  );
}

/** Which side of the line from a to b the point p is on: 1 left, -1 right, 0 on it. */
function sideOf(a: Pt, b: Pt, p: Pt): number {
  const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  return cross > EPS ? 1 : cross < -EPS ? -1 : 0;
}

/** True when p lies in the box of segment ab. For a point known to be on the segment's line, that is on the segment. */
function within(a: Pt, b: Pt, p: Pt): boolean {
  return (
    p.x >= Math.min(a.x, b.x) - EPS &&
    p.x <= Math.max(a.x, b.x) + EPS &&
    p.y >= Math.min(a.y, b.y) - EPS &&
    p.y <= Math.max(a.y, b.y) + EPS
  );
}
