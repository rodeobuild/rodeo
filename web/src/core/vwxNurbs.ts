// Vectorworks NURBS curve records (type 111; docs/formats/vwx-objects.md). The record holds a list of
// curves after the common header and the bounds (+0x68 to +0x88):
//   +0x8c  u32 number of curves
//   +0x90  each curve: u32 point count n, u32 knot count k, u32 degree p, u32 (0 in every public file),
//          then n points as four f64 (x·w, y·w, z·w, w), weighted, then k f64 knots (k = n + p + 1)
// A NURBS curve drawn on its own (nurbs.curve.cubic) holds one; a generic solid's (113) child holds its
// profile's curves (two to four in the public files). The lengths add up to the record's on all 19 type-111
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
    if (n < 2 || degree < 1 || k !== n + degree + 1 || at + 16 + 32 * n + 8 * k > d.length) return null;
    at += 16;
    const points: NurbsCurve["points"] = [];
    const weights: number[] = [];
    for (let i = 0; i < n; i++, at += 32) {
      const w = f64(d, at + 24);
      if (!(w > 0)) return null;
      points.push({ x: f64(d, at) / w, y: f64(d, at + 8) / w, z: f64(d, at + 16) / w });
      weights.push(w);
    }
    const knots: number[] = [];
    for (let i = 0; i < k; i++, at += 8) knots.push(f64(d, at));
    if (![...knots, ...points.flatMap((q) => [q.x, q.y, q.z])].every(Number.isFinite)) return null;
    out.push({ degree, points, weights, knots });
  }
  return at === d.length ? out : null;
}

/** Points along a curve by de Boor's algorithm, `perSpan` to each non-empty knot span (4000 at most). */
export function nurbsCurvePoints(c: NurbsCurve, perSpan = 32): { x: number; y: number; z: number }[] {
  const { degree: p, points, weights, knots } = c;
  const n = points.length;
  const lo = knots[p];
  const hi = knots[n];
  if (!(hi > lo)) return [];
  const spans = new Set(knots.slice(p, n + 1)).size - 1;
  const samples = Math.min(4000, Math.max(8, spans * perSpan));
  const out: { x: number; y: number; z: number }[] = [];
  for (let s = 0; s <= samples; s++) {
    const t = s === samples ? hi : lo + ((hi - lo) * s) / samples;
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
    out.push({ x: x / w, y: y / w, z: z / w });
  }
  return out;
}

/**
 * A free NURBS curve's plan: its points seen from above, or null when the record doesn't read or holds
 * other than one curve (every free curve in the public files holds one).
 */
export function nurbsPlanPoints(d: Uint8Array): Pt[] | null {
  const curves = readNurbsCurves(d);
  if (curves?.length !== 1) return null;
  const pts = nurbsCurvePoints(curves[0]).map((q) => ({ x: q.x, y: q.y }));
  return pts.length >= 2 ? pts : null;
}
