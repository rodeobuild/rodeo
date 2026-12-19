// Snapping's pure maths: the ranking of object snaps, the crossings, nearest points, tangents and perpendicular
// feet of straight edges and arc chords, and the chords an arc makes near a cursor. No editor, DOM or store
// imports: the editor's snap.ts holds the drawn objects and the grids, and calls these with the points and edges
// it has.

import type { Pt } from "@rodeo.build/vwx";
import { clamp, distToSegment } from "./geom.ts";

/** The object snaps, the kinds that come from drawn objects (not the grid, alignment, extension or datum). */
export type SnapObjectKind = "end" | "mid" | "center" | "intersection" | "tangent" | "perpendicular" | "nearest";

/** When several object snaps are within the snap radius the highest rank wins, then the nearest. */
export const SNAP_RANK: Readonly<Record<SnapObjectKind, number>> = {
  end: 6,
  intersection: 6,
  center: 5,
  tangent: 5,
  perpendicular: 5,
  mid: 4,
  nearest: 3,
};

/** Most edges considered for intersections and nearest points in one query. */
export const MAX_NEAR_EDGES = 200;
/** Arcs are approximated by chords no further than this many CSS px from the arc. */
const ARC_TOL_PX = 0.25;
const MIN_ARC_CHORDS = 4;
const MAX_ARC_CHORDS = 512;
/** A crossing this close (CSS px) to a segment end is left to the end snap. */
export const END_PX = 0.25;

/** A straight piece of geometry: its ends. */
export interface SnapSeg {
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
}

/** An arc or full circle; chords are made from it only when a query needs them. */
export interface ArcSpan {
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
  /** start angle and signed sweep, in radians */
  readonly a0: number;
  readonly sweep: number;
}

/** A candidate snap: where it is, what kind, its rank, and its distance from the cursor (document units). */
export interface SnapHit {
  readonly x: number;
  readonly y: number;
  readonly kind: SnapObjectKind;
  readonly rank: number;
  /** distance from the cursor, document units */
  readonly d: number;
}

/** The candidate at (x, y) when it is within r of p, or null. */
export function hitAt(p: Pt, x: number, y: number, kind: SnapObjectKind, r: number): SnapHit | null {
  const d = Math.hypot(x - p.x, y - p.y);
  return d <= r ? { x, y, kind, rank: SNAP_RANK[kind], d } : null;
}

/** The better of two hits: higher rank, then nearer. */
export function prefer(a: SnapHit | null, b: SnapHit | null): SnapHit | null {
  if (a === null) return b;
  if (b === null) return a;
  if (a.rank !== b.rank) return a.rank > b.rank ? a : b;
  return a.d <= b.d ? a : b;
}

/**
 * Crossing point of two segments, or null. Parallel segments and crossings
 * within `eps` of an end are skipped (an end snap covers those).
 */
export function crossing(a: SnapSeg, b: SnapSeg, eps: number): Pt | null {
  const rx = a.bx - a.ax;
  const ry = a.by - a.ay;
  const sx = b.bx - b.ax;
  const sy = b.by - b.ay;
  const lenA = Math.hypot(rx, ry);
  const lenB = Math.hypot(sx, sy);
  const den = rx * sy - ry * sx;
  if (!(Math.abs(den) > 1e-12 * lenA * lenB)) return null;
  const qx = b.ax - a.ax;
  const qy = b.ay - a.ay;
  const t = (qx * sy - qy * sx) / den;
  const u = (qx * ry - qy * rx) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  if (t * lenA < eps || (1 - t) * lenA < eps || u * lenB < eps || (1 - u) * lenB < eps) return null;
  return { x: a.ax + rx * t, y: a.ay + ry * t };
}

/** The point of segment s nearest to p. */
export function nearestOn(p: Pt, s: SnapSeg): Pt {
  const vx = s.bx - s.ax;
  const vy = s.by - s.ay;
  const len2 = vx * vx + vy * vy;
  const t = len2 > 0 ? clamp(((p.x - s.ax) * vx + (p.y - s.ay) * vy) / len2, 0, 1) : 0;
  return { x: s.ax + vx * t, y: s.ay + vy * t };
}

/** Where lines from `f` touch a circular arc (none from inside the circle, or for an ellipse). */
export function tangentPoints(f: Pt, arc: ArcSpan): Pt[] {
  const R = arc.rx;
  if (!(R > 0) || Math.abs(arc.rx - arc.ry) > 1e-9 * R) return [];
  const dx = f.x - arc.cx;
  const dy = f.y - arc.cy;
  const d = Math.hypot(dx, dy);
  if (!(d > R * (1 + 1e-9))) return [];
  const toward = Math.atan2(dy, dx);
  const spread = Math.acos(R / d);
  return [toward + spread, toward - spread]
    .filter((phi) => onArc(arc, phi))
    .map((phi) => ({ x: arc.cx + R * Math.cos(phi), y: arc.cy + R * Math.sin(phi) }));
}

/** Whether the angle `phi` (radians) falls within the arc's sweep. */
function onArc(arc: ArcSpan, phi: number): boolean {
  const span = Math.abs(arc.sweep);
  if (span >= 2 * Math.PI - 1e-9) return true;
  const start = arc.sweep >= 0 ? arc.a0 : arc.a0 + arc.sweep;
  const turn = 2 * Math.PI;
  const rel = (((phi - start) % turn) + turn) % turn;
  return rel <= span + 1e-9;
}

/** The foot of the perpendicular from `f` to segment `s`, or null when it falls off the segment or `f` is on its line. */
export function perpendicularFoot(f: Pt, s: SnapSeg): Pt | null {
  const dx = s.bx - s.ax;
  const dy = s.by - s.ay;
  const len2 = dx * dx + dy * dy;
  if (!(len2 > 0)) return null;
  const t = ((f.x - s.ax) * dx + (f.y - s.ay) * dy) / len2;
  if (t < 0 || t > 1) return null;
  const q = { x: s.ax + dx * t, y: s.ay + dy * t };
  return Math.hypot(f.x - q.x, f.y - q.y) > 1e-9 * Math.sqrt(len2) ? q : null;
}

function arcPoint(arc: ArcSpan, f: number): Pt {
  const t = arc.a0 + arc.sweep * f;
  return { x: arc.cx + arc.rx * Math.cos(t), y: arc.cy + arc.ry * Math.sin(t) };
}

/**
 * Pushes the chords of an arc that lie within `r` of p. The chord count follows
 * the zoom, so the approximation error stays under ARC_TOL_PX on screen.
 */
export function arcChordsNear(out: { seg: SnapSeg; d: number }[], arc: ArcSpan, p: Pt, r: number, scale: number): void {
  const far = Math.max(arc.rx, arc.ry);
  const near = Math.min(arc.rx, arc.ry);
  const dc = Math.hypot(p.x - arc.cx, p.y - arc.cy);
  // every point of the arc is between `near` and `far` from the centre
  if (dc + r < near || dc - r > far) return;
  const rpx = far * scale;
  const step = rpx > ARC_TOL_PX ? 2 * Math.acos(1 - ARC_TOL_PX / rpx) : Math.PI;
  const n = clamp(Math.ceil(Math.abs(arc.sweep) / step), MIN_ARC_CHORDS, MAX_ARC_CHORDS);
  let prev = arcPoint(arc, 0);
  for (let i = 1; i <= n; i++) {
    const next = arcPoint(arc, i / n);
    const d = distToSegment(p, prev, next);
    if (d <= r) out.push({ seg: { ax: prev.x, ay: prev.y, bx: next.x, by: next.y }, d });
    prev = next;
  }
}
