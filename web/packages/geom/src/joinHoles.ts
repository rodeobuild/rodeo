// Holes joined into their outline: one ring that fills as the outline less its holes, the way Clip Surface, the PDF and
// Shapefile imports, the building writer and the double line give a shape its holes. Routed to geom.wasm module 72
// (rust/src/join_holes.rs, op 7200); joinHolesTs is the TypeScript body, the fallback and the reference the check holds the
// module to. Pure, with no DOM and no app state.

import type { Pt } from "@rodeo.build/vwx";
import { dist } from "./geom.ts";
import { wasm } from "./wasm.ts";

/** Coordinates and cross products closer to zero than this are zero. */
const EPS = 1e-7;

/**
 * Holes joined into their outline: one ring that fills as the outline less its holes, the way Clip Surface,
 * the PDF and Shapefile imports and the building writer give a shape its holes. Routed: the module's op 7200.
 */
// The fast lane's input and answer (2026-12-21), kept between calls: the input is [heads, the head numbers (the outline's
// point count, then each kept hole's), the points' x and y (the outline, then each kept hole's)]. It is made again only when
// its length changes; the answer grows only for a longer ring.
let JH_IN = new Float64Array(0);
let JH_OUT = new Float64Array(64);

export function joinHoles(outer: readonly Pt[], holes: readonly Pt[][]): Pt[] {
  // no outline points: nothing to join into (the TypeScript body's answer holds undefined, which the module cannot take)
  if (outer.length === 0) return joinHolesTs(outer, holes);
  // the holes with three corners or more are kept (counted first, so the input is one array of the right length)
  let heads = 1;
  let count = outer.length;
  for (const h of holes) {
    if (h.length >= 3) {
      heads++;
      count += h.length;
    }
  }
  const n = 1 + heads + 2 * count;
  if (JH_IN.length !== n) JH_IN = new Float64Array(n);
  JH_IN[0] = heads;
  JH_IN[1] = outer.length;
  let headAt = 2;
  for (const h of holes) if (h.length >= 3) JH_IN[headAt++] = h.length;
  let at = 1 + heads;
  for (const p of outer) {
    JH_IN[at++] = p.x;
    JH_IN[at++] = p.y;
  }
  for (const h of holes) {
    if (h.length < 3) continue;
    for (const p of h) {
      JH_IN[at++] = p.x;
      JH_IN[at++] = p.y;
    }
  }
  // the ring is the outline plus each kept hole's corners and two more (its loop and the corner it joins), so the answer
  // fits this size: one call, never a second for a longer answer
  const room = 2 * (count + 2 * heads);
  if (JH_OUT.length < room) JH_OUT = new Float64Array(room);
  const k = wasm.fastInto(7200, JH_IN, JH_OUT);
  if (k < 0) return joinHolesTs(outer, holes);
  const ring: Pt[] = [];
  for (let i = 0; i < k; i += 2) ring.push({ x: JH_OUT[i]!, y: JH_OUT[i + 1]! });
  return ring;
}

/**
 * The TypeScript body of joinHoles: the holes (three corners or more) sorted widest first, each bridged into the ring
 * from its leftmost corner and back to the ring corner it joined.
 */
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

function maxX(pts: readonly Pt[]): number {
  return Math.max(...pts.map((p) => p.x));
}

function leftmost(pts: readonly Pt[]): number {
  let best = 0;
  for (let i = 1; i < pts.length; i++) if (pts[i].x < pts[best].x) best = i;
  return best;
}

function samePoint(a: Pt, b: Pt): boolean {
  return Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;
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
