// Holes joined into their outline: one ring that fills as the outline less its holes, the way Clip Surface,
// the PDF and Shapefile imports and the building writer give a shape its holes. Pure geometry, no app state.

import type { Pt } from "@rodeo.build/vwx";
import { dist } from "@rodeo.build/geom/geom";

const EPS = 1e-7;

function samePoint(a: Pt, b: Pt): boolean {
  return Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;
}

/**
 * Joins holes into their outer ring, so that one ring fills correctly. Each hole is bridged from
 * its leftmost vertex M to a visible vertex P of the ring: the ring runs to P, then M, once round
 * the hole, back to M, and on from P again. The bridge is walked both ways, so it has no width or
 * area. Holes are joined one at a time, rightmost first.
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
