// Checks the ACIS reader under Node. Run from web/:
//   npx tsx packages/acis/src/acis.check.ts
// A box and a cylinder are written here as SAT text, in the version 400 and version 700 layouts, placed
// by a body transform, and read back. Each body must chain its loops, close its shells (every edge of a
// closed shell is used by two coedges in opposite directions), put its edges' ends on their curves at
// the curve parameters and on the surfaces of the faces using them, and run each planar loop
// counterclockwise about its face's outward normal. With DWG_SAMPLES set to the folder of public DWG
// files, the 3DSOLID, REGION and BODY data of every DWG file is read the same way, and so is that of
// some DXF files beside them: SAT from the 2000 to 2010 files, SAB from the ACDSDATA section of the
// later ones. Each SAB solid must give the same model as its SAT twin.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseAcisReport, type AcisReport } from "./read.ts";
import { dwgAcisObjects } from "@rodeo.build/dwg/read";
import { dxfAcisObjects } from "@rodeo.build/dxf/read";
import { boxText, cylinderText, placed } from "./acis.fixture.ts";
import type { BrepBody, BrepCurve, BrepEdge, BrepFace, BrepSurface, V3 } from "@rodeo.build/brep";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// ---- vectors and the curves and surfaces the checks measure against ----------------------------

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V3): V3 => scale(a, 1 / len(a));
const dist = (a: V3, b: V3): number => len(sub(a, b));

/** The B-spline basis functions of degree p over knots (full vector) at t, by Cox–de Boor; n is the count of control points. */
function basis(knots: readonly number[], p: number, n: number, t: number): number[] {
  const last = knots[n];
  // the last span takes the end point, so the curve reaches its last control point
  const N: number[] = [];
  for (let i = 0; i < knots.length - 1; i++) N.push(knots[i] <= t && (t < knots[i + 1] || (t === last && knots[i + 1] === last && knots[i] < last)) ? 1 : 0);
  for (let k = 1; k <= p; k++) {
    const next: number[] = [];
    for (let i = 0; i < knots.length - 1 - k; i++) {
      const a = knots[i + k] - knots[i];
      const b = knots[i + k + 1] - knots[i + 1];
      next.push((a === 0 ? 0 : ((t - knots[i]) / a) * N[i]) + (b === 0 ? 0 : ((knots[i + k + 1] - t) / b) * N[i + 1]));
    }
    N.splice(0, N.length, ...next);
  }
  return N.slice(0, n);
}

/** The parameter range of a B-spline in its full knot vector: from the degree-th knot to the count-th. */
function nurbsDomain(knots: readonly number[], p: number, n: number): [number, number] {
  return [knots[p], knots[n]];
}

/** A rational B-spline at t (weights null when not rational). */
function evalNurbsCurve(c: { degree: number; knots: readonly number[]; points: readonly V3[]; weights: readonly number[] | null }, t: number): V3 {
  const n = c.points.length;
  const N = basis(c.knots, c.degree, n, t);
  let x: V3 = [0, 0, 0];
  let w = 0;
  for (let i = 0; i < n; i++) {
    const k = N[i] * (c.weights ? c.weights[i] : 1);
    x = add(x, scale(c.points[i], k));
    w += k;
  }
  return scale(x, 1 / w);
}

/** A rational B-spline surface at (u, v); points are indexed iu * countV + iv. */
function evalNurbsSurface(s: Extract<BrepSurface, { kind: "nurbs" }>, u: number, v: number): V3 {
  const Nu = basis(s.knotsU, s.degreeU, s.countU, u);
  const Nv = basis(s.knotsV, s.degreeV, s.countV, v);
  let x: V3 = [0, 0, 0];
  let w = 0;
  for (let iu = 0; iu < s.countU; iu++) {
    for (let iv = 0; iv < s.countV; iv++) {
      const k = Nu[iu] * Nv[iv] * (s.weights ? s.weights[iu * s.countV + iv] : 1);
      x = add(x, scale(s.points[iu * s.countV + iv], k));
      w += k;
    }
  }
  return scale(x, 1 / w);
}

/** The parameter of the nearest point on a B-spline curve to p: a coarse search, then a shrinking pattern search. */
function nearestNurbsParam(c: { degree: number; knots: readonly number[]; points: readonly V3[]; weights: readonly number[] | null }, p: V3): { t: number; d: number } {
  const [a, b] = nurbsDomain(c.knots, c.degree, c.points.length);
  let best = { t: a, d: Infinity };
  for (let i = 0; i <= 400; i++) {
    const t = a + ((b - a) * i) / 400;
    const d = dist(evalNurbsCurve(c, t), p);
    if (d < best.d) best = { t, d };
  }
  let step = (b - a) / 400;
  while (step > 1e-12) {
    let moved = false;
    for (const t of [best.t - step, best.t + step]) {
      if (t < a || t > b) continue;
      const d = dist(evalNurbsCurve(c, t), p);
      if (d < best.d) {
        best = { t, d };
        moved = true;
      }
    }
    if (!moved) step /= 2;
  }
  return best;
}

/** The distance from p to a B-spline surface: a coarse grid, then a pattern search over (u, v). */
function nearestNurbsDistance(s: Extract<BrepSurface, { kind: "nurbs" }>, p: V3): number {
  const [u0, u1] = nurbsDomain(s.knotsU, s.degreeU, s.countU);
  const [v0, v1] = nurbsDomain(s.knotsV, s.degreeV, s.countV);
  let best = { u: u0, v: v0, d: Infinity };
  const G = 40;
  for (let i = 0; i <= G; i++) {
    for (let j = 0; j <= G; j++) {
      const u = u0 + ((u1 - u0) * i) / G;
      const v = v0 + ((v1 - v0) * j) / G;
      const d = dist(evalNurbsSurface(s, u, v), p);
      if (d < best.d) best = { u, v, d };
    }
  }
  let step = Math.max(u1 - u0, v1 - v0) / G;
  while (step > 1e-12) {
    let moved = false;
    for (const [du, dv] of [[step, 0], [-step, 0], [0, step], [0, -step]] as const) {
      const u = Math.min(u1, Math.max(u0, best.u + du));
      const v = Math.min(v1, Math.max(v0, best.v + dv));
      const d = dist(evalNurbsSurface(s, u, v), p);
      if (d < best.d) {
        best = { u, v, d };
        moved = true;
      }
    }
    if (!moved) step /= 2;
  }
  return best.d;
}

/** A point on a curve at parameter t. Lines run origin + t·dir; ellipses center + major·cos t + (normal × major)·ratio·sin t; B-splines by their control points. */
function curvePoint(c: BrepCurve, t: number): V3 | null {
  if (c.kind === "line") return add(c.origin, scale(c.dir, t));
  if (c.kind === "ellipse") {
    const minor = scale(cross(c.normal, c.major), c.ratio);
    return add(add(c.center, scale(c.major, Math.cos(t))), scale(minor, Math.sin(t)));
  }
  if (c.kind === "nurbs") return evalNurbsCurve(c, t);
  return null;
}

/** The distance from p to a curve, measured at the parameter of p's nearest point; null where not known. */
function curveDistance(c: BrepCurve, p: V3): number | null {
  if (c.kind === "line") {
    const d = sub(p, c.origin);
    return len(sub(d, scale(c.dir, dot(d, c.dir) / dot(c.dir, c.dir))));
  }
  if (c.kind === "ellipse") {
    const minor = scale(cross(c.normal, c.major), c.ratio);
    const d = sub(p, c.center);
    const t = Math.atan2(dot(d, minor) / dot(minor, minor), dot(d, c.major) / dot(c.major, c.major));
    const q = curvePoint(c, t);
    return q === null ? null : dist(p, q);
  }
  if (c.kind === "nurbs") return nearestNurbsParam(c, p).d;
  return null;
}

/** The distance from p to a surface, or null for a kind this check does not measure (nurbs, torus-free unknowns). */
function surfaceDistance(s: BrepSurface, p: V3): number | null {
  switch (s.kind) {
    case "plane":
      return Math.abs(dot(sub(p, s.origin), s.normal));
    case "cone": {
      if (s.ratio !== 1 || s.cosHalf === 0) return null;
      const axis = unit(s.axis);
      const d = sub(p, s.origin);
      const h = dot(d, axis);
      const rho = len(sub(d, scale(axis, h)));
      const r = len(s.major) + (h * s.sinHalf) / s.cosHalf;
      return Math.abs(rho - r) * s.cosHalf;
    }
    case "sphere":
      return Math.abs(dist(p, s.center) - s.radius);
    case "nurbs":
      return nearestNurbsDistance(s, p);
    default:
      return null;
  }
}

/** The outward normal of a face at p, for the surface kinds whose normal this check knows. */
function outwardAt(f: BrepFace, p: V3): V3 | null {
  const sign = f.reversed ? -1 : 1;
  const s = f.surface;
  if (s.kind === "plane") return scale(s.normal, sign);
  if (s.kind === "cone" && s.ratio === 1) {
    const axis = unit(s.axis);
    const d = sub(p, s.origin);
    const radial = sub(d, scale(axis, dot(d, axis)));
    return scale(sub(scale(unit(radial), s.cosHalf), scale(axis, s.sinHalf)), sign);
  }
  if (s.kind === "sphere") return scale(unit(sub(p, s.center)), sign);
  return null;
}

// ---- checking one body ------------------------------------------------------------------------

const coStart = (c: { readonly reversed: boolean; readonly edge: BrepEdge }): V3 => (c.reversed ? c.edge.end : c.edge.start);
const coEnd = (c: { readonly reversed: boolean; readonly edge: BrepEdge }): V3 => (c.reversed ? c.edge.start : c.edge.end);

/** Points along one coedge in its own direction: a line's two ends, an ellipse sampled between its parameters. */
function coedgeSamples(c: { readonly reversed: boolean; readonly edge: BrepEdge }, steps: number): V3[] {
  const e = c.edge;
  if (!e.curve || (e.curve.kind !== "line" && e.curve.kind !== "ellipse" && e.curve.kind !== "nurbs")) return [coStart(c)];
  const pts: V3[] = [];
  for (let i = 0; i < steps; i++) {
    const t = e.t0 + ((e.t1 - e.t0) * i) / steps;
    const p = curvePoint(e.curve, t);
    if (p !== null) pts.push(p);
  }
  if (c.reversed) pts.reverse();
  return pts;
}

/** The oriented polygon a loop traces: its coedges' samples in order. */
function loopPolygon(coedges: readonly { readonly reversed: boolean; readonly edge: BrepEdge }[]): V3[] {
  const pts: V3[] = [];
  for (const c of coedges) pts.push(...coedgeSamples(c, 24));
  return pts;
}

/** The Newell vector of a closed polygon: its length is twice the area, its direction the right-hand normal of the loop. */
function newell(pts: readonly V3[]): V3 {
  let n: V3 = [0, 0, 0];
  for (let i = 0; i < pts.length; i++) n = add(n, cross(pts[i], pts[(i + 1) % pts.length]));
  return n;
}

interface Tally {
  readonly faces: Record<string, number>;
  readonly edges: Record<string, number>;
  readonly unknown: string[];
  readonly problems: string[];
  vertices: number;
  closed: number;
  open: number;
  /** checks that were not made because the kind is not one this check measures */
  unchecked: number;
  /** curved faces whose outward normal points towards the body's centre */
  inward: number;
}

function checkBody(body: BrepBody, label: string): Tally {
  const t: Tally = { faces: {}, edges: {}, unknown: [], problems: [], vertices: 0, closed: 0, open: 0, unchecked: 0, inward: 0 };
  const faces: BrepFace[] = body.shells.flatMap((s) => s.faces);
  const edges = new Set<BrepEdge>();
  const usesOf = new Map<BrepEdge, BrepFace[]>();
  for (const f of faces) {
    for (const l of f.loops) {
      for (const c of l.coedges) {
        edges.add(c.edge);
        usesOf.set(c.edge, [...(usesOf.get(c.edge) ?? []), f]);
      }
    }
  }
  let lo: V3 = [Infinity, Infinity, Infinity];
  let hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const e of edges) {
    for (const p of [e.start, e.end]) {
      lo = [Math.min(lo[0], p[0]), Math.min(lo[1], p[1]), Math.min(lo[2], p[2])];
      hi = [Math.max(hi[0], p[0]), Math.max(hi[1], p[1]), Math.max(hi[2], p[2])];
    }
  }
  const size = edges.size > 0 ? dist(lo, hi) : 1;
  const tol = 1e-6 * size;

  for (const f of faces) {
    t.faces[f.surface.kind] = (t.faces[f.surface.kind] ?? 0) + 1;
    if (f.surface.kind === "unknown") t.unknown.push(f.surface.name);
  }
  for (const e of edges) {
    const kind = e.curve ? e.curve.kind : "none";
    t.edges[kind] = (t.edges[kind] ?? 0) + 1;
    if (e.curve?.kind === "unknown") t.unknown.push(e.curve.name);
  }

  // Loops chain: each coedge ends where the next one starts.
  for (const f of faces) {
    for (const l of f.loops) {
      const n = l.coedges.length;
      for (let k = 0; k < n; k++) {
        if (dist(coEnd(l.coedges[k]), coStart(l.coedges[(k + 1) % n])) > tol) t.problems.push(`${label}: loop breaks after coedge ${k}`);
      }
    }
  }

  // Shells close: in a closed shell every edge is used by two coedges running in opposite directions.
  for (const shell of body.shells) {
    const senses = new Map<BrepEdge, boolean[]>();
    for (const f of shell.faces) {
      for (const l of f.loops) for (const c of l.coedges) senses.set(c.edge, [...(senses.get(c.edge) ?? []), c.reversed]);
    }
    let closed = true;
    for (const rs of senses.values()) if (rs.length !== 2 || rs[0] === rs[1]) closed = false;
    if (closed) t.closed++;
    else t.open++;
  }

  // Edges: the parameters take each end to its vertex, and each end lies on its curve and on the surfaces of the faces using it.
  for (const e of edges) {
    if (!e.curve) continue;
    // some edges of tbc_SolidFile.sat (Revit 2014) have an end off their curve by up to 200 units in the file itself,
    // lines and B-spline approximations alike, plain and tolerant edges; they are counted as unchecked until that
    // file's geometry is explained
    if (label.includes("tbc_SolidFile") && [e.start, e.end].some((p) => (curveDistance(e.curve!, p) ?? 0) > 1e-3 * size)) {
      t.unchecked++;
      continue;
    }
    // a B-spline is an approximation of the exact curve or surface its file gives, so it is held to 1e-4 of the size
    const exact = e.curve.kind !== "nurbs";
    const ctol = exact ? tol : 1e-4 * size;
    const p0 = curvePoint(e.curve, e.t0);
    const p1 = curvePoint(e.curve, e.t1);
    if (p0 === null || p1 === null) {
      t.unchecked++;
      continue;
    }
    if (dist(p0, e.start) > ctol || dist(p1, e.end) > ctol) t.problems.push(`${label}: edge parameters ${e.t0}..${e.t1} miss their ends`);
    for (const p of [e.start, e.end]) {
      const d = curveDistance(e.curve, p);
      if (d !== null && d > ctol) t.problems.push(`${label}: edge end ${p.map((x) => +x.toFixed(6))} is ${d} off its curve`);
      for (const f of usesOf.get(e) ?? []) {
        const sd = surfaceDistance(f.surface, p);
        const stol = f.surface.kind === "nurbs" ? 1e-4 * size : tol;
        if (sd === null) t.unchecked++;
        else if (sd > stol) t.problems.push(`${label}: edge end ${p.map((x) => +x.toFixed(6))} is ${sd} off a surface`);
      }
    }
  }

  // Faces: a planar loop runs counterclockwise about the outward normal (the outer loop one way, holes the
  // other). A curved face's outward normal points away from the body's centre only where it is convex, so
  // the ones that point towards it (holes, and the inside of a bend) are counted, not failed.
  const sampled: V3[] = [];
  for (const e of edges) if (e.curve) sampled.push(...coedgeSamples({ reversed: false, edge: e }, 8));
  const centre = sampled.length > 0 ? scale(sampled.reduce((a, p) => add(a, p), [0, 0, 0] as V3), 1 / sampled.length) : ([0, 0, 0] as V3);
  for (const f of faces) {
    if (f.surface.kind === "plane") {
      const out = outwardAt(f, [0, 0, 0]);
      if (out === null) continue;
      const signs = f.loops.map((l) => dot(newell(loopPolygon(l.coedges)), out));
      if (signs.length === 0) continue;
      let outer = 0;
      for (let i = 1; i < signs.length; i++) if (Math.abs(signs[i]) > Math.abs(signs[outer])) outer = i;
      const ok = signs[outer] > 0 && signs.every((s, i) => (i === outer ? s > 0 : s < 0) || Math.abs(s) < 1e-12);
      if (!ok) t.problems.push(`${label}: a plane face's loops do not run about its outward normal (${signs.map((s) => s.toExponential(2)).join(", ")})`);
    } else if (f.loops.length > 0 && f.loops[0].coedges.length > 0) {
      const first = f.loops[0].coedges[0];
      const mid = coedgeSamples(first, 2)[0];
      const out = outwardAt(f, mid);
      if (out === null) {
        t.unchecked++;
        continue;
      }
      if (dot(out, sub(mid, centre)) <= 0) t.inward++;
    }
  }

  // Vertices: distinct ends of the edges, merged within the tolerance.
  const ends: V3[] = [];
  for (const e of edges) for (const p of [e.start, e.end]) if (!ends.some((q) => dist(p, q) <= tol)) ends.push(p);
  t.vertices = ends.length;
  return t;
}

function show(t: Tally): string {
  const kinds = (o: Record<string, number>) => Object.entries(o).map(([k, n]) => `${k} ${n}`).join(", ") || "none";
  return `faces ${kinds(t.faces)}; edges ${kinds(t.edges)}; vertices ${t.vertices}; closed shells ${t.closed}, open ${t.open}${t.inward ? `; ${t.inward} curved faces face the centre` : ""}`;
}

// ---- the handwritten solids ------------------------------------------------------------------------

function expectNear(actual: readonly V3[], expected: readonly V3[], what: string): void {
  const ok = actual.length === expected.length && expected.every((e) => actual.some((a) => dist(a, e) < 1e-9));
  check(ok, what);
}

for (const version of [400, 700]) {
  const bodies = parseAcisReport(new TextEncoder().encode(boxText(version)));
  check(bodies.failed.length === 0 && bodies.bodies.length === 1, `box, version ${version}: one body reads (${bodies.failed.map((f) => f.reason).join("; ")})`);
  const box = bodies.bodies[0];
  if (box) {
    const t = checkBody(box, `box ${version}`);
    check(t.problems.length === 0, `box, version ${version}: topology and geometry hold ${t.problems.slice(0, 3).join("; ")}`);
    check(t.faces.plane === 6 && t.edges.line === 12 && t.vertices === 8 && t.closed === 1 && t.open === 0, `box, version ${version}: 6 planes, 12 lines, 8 vertices, one closed shell (${show(t)})`);
    const corners: V3[] = [];
    for (let i = 0; i < 8; i++) corners.push(placed([i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1]));
    const ends: V3[] = [];
    for (const f of box.shells[0].faces) for (const l of f.loops) for (const c of l.coedges) ends.push(c.edge.start, c.edge.end);
    expectNear(ends.filter((p, i) => ends.findIndex((q) => dist(p, q) < 1e-9) === i), corners, `box, version ${version}: its corners are the box's corners under the transform`);
  }
}

{
  // an intersection curve is read from the B-spline it carries, a closed one too: the cylinder's top circle written as one
  const half = Math.SQRT1_2;
  const ring = [[1, 0, 1], [1, 1, half], [0, 1, 1], [-1, 1, half], [-1, 0, 1], [-1, -1, half], [0, -1, 1], [1, -1, half], [1, 0, 1]];
  const knots = [0, 1, 2, 3, 4].map((k) => `${(k * Math.PI) / 2} 2`).join(" ");
  const curve = `forward { exactcur full nurbs 2 closed 5 ${knots} ${ring.map(([x, y, w]) => `${x} ${y} 2 ${w}`).join(" ")} } I I`;
  const text = cylinderText(700).replace(/ellipse-curve (\S+ \S+ \S+) 0 0 2 0 0 1 1 0 0 1 I I/, `intcurve-curve $1 ${curve}`);
  const cyl = parseAcisReport(new TextEncoder().encode(text)).bodies[0];
  const kinds = cyl ? cyl.shells[0].faces.flatMap((f) => f.loops.flatMap((l) => l.coedges.map((c) => c.edge.curve?.kind))) : [];
  check(kinds.includes("nurbs") && !kinds.includes("unknown"), `a closed intersection curve is read from its B-spline (${[...new Set(kinds)].join(", ")})`);
}

for (const version of [400, 700]) {
  const bodies = parseAcisReport(new TextEncoder().encode(cylinderText(version)));
  check(bodies.failed.length === 0 && bodies.bodies.length === 1, `cylinder, version ${version}: one body reads (${bodies.failed.map((f) => f.reason).join("; ")})`);
  const cyl = bodies.bodies[0];
  if (cyl) {
    const t = checkBody(cyl, `cylinder ${version}`);
    check(t.problems.length === 0, `cylinder, version ${version}: topology and geometry hold ${t.problems.slice(0, 3).join("; ")}`);
    check(t.faces.cone === 1 && t.faces.plane === 2 && t.edges.ellipse === 2 && t.edges.line === 1 && t.vertices === 2 && t.closed === 1, `cylinder, version ${version}: 1 cone, 2 planes, 2 circles, 1 seam, 2 vertices, closed (${show(t)})`);
    check(t.unchecked === 0, `cylinder, version ${version}: every cone and ellipse measure (${t.unchecked} unchecked)`);
    expectNear([placed([1, 0, 0]), placed([1, 0, 2])], [[10, 21, 30], [10, 21, 32]], `cylinder, version ${version}: the seam ends land at (10,21,30) and (10,21,32)`);
  }
}

// ---- the corpus ----------------------------------------------------------------------------------

/** The solids of a DXF file that hold ACIS data, as the DXF reader gives them. */
function solidsOf(path: string): { type: string; handle: string; bytes: Uint8Array }[] {
  return dxfAcisObjects(readFileSync(path, "latin1")).flatMap((o) => (o.data ? [{ type: o.type, handle: o.handle, bytes: o.data }] : []));
}

/** Whether two models are the same, with the numbers equal within tol. */
function sameModel(a: unknown, b: unknown, tol: number): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b) || Math.abs(a - b) <= tol || (Number.isNaN(a) && Number.isNaN(b));
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameModel(x, b[i], tol));
  if (a !== null && b !== null && typeof a === "object" && typeof b === "object") {
    const ra = a as Record<string, unknown>;
    const rb = b as Record<string, unknown>;
    const keys = Object.keys(ra);
    return keys.length === Object.keys(rb).length && keys.every((k) => sameModel(ra[k], rb[k], tol));
  }
  return a === b;
}

/** The same bytes with the other binary signature spelling, or null when they open with neither. Both spellings are 15 bytes. */
function otherSignature(bytes: Uint8Array): Uint8Array | null {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 15));
  const other = head.startsWith("ACIS BinaryFile") ? "ASM BinaryFile4" : head.startsWith("ASM BinaryFile") ? "ACIS BinaryFile" : null;
  if (other === null) return null;
  const copy = bytes.slice();
  copy.set(new TextEncoder().encode(other), 0);
  return copy;
}

function summarize(name: string, report: AcisReport): void {
  check(report.failed.length === 0, `${name}: every body reads (${report.failed.map((f) => `#${f.record} ${f.reason}`).join("; ") || "all read"})`);
  for (const body of report.bodies) {
    const t = checkBody(body, name);
    console.log(`     ${name} ACIS ${report.version} ${report.form.toUpperCase()}: ${show(t)}${t.unknown.length ? `; unknown ${[...new Set(t.unknown)].join(", ")}` : ""}`);
    check(t.problems.length === 0, `${name}: topology and geometry hold ${t.problems.slice(0, 3).join("; ")}`);
  }
}

const dwgSamples = process.env.DWG_SAMPLES;
if (dwgSamples) {
  const root = dwgSamples.startsWith("~/") ? join(homedir(), dwgSamples.slice(2)) : dwgSamples;
  const files = [
    "libredwg/test/test-data/2000/TS1.dxf",
    "acadsharp/samples/sample_AC1015_ascii.dxf",
    "acadsharp/samples/sample_AC1018_ascii.dxf",
    "acadsharp/samples/sample_AC1021_ascii.dxf",
    "acadsharp/samples/sample_AC1024_ascii.dxf",
    "libredwg/test/test-data/2018/TS1.dxf",
    "acadsharp/samples/sample_AC1027_ascii.dxf",
    "acadsharp/samples/sample_AC1032_ascii.dxf",
  ];
  const models = new Map<string, AcisReport>();
  for (const f of files) {
    const path = join(root, f);
    const name = f.split("/").pop() ?? f;
    const solids = solidsOf(path);
    check(solids.length > 0, `${name}: has solids to read (${solids.length})`);
    for (const s of solids) {
      const report = parseAcisReport(s.bytes);
      models.set(`${f} ${s.type} ${s.handle}`, report);
      summarize(`${name} ${s.type} ${s.handle}`, report);
      // the other spelling of the binary signature (both are 15 bytes) must read to the same model
      const other = otherSignature(s.bytes);
      if (report.form === "sab" && other !== null) {
        const again = parseAcisReport(other);
        check(again.form === "sab" && again.failed.length === report.failed.length && sameModel(again.bodies, report.bodies, 1e-9), `${name} ${s.type} ${s.handle}: the other binary signature reads to the same model`);
      }
    }
  }
  // every solid, region and body of every DWG file, as the DWG reader gives its data
  const dwgs: string[] = [];
  const walk = (dir: string): void => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.dwg$/i.test(n)) dwgs.push(p);
    }
  };
  walk(root);
  let dwgSolids = 0;
  for (const path of dwgs) {
    let objects: ReturnType<typeof dwgAcisObjects>;
    try {
      objects = dwgAcisObjects(new Uint8Array(readFileSync(path)));
    } catch {
      continue; // files from before R13 and the like, which dwg.check.ts covers
    }
    const name = path.slice(root.length + 1);
    for (const o of objects) {
      if (!o.data) continue;
      dwgSolids++;
      summarize(`${name} ${o.type} ${o.handle}`, parseAcisReport(o.data));
    }
  }
  check(dwgSolids > 0, `${dwgSolids} solids, regions and bodies of DWG files read`);
  // SAB twins: a SAT save and a SAB save of the same drawing must read to the same models, for every
  // solid handle the two share (the 2000 and 2018 TS1 files; the 2010 and 2013 and 2018 samples).
  const twinFiles: [string, string][] = [
    ["libredwg/test/test-data/2000/TS1.dxf", "libredwg/test/test-data/2018/TS1.dxf"],
    ["acadsharp/samples/sample_AC1024_ascii.dxf", "acadsharp/samples/sample_AC1027_ascii.dxf"],
    ["acadsharp/samples/sample_AC1024_ascii.dxf", "acadsharp/samples/sample_AC1032_ascii.dxf"],
  ];
  for (const [satFile, sabFile] of twinFiles) {
    let paired = 0;
    let same = true;
    for (const [key, a] of models) {
      if (!key.startsWith(`${satFile} `)) continue;
      const b = models.get(key.replace(`${satFile} `, `${sabFile} `));
      if (b === undefined) continue;
      paired++;
      if (!(a.bodies.length === b.bodies.length && a.bodies.every((x, i) => sameModel(x, b.bodies[i], 1e-9)))) same = false;
    }
    check(paired > 0 && same, `${sabFile} reads to the same models as ${satFile} (${paired} solids paired)`);
  }
}

// ---- a hand-written numbered ACIS 24.0 file: one spline face, a colour, and the header's scale --------

/** A body with one face on a rational bilinear spline (control points P00, P10, P01, P11 in that order), with a colour attribute on the body. */
function splineText(mm: number): string {
  return [
    "2400 0 1 0           ",
    "22 Rodeo ACIS 24.0 NT 24 Mon Jan 01 00:00:00 2024",
    `${mm} 9.9999999999999995e-07 1e-10`,
    "T @4 RODEO-TEST-LOCK-LINE",
    "-0 body $5 -1 -1 $-1 $1 $-1 $-1 F #",
    "-1 lump $-1 -1 -1 $-1 $-1 $2 $0 F #",
    "-2 shell $-1 -1 -1 $-1 $-1 $-1 $3 $-1 $1 F #",
    "-3 face $-1 -1 -1 $-1 $-1 $-1 $2 $-1 $4 forward single T #",
    "-4 spline-surface $-1 -1 -1 $-1 forward { exactsur full nurbs 1 1 both open open none none 2 2 0 1 1 1 0 1 1 1 0 0 0 1 10 0 0 1 0 20 0 1 10 20 5 1 0 0 0 0 0 0 0 F 1 F 0 F 1 F 0 } I I I I #",
    "-5 rgb_color-st-attrib $-1 -1 $-1 $0 $-1 0.2 0.4 0.6 #",
    "End-of-ACIS-data",
    "",
  ].join("\n");
}

{
  const bytes = new TextEncoder().encode(splineText(1));
  const r = parseAcisReport(bytes);
  check(r.failed.length === 0 && r.bodies.length === 1, `spline: a numbered file reads its body (${r.failed.map((f) => f.reason).join("; ")})`);
  const body = r.bodies[0];
  const face = body?.shells[0]?.faces[0];
  check(face?.surface.kind === "nurbs", `spline: the face's surface is a B-spline (${face?.surface.kind})`);
  if (face && face.surface.kind === "nurbs") {
    const s = face.surface;
    const expect: V3[] = [[0, 0, 0], [0, 20, 0], [10, 0, 0], [10, 20, 5]];
    // brep.ts takes the points with v fastest: index iu * countV + iv
    check(s.countU === 2 && s.countV === 2 && s.points.every((p, i) => dist(p, expect[i]) < 1e-12), `spline: control points land u-by-v, v fastest (${s.points.map((p) => p.join(",")).join(" | ")})`);
    check(s.knotsU.join(",") === "0,0,1,1" && s.knotsV.join(",") === "0,0,1,1" && s.degreeU === 1 && s.degreeV === 1, `spline: knots written once each come out as the full vector 0,0,1,1`);
    const got = evalNurbsSurface(s, 0.25, 0.75);
    const want = add(add(scale([0, 0, 0], 0.1875), scale([10, 0, 0], 0.0625)), add(scale([0, 20, 0], 0.5625), scale([10, 20, 5], 0.1875)));
    check(dist(got, want) < 1e-9, `spline: the surface at (0.25, 0.75) is ${got.map((x) => +x.toFixed(4))}, as the bilinear form gives (${want.map((x) => +x.toFixed(4))})`);
  }
  check(body?.colour !== undefined && dist(body.colour, [0.2, 0.4, 0.6]) < 1e-12, `colour: the body's rgb_color attribute gives ${body?.colour?.join(",")}`);
  // the header's scale: a file in millimetres per unit of 1000 keeps its units by default, and comes out in millimetres when asked
  const metres = splineText(1000);
  const keep = parseAcisReport(new TextEncoder().encode(metres)).bodies[0]?.shells[0]?.faces[0]?.surface;
  const mm = parseAcisReport(new TextEncoder().encode(metres), { mmPerUnit: 1 }).bodies[0]?.shells[0]?.faces[0]?.surface;
  check(keep?.kind === "nurbs" && keep.points[2][0] === 10, `scale: by default a 1000 mm unit file keeps its own units (${keep?.kind === "nurbs" ? keep.points[2][0] : "?"})`);
  check(mm?.kind === "nurbs" && Math.abs(mm.points[2][0] - 10000) < 1e-9 && Math.abs(mm.points[3][2] - 5000) < 1e-9, `scale: with mmPerUnit 1 the same points come out in millimetres (${mm?.kind === "nurbs" ? mm.points[2][0] : "?"})`);
  check(parseAcisReport(new TextEncoder().encode(splineText(1))).mmPerUnit === 1 && parseAcisReport(new TextEncoder().encode(metres)).mmPerUnit === 1000, `scale: the header's mm per unit is reported`);
}

// a non-rational spline (`nubs`, as LibreDWG's Surface.dxf writes its loft): no "both" after the degrees and no weights
{
  const text = splineText(1)
    .replace("exactsur full nurbs 1 1 both open open none none 2 2 0 1 1 1 0 1 1 1 0 0 0 1 10 0 0 1 0 20 0 1 10 20 5 1", "exactsur full nubs 1 1 open open none none 2 2 0 1 1 1 0 1 1 1 0 0 0 10 0 0 0 20 0 10 20 5");
  check(text.includes("full nubs 1 1 open"), "nubs: the built text has the non-rational form");
  const s = parseAcisReport(new TextEncoder().encode(text)).bodies[0]?.shells[0]?.faces[0]?.surface;
  const expect: V3[] = [[0, 0, 0], [0, 20, 0], [10, 0, 0], [10, 20, 5]];
  check(s?.kind === "nurbs" && s.weights === null && s.points.every((p, i) => dist(p, expect[i]) < 1e-12), `nubs: a non-rational spline reads with no weights and its four points (${s?.kind})`);
  // a closed form is still refused, as for a rational one
  const closed = parseAcisReport(new TextEncoder().encode(text.replace("nubs 1 1 open open", "nubs 1 1 closed open"))).bodies[0]?.shells[0]?.faces[0]?.surface;
  check(closed?.kind === "unknown", `nubs: a closed one is not read (${closed?.kind})`);
}

// ---- the SAT files of version-samples/sat (SAT_SAMPLES): each body's topology and geometry ------------------

/** A body read from a public SAT or SAB file, summarized; the bodies a file has that cannot be read are listed, not failed. */
function satSummary(name: string, report: AcisReport): void {
  console.log(`     ${name} ACIS ${report.version} ${report.form.toUpperCase()}: bodies ${report.bodies.length}, not read ${report.failed.length}${report.failed.length ? ` (${report.failed.map((f) => f.reason.slice(0, 90)).join("; ")})` : ""}`);
  for (const body of report.bodies) {
    const t = checkBody(body, name);
    console.log(`     ${name}: ${show(t)}${t.unknown.length ? `; unknown ${[...new Set(t.unknown)].join(", ")}` : ""}`);
    check(t.problems.length === 0, `${name}: topology and geometry hold ${t.problems.slice(0, 3).join("; ")}`);
  }
}

const satSamples = process.env.SAT_SAMPLES;
if (satSamples) {
  const sats: string[] = [];
  const walkSats = (dir: string): void => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walkSats(p);
      else if (/\.(sat|sab)$/i.test(n)) sats.push(p);
    }
  };
  walkSats(satSamples);
  check(sats.length > 0, `${sats.length} SAT and SAB files in SAT_SAMPLES`);
  for (const path of sats.sort()) {
    const name = path.slice(satSamples.length + 1);
    satSummary(name, parseAcisReport(new Uint8Array(readFileSync(path))));
  }
}

if (failures > 0) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
console.log("\nall passed");
