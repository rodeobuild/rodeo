// The curve maths of the CAD plug-in LISP runtime (the vlax-curve-* functions and the geometry IntersectWith and
// Offset use), with no DOM and no editor: a curve in AutoLISP units, its points, parameters, distances, derivatives,
// intersections, offsets, length, area and planarity. Each routed function runs in the geom module (rust/src/lisp_curves.rs,
// op 2000 to 2010) once a program hands the module over, and in its ...Ts body until then or if the module traps; the
// values are the same to the bit. The batch forms take many parameters (or points) on one curve in one call.
//
// Curves: a line (parameter = distance from its start, 0 to its length), a polyline (parameter = index of the segment
// plus the fraction along it: 0 to the number of segments, which is the vertex count minus one when open and the vertex
// count when closed), a circle or arc (parameter = angle in radians: an arc runs from its start angle to start plus
// sweep; a circle from 0 to 2 pi). A 3D polyline's z comes along; circles and arcs lie flat at their centre's height.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export type P3 = [number, number, number];

/** A curve in AutoLISP units. */
export type Geo =
  | { readonly kind: "line"; readonly a: P3; readonly b: P3 }
  | { readonly kind: "poly"; readonly pts: readonly P3[]; readonly closed: boolean }
  | { readonly kind: "arc"; readonly c: P3; readonly r: number; readonly t0: number; readonly sweep: number };

const TAU = 2 * Math.PI;
const EPS = 1e-9;

const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: P3, b: P3): P3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: P3, k: number): P3 => [a[0] * k, a[1] * k, a[2] * k];
const dot3 = (a: P3, b: P3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len3 = (a: P3): number => Math.hypot(a[0], a[1], a[2]);
const lerp = (a: P3, b: P3, f: number): P3 => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mod = (x: number, m: number): number => ((x % m) + m) % m;

/** The segments of a polyline as pairs of points, closing one included when closed. */
export function polySegments(pts: readonly P3[], closed: boolean): [P3, P3][] {
  const out: [P3, P3][] = [];
  const n = pts.length;
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) out.push([pts[i] as P3, pts[(i + 1) % n] as P3]);
  return out;
}

/** The segment lengths of a polyline with the running total before each, for distance and parameter. */
function cumulative(pts: readonly P3[], closed: boolean): { segs: [P3, P3][]; cum: number[] } {
  const segs = polySegments(pts, closed);
  const cum: number[] = [0];
  for (const [a, b] of segs) cum.push((cum[cum.length - 1] ?? 0) + len3(sub(b, a)));
  return { segs, cum };
}

/** The curve's start parameter and end parameter. */
export function paramRange(g: Geo): [number, number] {
  switch (g.kind) {
    case "line":
      return [0, len3(sub(g.b, g.a))];
    case "poly":
      return [0, polySegments(g.pts, g.closed).length];
    case "arc":
      return [g.t0, g.t0 + g.sweep];
  }
}

/** The point at a parameter. */
export function pointAtTs(g: Geo, p: number): P3 {
  switch (g.kind) {
    case "line": {
      const L = len3(sub(g.b, g.a));
      if (L < EPS) return [...g.a];
      return add(g.a, mul(sub(g.b, g.a), p / L));
    }
    case "poly": {
      const { segs } = cumulative(g.pts, g.closed);
      if (segs.length === 0) return [...(g.pts[0] ?? [0, 0, 0])];
      const i = Math.min(Math.max(Math.floor(p), 0), segs.length - 1);
      const f = p - i;
      const [a, b] = segs[i] as [P3, P3];
      return lerp(a, b, f);
    }
    case "arc":
      return [g.c[0] + g.r * Math.cos(p), g.c[1] + g.r * Math.sin(p), g.c[2]];
  }
}

/** The distance along the curve from its start to a parameter. */
export function distAtParamTs(g: Geo, p: number): number {
  switch (g.kind) {
    case "line":
      return p;
    case "poly": {
      const { cum, segs } = cumulative(g.pts, g.closed);
      const i = Math.min(Math.max(Math.floor(p), 0), Math.max(segs.length - 1, 0));
      const [a, b] = segs[i] ?? [[0, 0, 0], [0, 0, 0]];
      const f = p - i;
      return (cum[i] ?? 0) + f * len3(sub(b, a));
    }
    case "arc":
      return g.r * (p - g.t0);
  }
}

/** The parameter at a distance along the curve from its start. */
export function paramAtDistTs(g: Geo, d: number): number {
  switch (g.kind) {
    case "line":
      return d;
    case "poly": {
      const { cum, segs } = cumulative(g.pts, g.closed);
      for (let i = 0; i < segs.length; i++) {
        const len = (cum[i + 1] ?? 0) - (cum[i] ?? 0);
        if (d <= (cum[i + 1] ?? 0) + EPS || i === segs.length - 1) {
          return i + (len > EPS ? (d - (cum[i] ?? 0)) / len : 0);
        }
      }
      return 0;
    }
    case "arc":
      return g.t0 + d / g.r;
  }
}

/** The parameter of the point on the curve nearest to q. Unless `extend`, it stays within the curve's range. */
export function closestParamTs(g: Geo, q: P3, extend: boolean): number {
  switch (g.kind) {
    case "line": {
      const L = len3(sub(g.b, g.a));
      if (L < EPS) return 0;
      const t = dot3(sub(q, g.a), sub(g.b, g.a)) / L;
      return extend ? t : Math.min(Math.max(t, 0), L);
    }
    case "poly": {
      const { segs } = cumulative(g.pts, g.closed);
      let best = 0;
      let bestD = Infinity;
      segs.forEach(([a, b], i) => {
        const v = sub(b, a);
        const vv = dot3(v, v);
        const f = vv < EPS ? 0 : Math.min(Math.max(dot3(sub(q, a), v) / vv, 0), 1);
        const d = len3(sub(q, lerp(a, b, f)));
        if (d < bestD - EPS) {
          bestD = d;
          best = i + f;
        }
      });
      return best;
    }
    case "arc": {
      const th = Math.atan2(q[1] - g.c[1], q[0] - g.c[0]);
      const rel = mod(th - g.t0, TAU);
      if (rel <= g.sweep + EPS) return g.t0 + rel;
      // outside the arc: the nearer end
      const toEnd = rel - g.sweep;
      const toStart = TAU - rel;
      return toEnd <= toStart ? g.t0 + g.sweep : g.t0;
    }
  }
}

export function geoLengthTs(g: Geo): number {
  switch (g.kind) {
    case "line":
      return len3(sub(g.b, g.a));
    case "poly":
      return cumulative(g.pts, g.closed).cum.at(-1) ?? 0;
    case "arc":
      return g.r * g.sweep;
  }
}

/** The area of a closed curve (plan shoelace for polylines); 0 for an open one. */
export function geoAreaTs(g: Geo): number {
  switch (g.kind) {
    case "line":
      return 0;
    case "poly": {
      if (!g.closed) return 0;
      let s = 0;
      const n = g.pts.length;
      for (let i = 0; i < n; i++) {
        const p = g.pts[i] as P3;
        const q = g.pts[(i + 1) % n] as P3;
        s += p[0] * q[1] - q[0] * p[1];
      }
      return Math.abs(s) / 2;
    }
    case "arc":
      return g.sweep >= TAU - EPS ? Math.PI * g.r * g.r : 0;
  }
}

export function geoClosed(g: Geo): boolean {
  if (g.kind === "poly") return g.closed;
  if (g.kind === "arc") return g.sweep >= TAU - EPS;
  return false;
}

export function geoPeriodic(g: Geo): boolean {
  return (g.kind === "arc" && g.sweep >= TAU - EPS) || (g.kind === "poly" && g.closed);
}

/** Whether every point lies on one plane. */
export function geoPlanarTs(g: Geo): boolean {
  if (g.kind === "line" || g.kind === "arc") return true;
  const pts = g.pts;
  if (pts.length < 4) return true;
  const a = pts[0] as P3;
  let n: P3 | null = null;
  for (let i = 1; i < pts.length && !n; i++) {
    for (let j = i + 1; j < pts.length && !n; j++) {
      const c = cross(sub(pts[i] as P3, a), sub(pts[j] as P3, a));
      if (len3(c) > EPS) n = c;
    }
  }
  if (!n) return true;
  return pts.every((p) => Math.abs(dot3(n as P3, sub(p, a))) < 1e-7 * Math.max(1, len3(n as P3)));
}

/** The first derivative with respect to the parameter. */
export function firstDerivTs(g: Geo, p: number): P3 {
  switch (g.kind) {
    case "line": {
      const L = len3(sub(g.b, g.a));
      return L < EPS ? [0, 0, 0] : mul(sub(g.b, g.a), 1 / L);
    }
    case "poly": {
      const { segs } = cumulative(g.pts, g.closed);
      if (segs.length === 0) return [0, 0, 0];
      const i = Math.min(Math.max(Math.floor(p), 0), segs.length - 1);
      const [a, b] = segs[i] as [P3, P3];
      return sub(b, a);
    }
    case "arc":
      return [-g.r * Math.sin(p), g.r * Math.cos(p), 0];
  }
}

/** The second derivative with respect to the parameter: zero for straight pieces. */
export function secondDerivTs(g: Geo, p: number): P3 {
  if (g.kind === "arc") return [-g.r * Math.cos(p), -g.r * Math.sin(p), 0];
  return [0, 0, 0];
}

/** The start and end points of the curve. */
export function endsOf(g: Geo): [P3, P3] {
  const [p0, p1] = paramRange(g);
  if (g.kind === "poly") {
    const first = g.pts[0] ?? [0, 0, 0];
    const last = g.closed ? first : (g.pts[g.pts.length - 1] ?? [0, 0, 0]);
    return [[...first], [...last]];
  }
  return [pointAtTs(g, p0), pointAtTs(g, p1)];
}

// ---- intersections -------------------------------------------------------------------------------

/** A piece of a curve for intersecting: a straight piece (its ends, and whether it extends beyond them) or an arc. */
type Piece = { readonly kind: "seg"; readonly a: P3; readonly b: P3; readonly ext: boolean } | { readonly kind: "arc"; readonly c: P3; readonly r: number; readonly t0: number; readonly sweep: number };

/** The pieces of a curve; `extend` applies to a line, and to a polyline's first and last segments. */
function piecesOf(g: Geo, extend: boolean): Piece[] {
  if (g.kind === "line") return [{ kind: "seg", a: g.a, b: g.b, ext: extend }];
  if (g.kind === "arc") return [{ kind: "arc", c: g.c, r: g.r, t0: g.t0, sweep: g.sweep }];
  const segs = polySegments(g.pts, g.closed);
  return segs.map(([a, b], i) => ({ kind: "seg" as const, a, b, ext: extend && !g.closed && (i === 0 || i === segs.length - 1) }));
}

function inArc(th: number, t0: number, sweep: number): boolean {
  return mod(th - t0, TAU) <= sweep + 1e-7;
}

/** Points where a straight piece meets an arc piece (or another straight piece). */
function meet(p: Piece, q: Piece): P3[] {
  if (p.kind === "seg" && q.kind === "seg") {
    const d1: [number, number] = [p.b[0] - p.a[0], p.b[1] - p.a[1]];
    const d2: [number, number] = [q.b[0] - q.a[0], q.b[1] - q.a[1]];
    const den = d1[0] * d2[1] - d1[1] * d2[0];
    if (Math.abs(den) < EPS) return [];
    const w: [number, number] = [q.a[0] - p.a[0], q.a[1] - p.a[1]];
    const t = (w[0] * d2[1] - w[1] * d2[0]) / den;
    const s = (w[0] * d1[1] - w[1] * d1[0]) / den;
    if (!p.ext && (t < -EPS || t > 1 + EPS)) return [];
    if (!q.ext && (s < -EPS || s > 1 + EPS)) return [];
    return [lerp(p.a, p.b, t)];
  }
  if (p.kind === "arc" && q.kind === "arc") return circleCircle(p, q);
  const seg = p.kind === "seg" ? p : (q as Extract<Piece, { kind: "seg" }>);
  const arc = (p.kind === "arc" ? p : q) as Extract<Piece, { kind: "arc" }>;
  // |a + t d - c|^2 = r^2
  const d: [number, number] = [seg.b[0] - seg.a[0], seg.b[1] - seg.a[1]];
  const f: [number, number] = [seg.a[0] - arc.c[0], seg.a[1] - arc.c[1]];
  const A = d[0] * d[0] + d[1] * d[1];
  if (A < EPS) return [];
  const B = 2 * (f[0] * d[0] + f[1] * d[1]);
  const C = f[0] * f[0] + f[1] * f[1] - arc.r * arc.r;
  const disc = B * B - 4 * A * C;
  if (disc < -EPS) return [];
  const root = Math.sqrt(Math.max(disc, 0));
  const out: P3[] = [];
  for (const t of [(-B - root) / (2 * A), (-B + root) / (2 * A)]) {
    if (!seg.ext && (t < -EPS || t > 1 + EPS)) continue;
    const x = seg.a[0] + t * d[0];
    const y = seg.a[1] + t * d[1];
    if (!inArc(Math.atan2(y - arc.c[1], x - arc.c[0]), arc.t0, arc.sweep)) continue;
    out.push(lerp(seg.a, seg.b, t));
    if (disc < EPS) break;
  }
  return out;
}

function circleCircle(p: Extract<Piece, { kind: "arc" }>, q: Extract<Piece, { kind: "arc" }>): P3[] {
  const dx = q.c[0] - p.c[0];
  const dy = q.c[1] - p.c[1];
  const d = Math.hypot(dx, dy);
  if (d < EPS || d > p.r + q.r + EPS || d < Math.abs(p.r - q.r) - EPS) return [];
  const a = (p.r * p.r - q.r * q.r + d * d) / (2 * d);
  const h2 = p.r * p.r - a * a;
  const h = Math.sqrt(Math.max(h2, 0));
  const mx = p.c[0] + (a * dx) / d;
  const my = p.c[1] + (a * dy) / d;
  const out: P3[] = [];
  for (const sgn of h < EPS ? [0] : [1, -1]) {
    const x = mx - (sgn * h * dy) / d;
    const y = my + (sgn * h * dx) / d;
    if (!inArc(Math.atan2(y - p.c[1], x - p.c[0]), p.t0, p.sweep)) continue;
    if (!inArc(Math.atan2(y - q.c[1], x - q.c[0]), q.t0, q.sweep)) continue;
    out.push([x, y, p.c[2]]);
  }
  return out;
}

/**
 * Where two curves meet, in AutoLISP units. `extendThis` and `extendOther` let a straight piece run past its
 * ends (AutoCAD's acExtendThisEntity and acExtendOtherEntity).
 */
export function intersectionsTs(a: Geo, b: Geo, extendThis: boolean, extendOther: boolean): P3[] {
  const out: P3[] = [];
  for (const p of piecesOf(a, extendThis)) {
    for (const q of piecesOf(b, extendOther)) {
      for (const x of meet(p, q)) {
        if (!out.some((y) => len3(sub(x, y)) < 1e-9)) out.push(x);
      }
    }
  }
  return out;
}

// ---- offsets -------------------------------------------------------------------------------------

/** The curve moved to the left of its direction by d (for a circle or arc: its radius grows by d). Null when no curve results. */
export function offsetGeoTs(g: Geo, d: number): Geo | null {
  switch (g.kind) {
    case "line": {
      const L = len3(sub(g.b, g.a));
      if (L < EPS) return null;
      const nrm: P3 = [-(g.b[1] - g.a[1]) / L, (g.b[0] - g.a[0]) / L, 0];
      return { kind: "line", a: add(g.a, mul(nrm, d)), b: add(g.b, mul(nrm, d)) };
    }
    case "arc": {
      const r = g.r + d;
      if (r <= EPS) return null;
      return { kind: "arc", c: g.c, r, t0: g.t0, sweep: g.sweep };
    }
    case "poly": {
      const segs = polySegments(g.pts, g.closed);
      if (segs.length === 0) return null;
      const lines = segs.map(([a, b]) => {
        const L = len3(sub(b, a)) || 1;
        const nrm: P3 = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L, 0];
        return { a: add(a, mul(nrm, d)), b: add(b, mul(nrm, d)), nrm };
      });
      const n = g.pts.length;
      const pts: P3[] = [];
      const joinAt = (i: number, prev: number, next: number): P3 => {
        const L1 = lines[prev];
        const L2 = lines[next];
        if (!L1 || !L2) return add(g.pts[i] as P3, mul(L1?.nrm ?? L2?.nrm ?? [0, 0, 0], d));
        const r = sub(L1.b, L1.a);
        const s = sub(L2.b, L2.a);
        const den = r[0] * s[1] - r[1] * s[0];
        if (Math.abs(den) < EPS) return add(g.pts[i] as P3, mul(L1.nrm, d));
        const w = sub(L2.a, L1.a);
        const t = (w[0] * s[1] - w[1] * s[0]) / den;
        return lerp(L1.a, L1.b, t);
      };
      if (!g.closed) {
        pts.push(lines[0]?.a ?? [0, 0, 0]);
        for (let i = 1; i < n - 1; i++) pts.push(joinAt(i, i - 1, i));
        pts.push(lines[lines.length - 1]?.b ?? [0, 0, 0]);
      } else {
        for (let i = 0; i < n; i++) pts.push(joinAt(i, (i - 1 + n) % n, i));
      }
      return { kind: "poly", pts, closed: g.closed };
    }
  }
}

// ---- the module's form: a Float64Array per curve, triples per point ------------------------------

/** A curve as the module reads it: [0, a, b] a line; [1, closed, n, points] a polyline; [2, c, r, t0, sweep] an arc. */
export function encodeGeo(g: Geo): Float64Array {
  switch (g.kind) {
    case "line":
      return Float64Array.of(0, g.a[0], g.a[1], g.a[2], g.b[0], g.b[1], g.b[2]);
    case "poly": {
      const out = new Float64Array(3 + 3 * g.pts.length);
      out[0] = 1;
      out[1] = g.closed ? 1 : 0;
      out[2] = g.pts.length;
      g.pts.forEach((p, i) => out.set(p, 3 + 3 * i));
      return out;
    }
    case "arc":
      return Float64Array.of(2, g.c[0], g.c[1], g.c[2], g.r, g.t0, g.sweep);
  }
}

/** The curve the module gave back (the inverse of encodeGeo). */
function decodeGeo(f: Float64Array): Geo {
  if (f[0] === 0) return { kind: "line", a: [f[1] ?? 0, f[2] ?? 0, f[3] ?? 0], b: [f[4] ?? 0, f[5] ?? 0, f[6] ?? 0] };
  if (f[0] === 1) {
    const n = f[2] ?? 0;
    const pts: P3[] = [];
    for (let i = 0; i < n; i++) pts.push([f[3 + 3 * i] ?? 0, f[4 + 3 * i] ?? 0, f[5 + 3 * i] ?? 0]);
    return { kind: "poly", pts, closed: f[1] === 1 };
  }
  return { kind: "arc", c: [f[1] ?? 0, f[2] ?? 0, f[3] ?? 0], r: f[4] ?? 0, t0: f[5] ?? 0, sweep: f[6] ?? 0 };
}

/** Triples out of the module's flat answer. */
function triples(f: Float64Array): P3[] {
  const out: P3[] = [];
  for (let i = 0; i + 2 < f.length; i += 3) out.push([f[i] ?? 0, f[i + 1] ?? 0, f[i + 2] ?? 0]);
  return out;
}

// ---- routed functions: the module when handed over (ops 2000 to 2010), the ...Ts bodies otherwise ----

/** The points at many parameters on one curve (op 2000). */
export function pointsAt(g: Geo, ps: readonly number[]): P3[] {
  const out = wasm.call(2000, [encodeGeo(g), Float64Array.from(ps)]);
  return out === NO_WASM ? ps.map((p) => pointAtTs(g, p)) : triples(out as Float64Array);
}
export function pointAt(g: Geo, p: number): P3 {
  return pointsAt(g, [p])[0] as P3;
}

/** The distances from the start at many parameters (op 2001). */
export function distsAtParams(g: Geo, ps: readonly number[]): number[] {
  const out = wasm.call(2001, [encodeGeo(g), Float64Array.from(ps)]);
  return out === NO_WASM ? ps.map((p) => distAtParamTs(g, p)) : Array.from(out as Float64Array);
}
export function distAtParam(g: Geo, p: number): number {
  return distsAtParams(g, [p])[0] ?? 0;
}

/** The parameters at many distances from the start (op 2002). */
export function paramsAtDists(g: Geo, ds: readonly number[]): number[] {
  const out = wasm.call(2002, [encodeGeo(g), Float64Array.from(ds)]);
  return out === NO_WASM ? ds.map((d) => paramAtDistTs(g, d)) : Array.from(out as Float64Array);
}
export function paramAtDist(g: Geo, d: number): number {
  return paramsAtDists(g, [d])[0] ?? 0;
}

/** The parameters nearest many points (op 2003). */
export function closestParams(g: Geo, qs: readonly P3[], extend: boolean): number[] {
  const flat = Float64Array.from(qs.flat());
  const out = wasm.call(2003, [encodeGeo(g), flat, Float64Array.of(extend ? 1 : 0)]);
  return out === NO_WASM ? qs.map((q) => closestParamTs(g, q, extend)) : Array.from(out as Float64Array);
}
export function closestParam(g: Geo, q: P3, extend: boolean): number {
  return closestParams(g, [q], extend)[0] ?? 0;
}

/** The first derivatives at many parameters (op 2004). */
export function firstDerivs(g: Geo, ps: readonly number[]): P3[] {
  const out = wasm.call(2004, [encodeGeo(g), Float64Array.from(ps)]);
  return out === NO_WASM ? ps.map((p) => firstDerivTs(g, p)) : triples(out as Float64Array);
}
export function firstDeriv(g: Geo, p: number): P3 {
  return firstDerivs(g, [p])[0] as P3;
}

/** The second derivatives at many parameters (op 2005). */
export function secondDerivs(g: Geo, ps: readonly number[]): P3[] {
  const out = wasm.call(2005, [encodeGeo(g), Float64Array.from(ps)]);
  return out === NO_WASM ? ps.map((p) => secondDerivTs(g, p)) : triples(out as Float64Array);
}
export function secondDeriv(g: Geo, p: number): P3 {
  return secondDerivs(g, [p])[0] as P3;
}

/** Where two curves meet (op 2006). */
export function intersections(a: Geo, b: Geo, extendThis: boolean, extendOther: boolean): P3[] {
  const out = wasm.call(2006, [encodeGeo(a), encodeGeo(b), Float64Array.of(extendThis ? 1 : 0, extendOther ? 1 : 0)]);
  return out === NO_WASM ? intersectionsTs(a, b, extendThis, extendOther) : triples(out as Float64Array);
}

/** The offset curve, or null when none results (op 2007). */
export function offsetGeo(g: Geo, d: number): Geo | null {
  const out = wasm.call(2007, [encodeGeo(g), Float64Array.of(d)]);
  if (out === NO_WASM) return offsetGeoTs(g, d);
  const f = out as Float64Array;
  return f.length === 0 ? null : decodeGeo(f);
}

/** The length of the curve (op 2008). */
export function geoLength(g: Geo): number {
  const out = wasm.call(2008, [encodeGeo(g)]);
  return out === NO_WASM ? geoLengthTs(g) : (out as number);
}

/** The area of a closed curve (op 2009). */
export function geoArea(g: Geo): number {
  const out = wasm.call(2009, [encodeGeo(g)]);
  return out === NO_WASM ? geoAreaTs(g) : (out as number);
}

/** Whether every point lies on one plane (op 2010). */
export function geoPlanar(g: Geo): boolean {
  const out = wasm.call(2010, [encodeGeo(g)]);
  return out === NO_WASM ? geoPlanarTs(g) : (out as boolean);
}
