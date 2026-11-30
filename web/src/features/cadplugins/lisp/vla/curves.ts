// CURVE GEOMETRY of the vla family: the vlax-curve-* functions, and the geometry that IntersectWith and
// Offset use. Everything here works in AutoLISP units (the drawing's unit, see host.ts): the drawing's
// millimetre geometry is divided by unit(it) when it is read, and the callers multiply back on the way in.
//
// Curves: a line (parameter = distance from its start, 0 to its length), a polyline (parameter = index of
// the segment plus the fraction along it: 0 to the number of segments, which is the vertex count minus one
// when open and the vertex count when closed), a circle or arc (parameter = angle in radians: an arc runs
// from its start angle to start plus sweep; a circle from 0 to 2 pi). A 3D polyline's z comes along;
// circles and arcs lie flat at their centre's height.
//
// Assumptions with no AutoCAD source here (listed in the report): vlax-curve-getArea is 0 for an open curve;
// getClosestPointToProjection works on the plan (x, y) and keeps the curve's own height; the extend flag is
// honoured for lines only (a polyline's first and last segment for IntersectWith).

import type { Ent } from "../../guestDoc.ts";
import type { Interp } from "../eval.ts";
import { needDoc, unit } from "../host.ts";
import { prin1 } from "../printer.ts";
import { Ename, LispError, T, VlaObject, checkArgs, num, pointVal, point as toPoint, type Val } from "../types.ts";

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

/** The segments of a polyline as pairs of points, closing one included when closed. */
export function polySegments(pts: readonly P3[], closed: boolean): [P3, P3][] {
  const out: [P3, P3][] = [];
  const n = pts.length;
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) out.push([pts[i] as P3, pts[(i + 1) % n] as P3]);
  return out;
}

/** Each curve's geometry from a drawing object, in AutoLISP units; null for kinds with no curve (text, points, inserts, ellipses). */
export function geoOfEnt(ent: Ent, k: number): Geo | null {
  const u = (p: readonly number[] | undefined): P3 => [(p?.[0] ?? 0) / k, (p?.[1] ?? 0) / k, (p?.[2] ?? 0) / k];
  switch (ent.kind) {
    case "line":
      return ent.a && ent.b ? { kind: "line", a: u(ent.a), b: u(ent.b) } : null;
    case "circle":
      return ent.center ? { kind: "arc", c: u(ent.center), r: (ent.radius ?? 0) / k, t0: 0, sweep: TAU } : null;
    case "arc": {
      if (!ent.center) return null;
      let t0 = ((ent.start ?? 0) * Math.PI) / 180;
      let sweep = ((ent.sweep ?? 360) * Math.PI) / 180;
      if (sweep < 0) {
        t0 += sweep;
        sweep = -sweep;
      }
      return { kind: "arc", c: u(ent.center), r: (ent.radius ?? 0) / k, t0, sweep };
    }
    case "polyline":
    case "poly3d":
      return { kind: "poly", pts: (ent.points ?? []).map((p) => u(p)), closed: ent.closed ?? false };
    default:
      return null;
  }
}

/** The curve's start parameter and end parameter. */
function paramRange(g: Geo): [number, number] {
  switch (g.kind) {
    case "line":
      return [0, len3(sub(g.b, g.a))];
    case "poly":
      return [0, polySegments(g.pts, g.closed).length];
    case "arc":
      return [g.t0, g.t0 + g.sweep];
  }
}

/** The segment lengths of a polyline with the running total before each, for distance and parameter. */
function cumulative(pts: readonly P3[], closed: boolean): { segs: [P3, P3][]; cum: number[] } {
  const segs = polySegments(pts, closed);
  const cum: number[] = [0];
  for (const [a, b] of segs) cum.push((cum[cum.length - 1] ?? 0) + len3(sub(b, a)));
  return { segs, cum };
}

function totalLength(g: Geo): number {
  switch (g.kind) {
    case "line":
      return len3(sub(g.b, g.a));
    case "poly":
      return cumulative(g.pts, g.closed).cum.at(-1) ?? 0;
    case "arc":
      return g.r * g.sweep;
  }
}

/** The point at a parameter. */
export function pointAt(g: Geo, p: number): P3 {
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
export function distAtParam(g: Geo, p: number): number {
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
export function paramAtDist(g: Geo, d: number): number {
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
export function closestParam(g: Geo, q: P3, extend: boolean): number {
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

function mod(x: number, m: number): number {
  return ((x % m) + m) % m;
}

export function geoLength(g: Geo): number {
  return totalLength(g);
}

/** The area of a closed curve (plan shoelace for polylines); 0 for an open one. */
export function geoArea(g: Geo): number {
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
export function geoPlanar(g: Geo): boolean {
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

function cross(a: P3, b: P3): P3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** The first derivative with respect to the parameter. */
export function firstDeriv(g: Geo, p: number): P3 {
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
export function secondDeriv(g: Geo, p: number): P3 {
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
  return [pointAt(g, p0), pointAt(g, p1)];
}

// ---- intersections -------------------------------------------------------------------------------

/** A piece of a curve for intersecting: a straight piece (its ends, and whether it extends beyond them) or an arc. */
type Piece = { readonly kind: "seg"; readonly a: P3; readonly b: P3; readonly ext: boolean } | { readonly kind: "arc"; readonly c: P3; readonly r: number; readonly t0: number; readonly sweep: number };

/** The pieces of a curve; `extend` applies to a line, and to a polyline's first and last segments. */
export function piecesOf(g: Geo, extend: boolean): Piece[] {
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
export function intersections(a: Geo, b: Geo, extendThis: boolean, extendOther: boolean): P3[] {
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
export function offsetGeo(g: Geo, d: number): Geo | null {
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

// ---- functions -----------------------------------------------------------------------------------

/** The curve of an Ename or a VLA object, as the drawing gives it now. */
export function curveOf(it: Interp, v: Val, fn: string): Geo {
  let id: string | null = null;
  if (v instanceof Ename) id = v.id;
  else if (v instanceof VlaObject && typeof (v.ref as { id?: unknown }).id === "string") id = (v.ref as { id: string }).id;
  if (id === null) throw new LispError(`bad argument type: curve: ${prin1(v)}`);
  const ent = needDoc(it).get(id);
  const g = ent ? geoOfEnt(ent, unit(it)) : null;
  if (g === null) throw new LispError(`${fn}: not a curve`);
  return g;
}

/** A point in AutoLISP units from the program (2 or 3 numbers). */
function lispPoint(v: Val | undefined): P3 {
  const p = toPoint(v ?? null);
  return [p[0], p[1], p[2]];
}

/** The returned point, as AutoLISP gets it. */
function out(p: P3): Val {
  return pointVal(p);
}

export function installCurves(it: Interp): void {
  const def = (name: string, n: number, f: (g: Geo, a: Val[], it: Interp) => Val): void => {
    it.def(name, (a, me) => {
      checkArgs(a, n);
      return f(curveOf(me, a[0] ?? null, name), a, me);
    });
  };
  def("VLAX-CURVE-GETSTARTPOINT", 1, (g) => out(endsOf(g)[0]));
  def("VLAX-CURVE-GETENDPOINT", 1, (g) => out(endsOf(g)[1]));
  def("VLAX-CURVE-GETSTARTPARAM", 1, (g) => paramRange(g)[0]);
  def("VLAX-CURVE-GETENDPARAM", 1, (g) => paramRange(g)[1]);
  def("VLAX-CURVE-ISCLOSED", 1, (g) => (geoClosed(g) ? T : null));
  def("VLAX-CURVE-ISPERIODIC", 1, (g) => (geoPeriodic(g) ? T : null));
  def("VLAX-CURVE-ISPLANAR", 1, (g) => (geoPlanar(g) ? T : null));
  def("VLAX-CURVE-GETAREA", 1, (g) => geoArea(g));
  def("VLAX-CURVE-GETPOINTATPARAM", 2, (g, a) => out(pointAt(g, num(a[1] ?? null))));
  def("VLAX-CURVE-GETPARAMATPOINT", 2, (g, a) => closestParam(g, lispPoint(a[1]), false));
  def("VLAX-CURVE-GETDISTATPARAM", 2, (g, a) => distAtParam(g, num(a[1] ?? null)));
  def("VLAX-CURVE-GETPARAMATDIST", 2, (g, a) => paramAtDist(g, num(a[1] ?? null)));
  def("VLAX-CURVE-GETPOINTATDIST", 2, (g, a) => out(pointAt(g, paramAtDist(g, num(a[1] ?? null)))));
  def("VLAX-CURVE-GETDISTATPOINT", 2, (g, a) => distAtParam(g, closestParam(g, lispPoint(a[1]), false)));
  def("VLAX-CURVE-GETFIRSTDERIV", 2, (g, a) => out(firstDeriv(g, num(a[1] ?? null))));
  def("VLAX-CURVE-GETSECONDDERIV", 2, (g, a) => out(secondDeriv(g, num(a[1] ?? null))));
  it.def("VLAX-CURVE-GETCLOSESTPOINTTO", (a, me) => {
    checkArgs(a, 2, 3);
    const g = curveOf(me, a[0] ?? null, "vlax-curve-getClosestPointTo");
    const ext = a.length === 3 && a[2] !== null;
    return out(pointAt(g, closestParam(g, lispPoint(a[1]), ext)));
  });
  it.def("VLAX-CURVE-GETCLOSESTPOINTTOPROJECTION", (a, me) => {
    checkArgs(a, 2, 4);
    const g = curveOf(me, a[0] ?? null, "vlax-curve-getClosestPointToProjection");
    const q = lispPoint(a[1]);
    const ext = a.length >= 3 && a[2] !== null;
    // the plan (x, y) of the point; the curve keeps its own height
    const flat: P3 = [q[0], q[1], 0];
    const p = pointAt(g, closestParam(g, flat, ext));
    return out(p);
  });
}

/** The geometry of a drawing object by id, in AutoLISP units; null for a kind with no curve. */
export function geoOfId(it: Interp, id: string): Geo | null {
  const ent = needDoc(it).get(id);
  return ent ? geoOfEnt(ent, unit(it)) : null;
}
