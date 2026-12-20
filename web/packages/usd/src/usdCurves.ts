// USD curves evaluated to polylines (no DOM): a BasisCurves prim's curves (linear, or cubic bezier,
// bspline and catmullRom segments, periodic or not) and a NurbsCurves prim's curves (de Boor on the
// curve's own knots, weights and range). read.ts calls these per curve and puts each polyline
// in the tree as a line. The sampling is this file's: SAMPLES points per cubic segment, and every
// NURBS span sampled at the same density. Nothing here reads a file; a bad curve comes back null.

export type Point3 = readonly [number, number, number];

/** A curve as a polyline: its points flat (x, y, z triples), closed when it wraps round. */
export interface CurveLine {
  readonly points: number[];
  readonly closed: boolean;
}

/** Samples per cubic segment (the segment's start is one of them; its end is the next segment's start). */
const SAMPLES = 8;

const mod = (i: number, n: number): number => ((i % n) + n) % n;
const clamp = (i: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, i));

/** Flat numbers as x, y, z triples; a trailing partial triple is dropped. */
export function triplesOf(flat: readonly number[]): Point3[] {
  const out: Point3[] = [];
  for (let i = 0; i + 2 < flat.length; i += 3) out.push([flat[i], flat[i + 1], flat[i + 2]]);
  return out;
}

/** One cubic segment from four control points at parameter t in [0, 1], per USD's basis. */
function cubic(basis: "bezier" | "bspline" | "catmullRom", p0: Point3, p1: Point3, p2: Point3, p3: Point3, t: number): Point3 {
  const u = 1 - t;
  let w: [number, number, number, number];
  if (basis === "bezier") w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  else if (basis === "bspline") w = [(u * u * u) / 6, (3 * t * t * t - 6 * t * t + 4) / 6, (-3 * t * t * t + 3 * t * t + 3 * t + 1) / 6, (t * t * t) / 6];
  else {
    // uniform Catmull-Rom: the curve passes through the two middle points
    const t2 = t * t;
    const t3 = t2 * t;
    return [0, 1, 2].map((k) => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3)) as unknown as Point3;
  }
  return [0, 1, 2].map((k) => w[0] * p0[k] + w[1] * p1[k] + w[2] * p2[k] + w[3] * p3[k]) as unknown as Point3;
}

/**
 * One BasisCurves curve as a polyline. A linear curve is its vertices. A cubic one is a run of
 * segments: bezier takes four control points per segment, stepping three (so the count is 3k + 1);
 * bspline and catmullRom take four consecutive points, stepping one. A periodic curve wraps its
 * points round (closed); a nonperiodic one repeats its end points, so the segments reach them.
 * Null for a curve too short for its type.
 */
export function basisLine(ctrl: readonly Point3[], type: string, basis: string, periodic: boolean): CurveLine | null {
  const n = ctrl.length;
  if (n < 2) return null;
  if (type !== "cubic") {
    const points = ctrl.flat();
    return { points, closed: periodic && n > 2 };
  }
  if (n < 4) return null;
  const b = basis === "bspline" || basis === "catmullRom" ? basis : "bezier";
  const at = (i: number): Point3 => ctrl[periodic ? mod(i, n) : clamp(i, 0, n - 1)];
  // the first point of each segment's window: bezier steps by three, the others by one
  const starts: number[] = [];
  if (b === "bezier") {
    const count = periodic ? Math.floor(n / 3) : Math.floor((n - 1) / 3);
    for (let k = 0; k < count; k++) starts.push(3 * k);
  } else if (periodic) {
    for (let k = 0; k < n; k++) starts.push(k);
  } else {
    // windows that run off either end repeat the end point: a B-spline needs two such windows at each end to
    // start and finish on its end points, a Catmull-Rom curve needs one (it passes through the middle pair)
    for (let k = b === "bspline" ? -2 : -1; k <= n - 2; k++) starts.push(k);
  }
  const out: number[] = [];
  for (const k of starts) {
    const p0 = at(k);
    const p1 = at(k + 1);
    const p2 = at(k + 2);
    const p3 = at(k + 3);
    for (let s = 0; s < SAMPLES; s++) out.push(...cubic(b, p0, p1, p2, p3, s / SAMPLES));
  }
  if (!periodic) {
    const last = starts[starts.length - 1];
    out.push(...cubic(b, at(last), at(last + 1), at(last + 2), at(last + 3), 1));
  }
  return { points: out, closed: periodic && out.length > 0 };
}

/** A NURBS curve's inputs, the arrays of a NurbsCurves prim, each curve's slice taken by its counts. */
export interface NurbsInput {
  readonly points: readonly Point3[];
  readonly counts: readonly number[];
  /** each curve's order (degree + 1), default 4 */
  readonly order: readonly number[];
  readonly knots: readonly number[];
  /** each curve's (min, max) parameter pair, the knot domain when absent */
  readonly ranges: readonly number[];
  /** each vertex's weight, 1 when absent */
  readonly weights: readonly number[];
}

/** Clamped uniform knots for `nv` control points of order `k`: k equal knots at each end, the rest evenly spaced. */
function clampedUniform(nv: number, k: number): number[] {
  return Array.from({ length: nv + k }, (_, i) => (i < k ? 0 : i >= nv ? nv - k + 1 : i - k + 1));
}

/**
 * Each NurbsCurves curve evaluated: its span found from its knots, then de Boor on the homogeneous
 * control points (x w, y w, z w, w), the result divided by w. A curve whose knots or order don't fit its
 * vertex count comes back null, and so does a curve whose knot domain is empty.
 */
export function nurbsLines(input: NurbsInput): (CurveLine | null)[] {
  const out: (CurveLine | null)[] = [];
  let kOff = 0;
  let pOff = 0;
  input.counts.forEach((nv, i) => {
    const k = input.order[i] ?? 4;
    // a file with no knots at all gets clamped uniform ones for each curve (a default this reader chose)
    const ctrl = input.points.slice(pOff, pOff + nv);
    // a curve whose order or vertex count doesn't fit makes no knots or weights (its count can be far past the file's)
    const fits = !(nv < k || k < 1 || ctrl.length < nv);
    const kn = !fits ? [] : input.knots.length ? input.knots.slice(kOff, kOff + nv + k) : clampedUniform(nv, k);
    const w = !fits ? [] : Array.from({ length: nv }, (_, j) => input.weights[pOff + j] ?? 1);
    kOff += input.knots.length ? nv + k : 0;
    pOff += nv;
    if (!fits || kn.length < nv + k) {
      out.push(null);
      return;
    }
    const u0 = input.ranges[2 * i] ?? kn[k - 1];
    const u1 = input.ranges[2 * i + 1] ?? kn[nv];
    if (!(u1 > u0)) {
      out.push(null);
      return;
    }
    const p = k - 1;
    const samples = Math.max(4, nv * SAMPLES);
    const points: number[] = [];
    for (let s = 0; s <= samples; s++) {
      const u = s === samples ? u1 : u0 + ((u1 - u0) * s) / samples;
      // the span: the last knot index i with kn[i] <= u, within the control points
      let span = p;
      for (let j = p; j <= nv - 1; j++) if (kn[j] <= u) span = j;
      if (u >= u1) span = nv - 1;
      const d: number[][] = [];
      for (let j = 0; j <= p; j++) {
        const q = span - p + j;
        d.push([ctrl[q][0] * w[q], ctrl[q][1] * w[q], ctrl[q][2] * w[q], w[q]]);
      }
      for (let r = 1; r <= p; r++) {
        for (let j = p; j >= r; j--) {
          const lo = kn[span - p + j];
          const hi = kn[span + 1 + j - r];
          const a = hi === lo ? 0 : (u - lo) / (hi - lo);
          d[j] = d[j].map((v, c) => (1 - a) * d[j - 1][c] + a * v);
        }
      }
      const res = d[p];
      if (!(res[3] > 0)) {
        out.push(null);
        return;
      }
      points.push(res[0] / res[3], res[1] / res[3], res[2] / res[3]);
    }
    out.push({ points, closed: false });
  });
  return out;
}
