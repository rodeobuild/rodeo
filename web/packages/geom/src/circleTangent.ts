// Circles tangent to given objects, as Circle's tangent modes have them: tangent to two objects with a radius, or to
// three objects with none. An object is a line segment (tangent on its extent), or a circle or arc (tangent on its
// sweep). Every solution is found: a circle tangent to a line lies on one of its two offsets, and one tangent to a
// circle at distance R + r or |R - r| from its centre, and the solutions are where those curves meet. Each comes with
// its tangent points, and the solutions are ranked by how near the picked points are to their tangent points. Pure:
// no DOM, no store. Lengths are in document units, angles in radians.

import type { Pt } from "@rodeo.build/vwx";

/**
 * A line segment from a to b, tangent on its extent. With `extend`, the line runs on past its ends, so a circle may
 * touch it beyond them.
 */
export interface TangentLine {
  readonly kind: "line";
  readonly a: Pt;
  readonly b: Pt;
  readonly extend?: boolean;
}

/** A circle or an arc of it: centre c, radius r, and its sweep from `start` (radians, ccw) by `sweep`; no sweep is a full circle. */
export interface TangentCircle {
  readonly kind: "circle";
  readonly c: Pt;
  readonly r: number;
  readonly start?: number;
  readonly sweep?: number;
}

export type TangentObject = TangentLine | TangentCircle;

/** A circle tangent to the objects: its centre, radius, and the point of tangency on each object (in order). */
export interface TangentSolution {
  readonly c: Pt;
  readonly r: number;
  readonly tangents: readonly Pt[];
}

/** Relative tolerance on distances: a tangency this close holds. */
const TOL = 1e-9;
const TURN = 2 * Math.PI;

/** Solutions for a circle of radius `radius` tangent to two objects, nearest the picks first. */
export function tangentTwoRadius(objs: readonly [TangentObject, TangentObject], radius: number, picks: readonly [Pt, Pt]): TangentSolution[] {
  if (!(radius > 0) || !Number.isFinite(radius)) return [];
  const out: TangentSolution[] = [];
  for (const s1 of [1, -1]) {
    for (const s2 of [1, -1]) {
      for (const c of candidatesTwo(objs, radius, [s1, s2])) addSolution(out, objs, c, radius);
    }
  }
  return ranked(out, picks);
}

/** Solutions for a circle tangent to three objects, nearest the picks first. */
export function tangentThree(objs: readonly [TangentObject, TangentObject, TangentObject], picks: readonly [Pt, Pt, Pt]): TangentSolution[] {
  const out: TangentSolution[] = [];
  const signs = [1, -1];
  for (const s0 of signs) for (const s1 of signs) for (const s2 of signs) {
    for (const sol of solveThree(objs, [s0, s1, s2])) addSolution(out, objs, sol.c, sol.r);
  }
  return ranked(out, picks);
}

// ---- the candidate centres ----

interface Row {
  // a.x * x + a.y * y + a.r * r = h   (r is used only for the three-object case)
  readonly ax: number;
  readonly ay: number;
  readonly ar: number;
  readonly h: number;
}

/** A circle eq: |c - centre|^2 = rho^2, with rho = R + s r. */
interface Quad {
  readonly centre: Pt;
  readonly rho: number;
}

/** Centres for two objects with the radius known: the lines and circle differences are linear, one circle quadratic. */
function candidatesTwo(objs: readonly [TangentObject, TangentObject], r: number, signs: readonly [number, number]): Pt[] {
  const rows: Row[] = [];
  const quads: Quad[] = [];
  objs.forEach((o, i) => {
    const s = signs[i]!;
    if (o.kind === "line") {
      const n = normalOf(o);
      if (!n) return;
      // n . c = d + s r, with d = n . a
      rows.push({ ax: n.x, ay: n.y, ar: 0, h: n.x * o.a.x + n.y * o.a.y + s * r });
    } else {
      quads.push({ centre: o.c, rho: o.r + s * r });
    }
  });
  if (rows.length === 0 && quads.length === 2) {
    // two circles: their difference is linear in c
    const [q1, q2] = quads as [Quad, Quad];
    rows.push(diffRow(q1, q2));
  }
  return solveRowsQuads(rows, quads.length > 0 ? quads[quads.length - 1]! : null);
}

/** Centres for three objects: lines and circle differences give linear rows in (c, r), a circle a quadratic. */
function solveThree(objs: readonly [TangentObject, TangentObject, TangentObject], signs: readonly number[]): { c: Pt; r: number }[] {
  const rows: Row[] = [];
  const circles: { centre: Pt; R: number; s: number }[] = [];
  objs.forEach((o, i) => {
    const s = signs[i]!;
    if (o.kind === "line") {
      const n = normalOf(o);
      if (!n) return;
      // n . c - s r = n . a
      rows.push({ ax: n.x, ay: n.y, ar: -s, h: n.x * o.a.x + n.y * o.a.y });
    } else {
      circles.push({ centre: o.c, R: o.r, s });
    }
  });
  for (let k = 1; k < circles.length; k++) {
    const c1 = circles[0]!;
    const ck = circles[k]!;
    // |c - c1|^2 - (R1 + s1 r)^2 = |c - ck|^2 - (Rk + sk r)^2, linear in c and r
    const ax = 2 * (ck.centre.x - c1.centre.x);
    const ay = 2 * (ck.centre.y - c1.centre.y);
    const ar = -2 * (c1.R * c1.s - ck.R * ck.s);
    const h = ck.centre.x ** 2 + ck.centre.y ** 2 - (c1.centre.x ** 2 + c1.centre.y ** 2) + c1.R ** 2 - ck.R ** 2;
    rows.push({ ax, ay, ar, h });
  }
  if (rows.length >= 3) {
    const sol = solve3(rows[0]!, rows[1]!, rows[2]!);
    return sol && sol.r > 0 ? [{ c: { x: sol.x, y: sol.y }, r: sol.r }] : [];
  }
  if (circles.length === 0) return [];
  const base = circles[0]!;
  // with two rows, the centre is affine in r; the base circle's equation is then quadratic in r
  const pair = bestPair(rows);
  if (!pair) return [];
  const [p, q] = pair;
  const det = p.ax * q.ay - p.ay * q.ax;
  // [ax ay][x y]^T = [h - ar r]: x = x0 + x1 r, y = y0 + y1 r
  const x0 = (p.h * q.ay - q.h * p.ay) / det;
  const x1 = -(p.ar * q.ay - q.ar * p.ay) / det;
  const y0 = (p.ax * q.h - q.ax * p.h) / det;
  const y1 = -(p.ax * q.ar - q.ax * p.ar) / det;
  // (x0 + x1 r - X)^2 + (y0 + y1 r - Y)^2 = (R + s r)^2
  const dx = x0 - base.centre.x;
  const dy = y0 - base.centre.y;
  const R = base.R;
  const s = base.s;
  const A = x1 * x1 + y1 * y1 - 1;
  const B = 2 * (dx * x1 + dy * y1) - 2 * R * s;
  const C = dx * dx + dy * dy - R * R;
  const out: { c: Pt; r: number }[] = [];
  for (const r of quadraticRoots(A, B, C)) {
    if (r > 0) out.push({ c: { x: x0 + x1 * r, y: y0 + y1 * r }, r });
  }
  return out;
}

/** Centres for a radius known: the linear rows give a point or a line, the quadratic meets it. */
function solveRowsQuads(rows: readonly Row[], quad: Quad | null): Pt[] {
  if (rows.length >= 2) {
    const pair = bestPair(rows);
    if (!pair) return [];
    const [p, q] = pair;
    const det = p.ax * q.ay - p.ay * q.ax;
    const c = { x: (p.h * q.ay - q.h * p.ay) / det, y: (p.ax * q.h - q.ax * p.h) / det };
    return quad === null || Math.abs(dist(c, quad.centre) - Math.abs(quad.rho)) <= TOL * scaleOf(c, quad) ? [c] : [];
  }
  if (rows.length === 1 && quad) {
    // a line n.c = h and the circle: c = p0 + t u
    const row = rows[0]!;
    const len2 = row.ax * row.ax + row.ay * row.ay;
    if (!(len2 > 0)) return [];
    const p0 = { x: (row.ax * row.h) / len2, y: (row.ay * row.h) / len2 };
    const u = { x: -row.ay / Math.sqrt(len2), y: row.ax / Math.sqrt(len2) };
    const ex = p0.x - quad.centre.x;
    const ey = p0.y - quad.centre.y;
    const out: Pt[] = [];
    for (const t of quadraticRoots(1, 2 * (u.x * ex + u.y * ey), ex * ex + ey * ey - quad.rho * quad.rho)) {
      out.push({ x: p0.x + u.x * t, y: p0.y + u.y * t });
    }
    return out;
  }
  return [];
}

// ---- validation and ranking ----

/** Adds the solution for centre c and radius r if its tangent points lie on the objects' extents. */
function addSolution(out: TangentSolution[], objs: readonly TangentObject[], c: Pt, r: number): void {
  if (!(r > 0) || !Number.isFinite(c.x) || !Number.isFinite(c.y)) return;
  const tangents: Pt[] = [];
  for (const o of objs) {
    const t = tangentOn(o, c, r);
    if (!t) return;
    tangents.push(t);
  }
  if (out.some((s) => Math.hypot(s.c.x - c.x, s.c.y - c.y) <= 1e-9 * Math.max(1, r) && Math.abs(s.r - r) <= 1e-9 * Math.max(1, r))) return;
  out.push({ c, r, tangents });
}

/** The point where a circle of centre c and radius r touches o, when that point lies on o's extent; else null. */
function tangentOn(o: TangentObject, c: Pt, r: number): Pt | null {
  if (o.kind === "line") {
    const n = normalOf(o);
    if (!n) return null;
    const signed = n.x * (c.x - o.a.x) + n.y * (c.y - o.a.y);
    if (Math.abs(Math.abs(signed) - r) > TOL * Math.max(1, r)) return null;
    const foot = { x: c.x - signed * n.x, y: c.y - signed * n.y };
    const len2 = (o.b.x - o.a.x) ** 2 + (o.b.y - o.a.y) ** 2;
    const t = ((foot.x - o.a.x) * (o.b.x - o.a.x) + (foot.y - o.a.y) * (o.b.y - o.a.y)) / len2;
    return o.extend || (t >= -TOL && t <= 1 + TOL) ? foot : null;
  }
  const d = Math.hypot(c.x - o.c.x, c.y - o.c.y);
  if (!(d > 0)) return null;
  if (Math.abs(d - (o.r + r)) > TOL * Math.max(1, d) && Math.abs(d - Math.abs(o.r - r)) > TOL * Math.max(1, d)) return null;
  const u = { x: (c.x - o.c.x) / d, y: (c.y - o.c.y) / d };
  const t = { x: o.c.x + u.x * o.r, y: o.c.y + u.y * o.r };
  if (o.sweep !== undefined && !onSweep(o, Math.atan2(u.y, u.x))) return null;
  return t;
}

/** Whether angle theta lies on the arc's sweep (a full circle takes every angle). */
function onSweep(o: TangentCircle, theta: number): boolean {
  const sweep = o.sweep ?? TURN;
  if (Math.abs(sweep) >= TURN) return true;
  const start = o.start ?? 0;
  const rel = sweep >= 0 ? mod(theta - start, TURN) : mod(start - theta, TURN);
  return rel <= Math.abs(sweep) + TOL;
}

/** The solutions nearest the picks first: by the sum of the distances from each pick to its tangent point. */
function ranked(sols: TangentSolution[], picks: readonly Pt[]): TangentSolution[] {
  const cost = (s: TangentSolution): number => s.tangents.reduce((sum, t, i) => sum + Math.hypot(t.x - picks[i]!.x, t.y - picks[i]!.y), 0);
  return sols.map((s) => ({ s, k: cost(s) })).sort((a, b) => a.k - b.k).map((x) => x.s);
}

// ---- small algebra ----

/** The unit normal of a line segment, or null for a degenerate one. */
function normalOf(o: TangentLine): Pt | null {
  const dx = o.b.x - o.a.x;
  const dy = o.b.y - o.a.y;
  const len = Math.hypot(dx, dy);
  if (!(len > 0)) return null;
  return { x: -dy / len, y: dx / len };
}

/** The linear row of two circles' difference, with the radius known (rho = R + s r is folded into the right side). */
function diffRow(q1: Quad, q2: Quad): Row {
  const ax = 2 * (q2.centre.x - q1.centre.x);
  const ay = 2 * (q2.centre.y - q1.centre.y);
  const h = q2.centre.x ** 2 + q2.centre.y ** 2 - (q1.centre.x ** 2 + q1.centre.y ** 2) + q1.rho ** 2 - q2.rho ** 2;
  return { ax, ay, ar: 0, h };
}

/** The pair of rows with the largest 2 by 2 determinant, or null when all are parallel. */
function bestPair(rows: readonly Row[]): [Row, Row] | null {
  let best: [Row, Row] | null = null;
  let bestDet = 0;
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const det = Math.abs(rows[i]!.ax * rows[j]!.ay - rows[i]!.ay * rows[j]!.ax);
      if (det > bestDet) {
        bestDet = det;
        best = [rows[i]!, rows[j]!];
      }
    }
  }
  return bestDet > 1e-12 ? best : null;
}

/** Cramer's rule for three rows in (x, y, r). */
function solve3(p: Row, q: Row, s: Row): { x: number; y: number; r: number } | null {
  const det3 = (a: number[][]): number =>
    a[0]![0]! * (a[1]![1]! * a[2]![2]! - a[1]![2]! * a[2]![1]!) -
    a[0]![1]! * (a[1]![0]! * a[2]![2]! - a[1]![2]! * a[2]![0]!) +
    a[0]![2]! * (a[1]![0]! * a[2]![1]! - a[1]![1]! * a[2]![0]!);
  const M = [
    [p.ax, p.ay, p.ar],
    [q.ax, q.ay, q.ar],
    [s.ax, s.ay, s.ar],
  ];
  const h = [p.h, q.h, s.h];
  const D = det3(M);
  if (!(Math.abs(D) > 1e-12)) return null;
  const col = (k: number): number => {
    const N = M.map((row, i) => row.map((v, j) => (j === k ? h[i]! : v)));
    return det3(N) / D;
  };
  return { x: col(0), y: col(1), r: col(2) };
}

/** The real roots of a t^2 + b t + c = 0 (a double root once), in increasing order. */
function quadraticRoots(a: number, b: number, c: number): number[] {
  if (Math.abs(a) < 1e-14 * Math.max(1, Math.abs(b), Math.abs(c))) {
    return Math.abs(b) > 0 ? [-c / b] : [];
  }
  const disc = b * b - 4 * a * c;
  const scale = b * b + Math.abs(4 * a * c);
  if (disc < -1e-12 * scale) return [];
  if (disc <= 1e-12 * scale) return [-b / (2 * a)];
  const q = -0.5 * (b + Math.sign(b || 1) * Math.sqrt(disc));
  const r1 = q / a;
  const r2 = c / q;
  return r1 < r2 ? [r1, r2] : [r2, r1];
}

function dist(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function scaleOf(c: Pt, q: Quad): number {
  return Math.max(1, Math.abs(c.x), Math.abs(c.y), Math.abs(q.rho));
}

function mod(x: number, m: number): number {
  return ((x % m) + m) % m;
}
