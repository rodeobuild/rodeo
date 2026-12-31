// Vectorworks NURBS curve records (type 111; docs/formats/vwx-objects.md). The record holds a list of
// curves after the common header and the bounds (+0x68 to +0x88):
//   +0x8c  u32 number of curves
//   +0x90  each curve: u32 point count n, u32 knot count k, u32 degree p, u32 kind (0 in every public file),
//          then n points as four f64 (x·w, y·w, z·w, w), weighted, then k f64 knots (k = n + p + 1)
//          kind 2 is a straight line kept as its start and its run: the second point is the way from the first
//          to the end, not a place, and 48 bytes follow the knots (the same start and run, x, y, z each)
// A NURBS curve drawn on its own (nurbs.curve.cubic) holds one; a NURBS surface's (113) child holds the
// curves it is trimmed by (two to four in the public files), their x and y its u and v. The lengths add up to the record's on all 19 type-111
// records of the public corpus, and the one free curve, evaluated with weighted points, passes through
// Vectorworks' own cached edges (its 114 child) and the points of the SPLINE its DWG export holds
// (vwxNurbs.check.ts).

import { f64, u32 } from "./bytes.ts";
import type { Pt } from "./types.ts";

export const NURBS_CURVE = 111;

export interface NurbsCurve {
  degree: number;
  /** control points, unweighted (x, y, z) */
  points: { x: number; y: number; z: number }[];
  weights: number[];
  knots: number[];
}

const COUNT = 0x8c;
const FIRST = 0x90;
/** the kind of a straight line kept as its start and its run, and the bytes after its knots */
const LINE_KIND = 2;
const LINE_TAIL = 48;
/** curves that follow one another meet within this, mm */
const JOIN = 1e-3;

/** The curves of a type-111 record, or null when its counts don't fit its length. */
export function readNurbsCurves(d: Uint8Array): NurbsCurve[] | null {
  if (d.length < FIRST) return null;
  const count = u32(d, COUNT);
  if (count < 1 || count > 1024) return null;
  const out: NurbsCurve[] = [];
  let at = FIRST;
  for (let c = 0; c < count; c++) {
    if (at + 16 > d.length) return null;
    const n = u32(d, at);
    const k = u32(d, at + 4);
    const degree = u32(d, at + 8);
    const line = u32(d, at + 12) === LINE_KIND && n === 2 && degree === 1;
    const tail = line ? LINE_TAIL : 0;
    // a degree below the point count: de Boor's algorithm reads the points and knots from p to n - 1 (a degree past it
    // read past the points and gave NaN, packages/RUST.md rule 8)
    if (n < 2 || degree < 1 || degree >= n || k !== n + degree + 1 || at + 16 + 32 * n + 8 * k + tail > d.length) return null;
    at += 16;
    const points: NurbsCurve["points"] = [];
    const weights: number[] = [];
    for (let i = 0; i < n; i++, at += 32) {
      const w = f64(d, at + 24);
      if (!(w > 0)) return null;
      points.push({ x: f64(d, at) / w, y: f64(d, at + 8) / w, z: f64(d, at + 16) / w });
      weights.push(w);
    }
    if (line) points[1] = { x: points[0].x + points[1].x, y: points[0].y + points[1].y, z: points[0].z + points[1].z };
    const knots: number[] = [];
    for (let i = 0; i < k; i++, at += 8) knots.push(f64(d, at));
    at += tail;
    if (![...knots, ...points.flatMap((q) => [q.x, q.y, q.z])].every(Number.isFinite)) return null;
    out.push({ degree, points, weights, knots });
  }
  return at === d.length ? out : null;
}

/** The curve's point at t by de Boor's algorithm. */
function pointAt(c: NurbsCurve, t: number): { x: number; y: number; z: number } {
  const { degree: p, points, weights, knots } = c;
  const n = points.length;
  // the span holding t: the last j with knots[j] <= t < knots[j + 1], kept inside p..n-1
  let j = p;
  while (j < n - 1 && knots[j + 1] <= t) j++;
  const h: number[][] = [];
  for (let i = 0; i <= p; i++) {
    const q = points[j - p + i];
    const w = weights[j - p + i];
    h.push([q.x * w, q.y * w, q.z * w, w]);
  }
  for (let r = 1; r <= p; r++) {
    for (let i = p; i >= r; i--) {
      const g = j - p + i;
      const den = knots[g + p - r + 1] - knots[g];
      const a = den === 0 ? 0 : (t - knots[g]) / den;
      h[i] = h[i].map((v, m) => (1 - a) * h[i - 1][m] + a * v);
    }
  }
  const [x, y, z, w] = h[p];
  return { x: x / w, y: y / w, z: z / w };
}

/** The parameters `perSpan` to each non-empty knot span (4000 at most), evenly in t. */
function sampleParams(c: NurbsCurve, perSpan: number): number[] {
  const { degree: p, points, knots } = c;
  const n = points.length;
  const lo = knots[p];
  const hi = knots[n];
  if (!(hi > lo)) return [];
  const spans = new Set(knots.slice(p, n + 1)).size - 1;
  const samples = Math.min(4000, Math.max(8, spans * perSpan));
  const out: number[] = [];
  for (let s = 0; s <= samples; s++) out.push(s === samples ? hi : lo + ((hi - lo) * s) / samples);
  return out;
}

/** Points along a curve by de Boor's algorithm, `perSpan` to each non-empty knot span (4000 at most). */
export function nurbsCurvePoints(c: NurbsCurve, perSpan = 32): { x: number; y: number; z: number }[] {
  return sampleParams(c, perSpan).map((t) => pointAt(c, t));
}

/**
 * The parameters where the curve turns in x or in y (a local extreme of either), each between the two
 * samples of `ts` that bracket it: the root of that axis's slope, found by bisection on the sign of a
 * central difference (a search on the values places it only to the square root of their rounding, since
 * the curve is flat there). With them the plan reaches the curve's own extent, which even samples fall
 * short of by up to their sagitta.
 */
function turningParams(c: NurbsCurve, ts: readonly number[]): number[] {
  const pts = ts.map((t) => pointAt(c, t));
  const out: number[] = [];
  const h = 1e-6 * (ts[ts.length - 1] - ts[0]);
  for (let i = 1; i + 1 < ts.length; i++) {
    for (const axis of ["x", "y"] as const) {
      const up = pts[i][axis] - pts[i - 1][axis];
      const down = pts[i + 1][axis] - pts[i][axis];
      if (up * down >= 0) continue;
      const slope = (t: number): number => pointAt(c, t + h)[axis] - pointAt(c, t - h)[axis];
      let lo = ts[i - 1];
      let hi = ts[i + 1];
      const sLo = Math.sign(slope(lo));
      if (sLo === 0 || Math.sign(slope(hi)) !== -sLo) continue;
      for (let it = 0; it < 80 && hi - lo > 1e-15 * Math.max(1, Math.abs(hi)); it++) {
        const mid = (lo + hi) / 2;
        if (Math.sign(slope(mid)) === sLo) lo = mid;
        else hi = mid;
      }
      out.push((lo + hi) / 2);
    }
  }
  return out;
}

/** One curve's plan: the even samples, and its turning points in x and y, so its plan bounds are the curve's own. */
function planOf(c: NurbsCurve): Pt[] {
  const ts = sampleParams(c, 32);
  const all = [...ts, ...turningParams(c, ts)].sort((a, b) => a - b);
  return all.map((t) => pointAt(c, t)).map((q) => ({ x: q.x, y: q.y }));
}

/**
 * A free NURBS curve's plan: its points seen from above, or null when the record doesn't read, when its curves don't
 * follow one another end to end (an outline can be 4 to 8 that do), or when it is seen end on.
 */
export function nurbsPlanPoints(d: Uint8Array): Pt[] | null {
  const curves = readNurbsCurves(d);
  if (!curves) return null;
  const pts: Pt[] = [];
  for (const c of curves) {
    const own = planOf(c);
    if (own.length < 2) return null;
    const last = pts[pts.length - 1];
    if (last && !(Math.abs(own[0].x - last.x) <= JOIN && Math.abs(own[0].y - last.y) <= JOIN)) return null;
    for (let i = last ? 1 : 0; i < own.length; i++) pts.push(own[i]);
  }
  const [first, end] = [pts[0], pts[pts.length - 1]];
  // an outline that comes back to its start closes on it
  if (curves.length > 1 && Math.abs(end.x - first.x) <= JOIN && Math.abs(end.y - first.y) <= JOIN) pts[pts.length - 1] = { ...first };
  return pts.some((q) => Math.abs(q.x - first.x) > 1e-9 || Math.abs(q.y - first.y) > 1e-9) ? pts : null;
}
