// Snapping's pure maths: the ranking of object snaps, the crossings, nearest points, tangents and perpendicular
// feet of straight edges and arc chords, and the chords an arc makes near a cursor. No editor, DOM or store
// imports: the editor's snap.ts holds the drawn objects and the grids, and calls these with the points and edges
// it has.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { clamp, distToSegment } from "./geom.ts";
import { wasm } from "./wasm.ts";

/** The object snaps, the kinds that come from drawn objects (not the grid, alignment, extension or datum). */
export type SnapObjectKind = "end" | "mid" | "center" | "quadrant" | "intersection" | "tangent" | "perpendicular" | "nearest";

/** When several object snaps are within the snap radius the highest rank wins, then the nearest. */
export const SNAP_RANK: Readonly<Record<SnapObjectKind, number>> = {
  end: 6,
  intersection: 6,
  center: 5,
  tangent: 5,
  perpendicular: 5,
  quadrant: 4.5,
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

/** The points where a line from `f` runs normal to a circular arc: the radius through f, on either side of the centre. */
export function perpendicularPoints(f: Pt, arc: ArcSpan): Pt[] {
  const R = arc.rx;
  if (!(R > 0) || Math.abs(arc.rx - arc.ry) > 1e-9 * R) return [];
  const dx = f.x - arc.cx;
  const dy = f.y - arc.cy;
  if (!(Math.hypot(dx, dy) > 1e-9 * R)) return [];
  const phi = Math.atan2(dy, dx);
  return [phi, phi + Math.PI]
    .filter((a) => onArc(arc, a))
    .map((a) => ({ x: arc.cx + R * Math.cos(a), y: arc.cy + R * Math.sin(a) }));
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

// ---- the edge query, as one call (geom.wasm module 14, op 1400 in ../rust/src/snap.rs) ----
//
// The editor packs the query's edges (those its grid found near the cursor, minus the excluded and hidden
// owners) into flat Float64Arrays: `packEdges`, seven numbers an edge: [arc, v0..v5], where a straight edge is
// [0, ax, ay, bx, by, 0, 0] and an arc is [1, cx, cy, rx, ry, a0, sweep]. `packEdgeHead` gives the query: ten
// numbers. `edgeSnap` returns the three folds the editor takes with `snapHitOf`: tangent or perpendicular points
// from `from` (when hasFrom), intersections of the nearest edges, and nearest points (only when no other hit was
// found: noPointHit and no tangent and no intersection). Each fold is the earliest best, as `prefer` folds them,
// so the editor's left-to-right prefer over points, tangents, intersections, then nearest gives the same hit.

/** The op of the edge query in geom.wasm (module 14, own op 0). */
const EDGE_SNAP_OP = 1400;
/** Numbers in the query head, and in the answer (three folds of [found, x, y, d, kind]). */
const HEAD_LEN = 10;
const EDGE_OUT = 15;
/** The kinds a fold's code stands for, in the answer. */
const FOLD_KINDS: readonly SnapObjectKind[] = ["tangent", "perpendicular", "intersection", "nearest"];

/** An edge as the editor holds it: a straight edge's ends, or an arc. */
export interface EdgeIn {
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
  readonly arc: ArcSpan | null;
}

/** The query's head: the cursor, the radius and scale, the point the tool draws from (or null), and what to look for. */
export function packEdgeHead(
  p: Pt,
  r: number,
  scale: number,
  from: Pt | null,
  wantInter: boolean,
  wantNearest: boolean,
  noPointHit: boolean,
): Float64Array {
  const head = new Float64Array(HEAD_LEN);
  head[0] = p.x;
  head[1] = p.y;
  head[2] = r;
  head[3] = scale;
  head[4] = from ? 1 : 0;
  head[5] = from ? from.x : 0;
  head[6] = from ? from.y : 0;
  head[7] = wantInter ? 1 : 0;
  head[8] = wantNearest ? 1 : 0;
  head[9] = noPointHit ? 1 : 0;
  return head;
}

/** The edges that are not skipped, seven numbers each, in their order. */
export function packEdges<T extends EdgeIn>(edges: readonly T[], skip: (e: T) => boolean): Float64Array {
  const kept = edges.filter((e) => !skip(e));
  const geo = new Float64Array(kept.length * 7);
  kept.forEach((e, i) => {
    const at = i * 7;
    if (e.arc) {
      geo[at] = 1;
      geo[at + 1] = e.arc.cx;
      geo[at + 2] = e.arc.cy;
      geo[at + 3] = e.arc.rx;
      geo[at + 4] = e.arc.ry;
      geo[at + 5] = e.arc.a0;
      geo[at + 6] = e.arc.sweep;
    } else {
      geo[at] = 0;
      geo[at + 1] = e.ax;
      geo[at + 2] = e.ay;
      geo[at + 3] = e.bx;
      geo[at + 4] = e.by;
    }
  });
  return geo;
}

/** The hit in fold `slot` (0 tangent or perpendicular, 1 intersection, 2 nearest) of an answer, or null. */
export function snapHitOf(out: ArrayLike<number>, slot: number): SnapHit | null {
  const at = slot * 5;
  if (out[at] === 0) return null;
  const kind = FOLD_KINDS[out[at + 4]];
  return { x: out[at + 1], y: out[at + 2], kind, rank: SNAP_RANK[kind], d: out[at + 3] };
}

/** The TypeScript body of the edge query (its answer is the module's, to the bit). */
export function edgeSnapTs(head: ArrayLike<number>, geo: ArrayLike<number>): Float64Array {
  const p: Pt = { x: head[0], y: head[1] };
  const r = head[2];
  const scale = head[3];
  const from: Pt = { x: head[5], y: head[6] };
  const wantInter = head[7] !== 0;
  const wantNearest = head[8] !== 0;
  const noPointHit = head[9] !== 0;
  const edges: { arc: ArcSpan | null; seg: SnapSeg }[] = [];
  for (let at = 0; at + 7 <= geo.length; at += 7) {
    if (geo[at] !== 0) {
      edges.push({
        arc: { cx: geo[at + 1], cy: geo[at + 2], rx: geo[at + 3], ry: geo[at + 4], a0: geo[at + 5], sweep: geo[at + 6] },
        seg: { ax: 0, ay: 0, bx: 0, by: 0 },
      });
    } else {
      edges.push({ arc: null, seg: { ax: geo[at + 1], ay: geo[at + 2], bx: geo[at + 3], by: geo[at + 4] } });
    }
  }
  const out = new Float64Array(EDGE_OUT);
  let tangent: SnapHit | null = null;
  if (head[4] !== 0) {
    for (const e of edges) {
      if (e.arc) {
        for (const t of tangentPoints(from, e.arc)) tangent = prefer(tangent, hitAt(p, t.x, t.y, "tangent", r));
        for (const q of perpendicularPoints(from, e.arc)) tangent = prefer(tangent, hitAt(p, q.x, q.y, "perpendicular", r));
      } else {
        const q = perpendicularFoot(from, e.seg);
        if (q) tangent = prefer(tangent, hitAt(p, q.x, q.y, "perpendicular", r));
      }
    }
  }
  let inter: SnapHit | null = null;
  let nearest: SnapHit | null = null;
  if (wantInter || wantNearest) {
    const found: { seg: SnapSeg; d: number }[] = [];
    for (const e of edges) {
      if (e.arc === null) {
        const d = distToSegment(p, { x: e.seg.ax, y: e.seg.ay }, { x: e.seg.bx, y: e.seg.by });
        if (d <= r) found.push({ seg: e.seg, d });
      } else {
        arcChordsNear(found, e.arc, p, r, scale);
      }
    }
    found.sort((a, b) => a.d - b.d);
    const near = found.slice(0, MAX_NEAR_EDGES).map((f) => f.seg);
    if (wantInter) {
      const eps = END_PX / scale;
      for (let i = 0; i < near.length; i++) {
        for (let j = i + 1; j < near.length; j++) {
          const x = crossing(near[i], near[j], eps);
          if (x) inter = prefer(inter, hitAt(p, x.x, x.y, "intersection", r));
        }
      }
    }
    if (wantNearest && noPointHit && tangent === null && inter === null) {
      for (const s of near) {
        const q = nearestOn(p, s);
        nearest = prefer(nearest, hitAt(p, q.x, q.y, "nearest", r));
      }
    }
  }
  [tangent, inter, nearest].forEach((h, k) => {
    if (!h) return;
    out[k * 5] = 1;
    out[k * 5 + 1] = h.x;
    out[k * 5 + 2] = h.y;
    out[k * 5 + 3] = h.d;
    out[k * 5 + 4] = FOLD_KINDS.indexOf(h.kind);
  });
  return out;
}

/** The edge query, through geom.wasm when it is in use; the TypeScript body otherwise. */
export function edgeSnap(head: Float64Array, geo: Float64Array): ArrayLike<number> {
  const out = wasm.call(EDGE_SNAP_OP, [head, geo]);
  return out === NO_WASM ? edgeSnapTs(head, geo) : (out as ArrayLike<number>);
}
