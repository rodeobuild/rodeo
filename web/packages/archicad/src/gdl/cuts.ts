// The cuts and groups of GDL. A cut command opens a cut that applies to every body made after it
// until its CUTEND, and cuts nest. A plane cut (CUTPLANE, all versions) clips each face against the
// plane and closes the section with a cap made from the clipped edges, so a closed body stays closed.
// A prism cut (CUTPOLY, CUTPOLYA, CUTSHAPE, CUTFORM method 1) is a set of convex pieces, each a list of
// half-spaces: a body loses a piece by the disjoint pieces outside each of its planes in turn (each
// clipped closed), a body the piece's box misses passes unchanged, and an infinite prism needs no far
// planes since its sides are enough. A pyramid cut (CUTFORM method 2) is a closed solid subtracted with
// csg.ts; a wedge (method 3) is not cut yet. Groups (GROUP … ENDGROUP) keep their bodies in the frame
// they were made in, so PLACEGROUP places them with the coordinate stack it runs under, and the group
// functions (ADDGROUP, SUBGROUP, ISECTGROUP and their {2}/{3} forms) return a new group, named by a
// handle string, that PLACEGROUP and the other group functions take; their booleans use csg.ts.
// Layouts, from the GDL reference's "Cutting in 3D" and "Solid Geometry Commands" pages:
//   CUTPLANE [x [, y [, z [, side [, status]]]]] … CUTEND   (0 values: x-y plane; 1: angle from it; 2 or 3: intercepts)
//   CUTPLANE{2} angle [, status] … CUTEND;  CUTPLANE{3} as CUTPLANE, with side honoured
//   CUTPOLY n, rows of x, y [, dx, dy, dz] … CUTEND;  CUTPOLYA n, status, d, rows of x, y, mask [, dx, dy, dz] … CUTEND
//   CUTSHAPE d [, status] … CUTEND;  CUTFORM n, method, status, rx, ry, rz, d, rows of x, y, mask [, mat] … CUTEND
// Groups: GROUP "name" … ENDGROUP; PLACEGROUP g; KILLGROUP g; ADDGROUP(g1, g2), SUBGROUP, ISECTGROUP,
// with {2}/{3} forms that take edgeColor, materialId, materialColor, status after the two groups.
// Lengths are metres and angles degrees.

import { startAgain } from "./primitives.ts";
import type { Expr } from "./ast.ts";
import { functions, type Fn } from "./functions.ts";
import { triangulate } from "./polygon.ts";
import { signedVolume } from "./prisms.ts";
import { apply, det, registerCommands, TRIANGULATE_SHARE, type Body, type Command, type Face, type Mat, type Model3, type Runtime, type Value, type Vec2, type Vec3 } from "./runtime.ts";
import { intersectMeshes, subtractMeshes, trimmedMesh, unionMeshes } from "@rodeo.build/vwx/csg";

/** Distances this small, in metres, are on the plane. */
const EPS = 1e-7;

/** Counts of what ran, for the corpus check; read and reset by the checks. */
export const stats = { planeCuts: 0, convexCuts: 0, pyramidCuts: 0, groups: 0, booleans: 0, fallbacks: 0, placements: 0 };

// ---- small vector helpers ----------------------------------------------------------------------

const dot = (a: readonly number[], b: readonly number[]): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: readonly number[], b: readonly number[]): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a: readonly number[], b: readonly number[]): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: readonly number[], k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const len = (a: readonly number[]): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: readonly number[]): Vec3 => {
  const l = len(a);
  return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};
const lerp = (a: readonly number[], b: readonly number[], t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** The corners a triangulation may take with the room left: its quadratic work (corners² / TRIANGULATE_SHARE) fits in it. */
const cornerCap = (room: number): number => Math.max(3, Math.floor(Math.sqrt(Math.max(0, room) * TRIANGULATE_SHARE)));
/** What a triangulation of n corners is charged to the budget. */
const triangulateCost = (n: number): number => Math.ceil((n * n) / TRIANGULATE_SHARE);
const keyOf = (p: readonly number[]): string => `${Math.round(p[0] * 1e6)},${Math.round(p[1] * 1e6)},${Math.round(p[2] * 1e6)}`;

/** The normal of a planar polygon by Newell's method: counter-clockwise seen from its front. */
function newell(pts: readonly (readonly number[])[]): Vec3 {
  const n: Vec3 = [0, 0, 0];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return n;
}

/** The inverse of a 3×4 affine matrix (the identity when it is singular). */
export function invAffine(m: Mat): Mat {
  const d = det(m);
  if (!d) return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
  const c = [
    [m[5] * m[10] - m[6] * m[9], -(m[4] * m[10] - m[6] * m[8]), m[4] * m[9] - m[5] * m[8]],
    [-(m[1] * m[10] - m[2] * m[9]), m[0] * m[10] - m[2] * m[8], -(m[0] * m[9] - m[1] * m[8])],
    [m[1] * m[6] - m[2] * m[5], -(m[0] * m[6] - m[2] * m[4]), m[0] * m[5] - m[1] * m[4]],
  ];
  // inverse = transpose of the cofactors over the determinant
  const inv = [
    [c[0][0] / d, c[1][0] / d, c[2][0] / d],
    [c[0][1] / d, c[1][1] / d, c[2][1] / d],
    [c[0][2] / d, c[1][2] / d, c[2][2] / d],
  ];
  const t = [m[3], m[7], m[11]];
  const it = [0, 1, 2].map((i) => -(inv[i][0] * t[0] + inv[i][1] * t[1] + inv[i][2] * t[2]));
  return [inv[0][0], inv[0][1], inv[0][2], it[0], inv[1][0], inv[1][1], inv[1][2], it[1], inv[2][0], inv[2][1], inv[2][2], it[2]];
}

// ---- cuts ----------------------------------------------------------------------------------------

/** A plane: what it leaves is the part where n·p <= k. */
interface PlaneCut {
  readonly kind: "plane";
  readonly n: Vec3;
  readonly k: number;
}

/** A half-space: the part where n·p <= k. */
interface HalfSpace {
  readonly n: Vec3;
  readonly k: number;
}

/** A convex piece of a prism: the cut takes away the points inside all its half-spaces. */
type ConvexPiece = readonly HalfSpace[];

/**
 * A prism or block as convex pieces, each taken away in turn. A prism's sides and ends are planes, so
 * an infinite prism is just its side planes and needs no far end.
 */
interface ConvexCut {
  readonly kind: "convex";
  readonly pieces: readonly ConvexPiece[];
}

/**
 * A pyramid from its base in the local x-y plane to its apex (null when it runs past the body, which
 * sets the apex from the body's extent); its solid is subtracted with csg.ts, the one solid cut left.
 */
interface PyramidCut {
  readonly kind: "pyramid";
  readonly m: Mat;
  readonly base: readonly Vec2[];
  readonly apex: Vec3 | null;
  readonly dir: Vec3;
}

type Cut = PlaneCut | ConvexCut | PyramidCut;

interface State {
  /** the cuts open, innermost last; null where a cut command could not make its cut (so CUTEND still balances) */
  readonly cuts: (Cut | null)[];
  /** the groups being defined, innermost last: the cut hook and the transformation stack each began with, restored at its ENDGROUP */
  readonly open: { readonly hook: (b: Body) => Body[]; readonly space: ReturnType<Runtime["space"]["snapshot"]> }[];
  /** the hook installed on the model: what the cuts in effect leave of a body */
  readonly hook: (b: Body) => Body[];
  warn: (what: string) => void;
  /** counter for the handles of groups that functions make */
  seq: number;
  /** charges the budget (Runtime.spend) for the work a cut or boolean does */
  spend: (n: number) => void;
  /** the budget left (Runtime.room) */
  room: () => number;
}

/** One state per model, so each part's cuts and groups stay its own. */
const states = new WeakMap<Model3, State>();

function stateOf(rt: Runtime): State {
  let st = states.get(rt.model);
  if (!st) {
    const made: State = {
      cuts: [],
      open: [],
      hook: (b) => applyCuts(made, b),
      warn: (w) => rt.warn(w),
      seq: 0,
      spend: (n) => rt.spend(n),
      room: () => rt.room(),
    };
    st = made;
    states.set(rt.model, made);
    rt.model.cut = made.hook;
    rt.model.cutLine = (a, b) => cutLine(made.cuts, a, b);
  }
  st.warn = (w) => rt.warn(w);
  st.spend = (n) => rt.spend(n);
  st.room = () => rt.room();
  return st;
}

/** What the cuts open leave of a body; those from place `from` on alone, for a body of a group begun when that many were. */
function applyCuts(st: State, body: Body, from = 0): Body[] {
  let bodies: Body[] = [body];
  for (const c of from ? st.cuts.slice(from) : st.cuts) {
    if (!c) continue;
    bodies = bodies.flatMap((b) => cutOne(st, c, b));
    if (!bodies.length) break;
  }
  return bodies;
}

/** Where along a line from a (0) to b (1) all of the half-spaces hold it, or null where none of it is held; one the line lies on holds it when `on`. */
function heldSpan(hs: readonly HalfSpace[], a: Vec3, b: Vec3, on: boolean): [number, number] | null {
  let lo = -Infinity;
  let hi = Infinity;
  for (const h of hs) {
    const fa = dot(h.n, a) - h.k;
    const fb = dot(h.n, b) - h.k;
    if (Math.abs(fa) <= EPS && Math.abs(fb) <= EPS) {
      if (!on) return null;
      continue;
    }
    const d = fb - fa;
    if (d === 0) {
      if (fa > 0) return null;
      continue;
    }
    const t = -fa / d;
    if (d > 0) hi = Math.min(hi, t);
    else lo = Math.max(lo, t);
  }
  return hi > lo ? [lo, hi] : null;
}

/**
 * What the cuts leave of a line from a to b, its pieces in order: a plane's kept side, and what lies outside each convex piece.
 * A pyramid (CUTFORM to a point) is a solid's cut and leaves a line whole.
 */
function cutLine(cuts: readonly (Cut | null)[], a: Vec3, b: Vec3): [Vec3, Vec3][] {
  let spans: [number, number][] = [[0, 1]];
  for (const c of cuts) {
    if (!c || c.kind === "pyramid") continue;
    if (c.kind === "plane") {
      const held = heldSpan([c], a, b, true);
      spans = held ? spans.map(([s, e]): [number, number] => [Math.max(s, held[0]), Math.min(e, held[1])]) : [];
    } else
      for (const piece of c.pieces) {
        const held = heldSpan(piece, a, b, false);
        if (held) spans = spans.flatMap(([s, e]): [number, number][] => [[s, Math.min(e, held[0])], [Math.max(s, held[1]), e]]);
      }
    spans = spans.filter(([s, e]) => e - s > EPS);
  }
  const at = (t: number): Vec3 => (t === 0 ? a : t === 1 ? b : [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
  return spans.map(([s, e]) => [at(s), at(e)]);
}

function cutOne(st: State, c: Cut, b: Body): Body[] {
  try {
    if (c.kind === "plane") return planeBody(b, c, st.spend);
    if (c.kind === "convex") return c.pieces.reduce<Body[]>((bs, piece) => bs.flatMap((x) => subtractConvex(x, piece, st.spend)), [b]);
    return subtractPyramid(b, c, st);
  } catch (err) {
    st.warn(`cut: ${(err as Error).message}`);
    return [b];
  }
}

/** The corners of a bounding box. */
function corners(min: Vec3, max: Vec3): Vec3[] {
  const out: Vec3[] = [];
  for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) out.push([x, y, z]);
  return out;
}

/** The axis-aligned box round a body's faces, or null when it has no points. */
function boundsOf(faces: readonly Face[]): { min: Vec3; max: Vec3 } | null {
  let min: Vec3 | null = null, max: Vec3 | null = null;
  for (const f of faces) {
    for (const p of f.pts) {
      if (!min || !max) {
        min = [p[0], p[1], p[2]];
        max = [p[0], p[1], p[2]];
        continue;
      }
      for (let i = 0; i < 3; i++) {
        if (p[i] < min[i]) min[i] = p[i];
        if (p[i] > max[i]) max[i] = p[i];
      }
    }
  }
  return min && max ? { min, max } : null;
}

/** The least and greatest of n·p over a box: a half-space misses it, or holds all of it, by these. */
function extremesOf(n: Vec3, bb: { min: Vec3; max: Vec3 }): { lo: number; hi: number } {
  let lo = 0, hi = 0;
  for (let i = 0; i < 3; i++) {
    const a = n[i] * bb.min[i], b = n[i] * bb.max[i];
    lo += Math.min(a, b);
    hi += Math.max(a, b);
  }
  return { lo, hi };
}

/** A plane cut, with the body's box decided first: a body the plane misses is kept as it is, one wholly removed goes. */
export function planeBody(b: Body, c: PlaneCut, charge: (n: number) => void): Body[] {
  const bb = boundsOf(b.faces);
  if (!bb) return [];
  const e = extremesOf(c.n, bb);
  if (e.hi <= c.k + EPS) return [b];
  if (e.lo > c.k + EPS) return [];
  return clipPlane(b, c, charge);
}

/**
 * The body without one convex piece, as the disjoint pieces outside it: for each half-space h in
 * turn, the part outside h (of what is left inside the earlier ones) is a piece of the result, and
 * what is left is clipped to h's inside. The pieces never overlap, and each stays closed.
 */
export function subtractConvex(body: Body, piece: ConvexPiece, charge: (n: number) => void): Body[] {
  const bb = boundsOf(body.faces);
  if (!bb) return [];
  let inside = true;
  for (const h of piece) {
    const e = extremesOf(h.n, bb);
    if (e.lo > h.k + EPS) return [body];
    if (e.hi > h.k + EPS) inside = false;
  }
  if (inside) return [];
  const out: Body[] = [];
  let rest: Body[] = [body];
  for (const h of piece) {
    out.push(...rest.flatMap((b) => clipPlane(b, { kind: "plane", n: scale(h.n, -1), k: -h.k }, charge)));
    rest = rest.flatMap((b) => clipPlane(b, { kind: "plane", n: h.n, k: h.k }, charge));
    if (!rest.length) break;
  }
  stats.convexCuts++;
  return out;
}

/**
 * The body clipped to the plane's kept side. A face that crosses the plane is cut at the crossing;
 * the edges the cut makes are chained into loops, and each loop is capped (a closed body only), so
 * the body stays closed. A face lying on the plane is kept only when it faces the kept side, as the
 * top of what is left.
 */
export function clipPlane(body: Body, c: PlaneCut, charge: (n: number) => void): Body[] {
  charge(body.faces.length);
  const { n, k } = c;
  const onPlane = (p: readonly number[]): boolean => Math.abs(dot(n, p) - k) <= EPS;
  const faces: Face[] = [];
  /**
   * The cap's edges, each the reverse of a kept face's edge that lies on the plane. An edge two kept
   * faces share runs both ways and cancels, so only the section's boundary is left.
   */
  const edges = new Map<string, { a: Vec3; b: Vec3 }>();
  for (const f of body.faces) {
    const pts = f.pts;
    const fv = pts.map((p) => dot(n, p) - k);
    if (fv.every((x) => Math.abs(x) <= EPS)) {
      if (dot(newell(pts), n) > 0) faces.push(f);
      continue;
    }
    const inside = fv.map((x) => x <= EPS);
    if (!inside.some(Boolean)) continue;
    // the kept corners, with the crossings where an edge leaves or enters the kept side
    const out: Vec3[] = [];
    for (let i = 0; i < pts.length; i++) {
      const j = (i + 1) % pts.length;
      if (inside[i]) out.push(pts[i]);
      if ((fv[i] < -EPS && fv[j] > EPS) || (fv[i] > EPS && fv[j] < -EPS)) out.push(lerp(pts[i], pts[j], fv[i] / (fv[i] - fv[j])));
    }
    if (out.length < 3) continue;
    faces.push({ pts: out, material: f.material });
    // every kept edge lying on the plane is part of the section, whether or not the cut made it
    for (let i = 0; i < out.length; i++) {
      const j = (i + 1) % out.length;
      if (!onPlane(out[i]) || !onPlane(out[j])) continue;
      // the cap runs the kept face's edge backwards: from out[j] to out[i]
      const s = keyOf(out[j]), e = keyOf(out[i]);
      if (edges.get(e)?.b && keyOf(edges.get(e)!.b) === s) edges.delete(e);
      else edges.set(s, { a: out[j], b: out[i] });
    }
  }
  if (body.closed) {
    const loops: Vec3[][] = [];
    const seen = new Set<string>();
    for (const start of edges.keys()) {
      if (seen.has(start)) continue;
      const loop: Vec3[] = [];
      let key: string | undefined = start;
      while (key !== undefined && !seen.has(key)) {
        seen.add(key);
        const e = edges.get(key);
        if (!e) break;
        loop.push(e.a);
        key = keyOf(e.b);
      }
      if (loop.length >= 3) loops.push(loop);
    }
    faces.push(...capFaces(loops, n, body.faces[0]?.material ?? 0, charge));
  }
  stats.planeCuts++;
  return faces.length ? [{ faces, closed: body.closed }] : [];
}

/** Ring area in the plane's (u, v) coordinates: positive counter-clockwise. */
function area2(r: readonly Vec2[]): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i], q = r[(i + 1) % r.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/** Whether a point lies inside a ring (even–odd ray crossing). */
function inside2(p: Vec2, r: readonly Vec2[]): boolean {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

/**
 * Faces that close the section of a cut: loops that run counter-clockwise about n are outlines, the
 * clockwise ones holes, each hole going to the smallest outline round it; the faces face along n.
 */
export function capFaces(loops: Vec3[][], n: Vec3, material: number, charge: (n: number) => void): Face[] {
  if (!loops.length) return [];
  const a: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = unit(cross(n, a));
  const v = cross(n, u);
  const flat = (r: Vec3[]): Vec2[] => r.map((p) => [dot(p, u), dot(p, v)]);
  const outers: { p3: Vec3[]; p2: Vec2[]; holes: { p3: Vec3[]; p2: Vec2[] }[] }[] = [];
  const holes: { p3: Vec3[]; p2: Vec2[] }[] = [];
  for (const l of loops) {
    const p2 = flat(l);
    const ar = area2(p2);
    if (Math.abs(ar) < EPS) continue;
    if (ar > 0) outers.push({ p3: l, p2, holes: [] });
    else holes.push({ p3: l, p2 });
  }
  for (const h of holes) {
    let best: (typeof outers)[number] | null = null;
    for (const o of outers) {
      if (!inside2(h.p2[0], o.p2)) continue;
      if (!best || area2(o.p2) < area2(best.p2)) best = o;
    }
    if (best) best.holes.push(h);
  }
  const faces: Face[] = [];
  for (const o of outers) {
    // a cap without holes is one face, as the body's own faces are polygons; holes need triangles
    if (!o.holes.length) {
      faces.push({ pts: o.p3, material });
      continue;
    }
    const p3 = [...o.p3, ...o.holes.flatMap((h) => h.p3)];
    const rings = [o.p2, ...o.holes.map((h) => h.p2)];
    charge(triangulateCost(p3.length));
    for (const [i, j, k] of triangulate(rings)) faces.push({ pts: [p3[i], p3[j], p3[k]], material });
  }
  return faces;
}

/** The triangles of a face list, fanned from each face's first corner. */
export function trisOf(faces: readonly Face[]): Float64Array {
  const out: number[] = [];
  for (const f of faces) {
    for (let i = 1; i + 1 < f.pts.length; i++) {
      for (const p of [f.pts[0], f.pts[i], f.pts[i + 1]]) out.push(p[0], p[1], p[2]);
    }
  }
  return Float64Array.from(out);
}

/** A plane's key: its unit normal and offset, rounded and with a canonical sign. */
function planeKey(n: readonly number[], p: readonly number[]): string | null {
  const l = len(n);
  if (!(l > 0)) return null;
  let u = [n[0] / l, n[1] / l, n[2] / l];
  let off = dot(u, p);
  const first = Math.abs(u[0]) > 1e-6 ? u[0] : Math.abs(u[1]) > 1e-6 ? u[1] : u[2];
  if (first < 0) {
    u = [-u[0], -u[1], -u[2]];
    off = -off;
  }
  return `${Math.round(u[0] * 1e3)},${Math.round(u[1] * 1e3)},${Math.round(u[2] * 1e3)}|${Math.round(off * 1e3)}`;
}

/**
 * Faces of a triangle soup from a boolean: each triangle takes the material of the operand face on
 * its plane, or `fallback` where the boolean made a new face.
 */
export function meshFaces(tris: ArrayLike<number>, sets: readonly (readonly Face[])[], fallback: number): Face[] {
  const mats = new Map<string, number>();
  for (const set of sets) {
    for (const f of set) {
      if (f.pts.length < 3) continue;
      const key = planeKey(newell(f.pts), f.pts[0]);
      if (key && !mats.has(key)) mats.set(key, f.material);
    }
  }
  const faces: Face[] = [];
  for (let i = 0; i + 8 < tris.length; i += 9) {
    const a: Vec3 = [tris[i], tris[i + 1], tris[i + 2]];
    const b: Vec3 = [tris[i + 3], tris[i + 4], tris[i + 5]];
    const c: Vec3 = [tris[i + 6], tris[i + 7], tris[i + 8]];
    const nrm = cross(sub(b, a), sub(c, a));
    if (!(len(nrm) > 1e-18)) continue;
    const key = planeKey(nrm, a);
    faces.push({ pts: [a, b, c], material: (key ? mats.get(key) : undefined) ?? fallback });
  }
  return faces;
}

/**
 * A pyramid taken away by csg.ts: its solid is built for this body, with an infinite apex set past
 * the body's box. An open body is trimmed instead, as a boolean needs closed operands.
 */
function subtractPyramid(body: Body, c: PyramidCut, st: State): Body[] {
  const bb = boundsOf(body.faces);
  if (!bb) return [];
  let apex = c.apex;
  if (!apex) {
    const inv = invAffine(c.m);
    let far = 0;
    for (const q of corners(bb.min, bb.max)) far = Math.max(far, len(apply(inv, q)));
    apex = scale(c.dir, 2 * far + 1);
  }
  const tris = worldTris(pyramidFaces(c.base, apex, st.spend), c.m);
  if (!tris.length) return [body];
  const own = trisOf(body.faces);
  st.spend((own.length + tris.length) / 9);
  const res = body.closed ? subtractMeshes(own, [tris]) : trimmedMesh(own, tris, false);
  if (!res) {
    st.warn("cut: over the CSG limit, the body is left uncut");
    return [body];
  }
  stats.pyramidCuts++;
  const faces = meshFaces(res.triangles, [body.faces], body.faces[0]?.material ?? 0);
  return faces.length ? [{ faces, closed: body.closed }] : [];
}

/** A frame with w along the prism's axis and u, v across it, as the section's x and y run. */
interface Frame {
  readonly u: Vec3;
  readonly v: Vec3;
  readonly w: Vec3;
}

export function frameOf(dir: readonly number[]): Frame {
  const w = unit(dir);
  const a: Vec3 = Math.abs(w[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = unit(sub(a, scale(w, dot(a, w))));
  return { u, v: cross(w, u), w };
}

const at = (f: Frame, t: number, p: Vec2): Vec3 => [
  t * f.w[0] + p[0] * f.u[0] + p[1] * f.v[0],
  t * f.w[1] + p[0] * f.u[1] + p[1] * f.v[1],
  t * f.w[2] + p[0] * f.u[2] + p[1] * f.v[2],
];

/**
 * A plane through the local point p with the local normal n, as a half-space in the part's
 * coordinates. A normal turns by the inverse transpose of the matrix, not by the matrix itself.
 */
function halfSpaceOf(m: Mat, p: Vec3, n: Vec3): HalfSpace {
  const inv = invAffine(m);
  const nw = unit([0, 1, 2].map((i) => inv[i] * n[0] + inv[4 + i] * n[1] + inv[8 + i] * n[2]));
  return { n: nw, k: dot(nw, apply(m, p)) };
}

/** Whether a polygon (counter-clockwise, as triangulate gives) has no reflex corner. */
function isConvexRing(pts: readonly Vec2[]): boolean {
  for (let k = 0; k < pts.length; k++) {
    const a = pts[(k + pts.length - 1) % pts.length], b = pts[k], c = pts[(k + 1) % pts.length];
    if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) < -EPS) return false;
  }
  return true;
}

/**
 * The union of two counter-clockwise rings that share a diagonal a→b in p and b→a in q, or null
 * when they share none. Walks p from b round to a, then q from after a to before b.
 */
function mergeAcross(p: readonly number[], q: readonly number[]): number[] | null {
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    for (let j = 0; j < q.length; j++) {
      if (q[j] !== b || q[(j + 1) % q.length] !== a) continue;
      const out: number[] = [];
      for (let k = 1; k <= p.length; k++) out.push(p[(i + k) % p.length]);
      for (let k = 2; k < q.length; k++) out.push(q[(j + k) % q.length]);
      return out;
    }
  }
  return null;
}

/**
 * The convex pieces of a section, as vertex indices: the triangulation, with two pieces joined
 * across a shared diagonal whenever the joined piece stays convex (Hertel and Mehlhorn). A convex
 * section, the usual slot, is one piece, so a cut by it takes 2 + its sides' planes, not 3 per triangle.
 */
export function convexPieces(section: readonly Vec2[], charge: (n: number) => void): number[][] {
  charge(triangulateCost(section.length));
  const pieces: number[][] = triangulate([section]).map((t) => [...t]);
  let joined = true;
  while (joined) {
    joined = false;
    search: for (let i = 0; i < pieces.length; i++) {
      for (let j = i + 1; j < pieces.length; j++) {
        const m = mergeAcross(pieces[i], pieces[j]);
        if (!m || !isConvexRing(m.map((k) => section[k]))) continue;
        pieces[i] = m;
        pieces.splice(j, 1);
        joined = true;
        break search;
      }
    }
  }
  return pieces;
}

/**
 * The convex pieces of a prism over a section (see convexPieces); together they are the prism. Each
 * piece has its side planes, and end planes at hi and lo along the axis where the prism is finite
 * (null leaves that end open).
 */
export function prismPieces(section: readonly Vec2[], lo: number | null, hi: number | null, f: Frame, m: Mat, charge: (n: number) => void): ConvexPiece[] {
  const out: ConvexPiece[] = [];
  for (const idx of convexPieces(section, charge)) {
    const ring = idx.map((k) => section[k]);
    let area = 0;
    for (let k = 0; k < ring.length; k++) area += ring[k][0] * ring[(k + 1) % ring.length][1] - ring[(k + 1) % ring.length][0] * ring[k][1];
    if (Math.abs(area) < EPS || ring.length < 3) continue;
    const P = idx.map((k) => at(f, 0, section[k]));
    const centre = scale(P.reduce<Vec3>((acc, q) => [acc[0] + q[0], acc[1] + q[1], acc[2] + q[2]], [0, 0, 0]), 1 / P.length);
    const sides: HalfSpace[] = [];
    for (let e = 0; e < P.length; e++) {
      const A = P[e], B = P[(e + 1) % P.length];
      // the side plane holds the edge and the axis; its normal points out of the piece
      let nl = cross(sub(B, A), f.w);
      if (dot(nl, sub(centre, A)) > 0) nl = scale(nl, -1);
      sides.push(halfSpaceOf(m, A, nl));
    }
    if (hi !== null) sides.push(halfSpaceOf(m, scale(f.w, hi), f.w));
    if (lo !== null) sides.push(halfSpaceOf(m, scale(f.w, lo), scale(f.w, -1)));
    out.push(sides);
  }
  return out;
}

/** A pyramid from the section in the local x-y plane to the apex, closed, faces outward. */
export function pyramidFaces(section: readonly Vec2[], apex: Vec3, charge: (n: number) => void): Face[] {
  charge(triangulateCost(section.length));
  const tris = triangulate([section]);
  const B = (i: number): Vec3 => [section[i][0], section[i][1], 0];
  const faces: Face[] = [];
  for (const [a, b, c] of tris) faces.push({ pts: [B(c), B(b), B(a)], material: 0 });
  const n = section.length;
  for (let i = 0; i < n; i++) faces.push({ pts: [B(i), B((i + 1) % n), apex], material: 0 });
  if (signedVolume(faces) < 0) for (const x of faces) x.pts.reverse();
  return faces;
}

/** Faces in the local frame of a cut, as triangles in the part's coordinates. */
function worldTris(faces: readonly Face[], m: Mat): Float64Array {
  return trisOf(faces.map((f) => ({ pts: f.pts.map((p) => apply(m, p)), material: 0 })));
}

/** Opens a cut: its make function gives it, or null (warned by make); the cut is pushed either way. */
function openCut(rt: Runtime, name: string, make: () => Cut | null): void {
  const st = stateOf(rt);
  let cut: Cut | null = null;
  try {
    cut = make();
  } catch (err) {
    rt.warn(`${name}: ${(err as Error).message}`);
  }
  st.cuts.push(cut);
}

/** The plane of a CUTPLANE, in the part's coordinates, kept where its side leaves. */
function planeOf(rt: Runtime, name: string, nums: readonly number[], form: "plain" | "two" | "three"): Cut | null {
  const m = rt.space.current;
  const plain = form === "plain" || (form === "two" && nums.length > 2);
  // no values or one is an angle; CUTPLANE{2} with two values is an angle and its status
  const angleForm = nums.length <= 1 || (form === "two" && nums.length === 2);
  let p: Vec3[];
  if (angleForm) {
    // the plane through the x axis, tilted by the angle from the x-y plane
    const a = ((nums[0] ?? 0) * Math.PI) / 180;
    p = [
      [0, 0, 0],
      [1, 0, 0],
      [0, Math.cos(a), Math.sin(a)],
    ];
  } else if (nums.length === 2) {
    // intercepts x and y, with the plane parallel to z
    p = [
      [nums[0], 0, 0],
      [0, nums[1], 0],
      [nums[0], 0, 1],
    ];
  } else {
    p = [
      [nums[0] ?? 0, 0, 0],
      [0, nums[1] ?? 0, 0],
      [0, 0, nums[2] ?? 0],
    ];
  }
  // side 0 removes the part above the plane, side 1 the part below; plain CUTPLANE ignores it when five values are given
  const side = plain ? (nums.length === 4 ? nums[3] : 0) : (nums[3] ?? 0);
  const w = p.map((q) => apply(m, q));
  let normal = cross(sub(w[1], w[0]), sub(w[2], w[0]));
  if (!(len(normal) > 1e-12)) {
    rt.warn(`${name}: the plane is undefined (two or more zeros)`);
    return null;
  }
  normal = unit(normal);
  // the points' cross product turns with the mirror; the local side's normal is its sign times that
  if (det(m) < 0) normal = scale(normal, -1);
  const above = side >= 0.5 ? scale(normal, -1) : normal;
  return { kind: "plane", n: above, k: dot(above, w[0]) };
}

/** A prism cut from its section (local x, y) between lo and hi along dir; null where lo or hi is open. */
function prismCut(rt: Runtime, section: readonly Vec2[], lo: number | null, hi: number | null, dir: readonly number[]): Cut | null {
  if (section.length < 3 || !(len(dir) > 0)) return null;
  if (lo !== null && hi !== null && !(hi > lo)) return null;
  const pieces = prismPieces(section, lo, hi, frameOf(dir), rt.space.current, (n) => rt.spend(n));
  return pieces.length ? { kind: "convex", pieces } : null;
}

/** The rows of x, y pairs (or wider rows) from `from`, `count` of them, `width` values each. */
function rowsAt(nums: readonly number[], from: number, count: number, width: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < count; i++) {
    const at0 = from + i * width;
    if (at0 + 1 >= nums.length) break;
    out.push([nums[at0], nums[at0 + 1]]);
  }
  return out;
}

const guardedName = (rt: Runtime, name: string, fn: () => void): void => {
  try {
    fn();
  } catch (err) {
    rt.warn(`${name}: ${(err as Error).message}`);
  }
};

// ---- the cut commands ----------------------------------------------------------------------------

const planeCommand =
  (name: string, form: "plain" | "two" | "three"): Command =>
  (rt, args) =>
    openCut(rt, name, () => planeOf(rt, name, rt.numbers(args), form));

/** CUTPOLY n, rows of x, y [, dx, dy, dz]: an infinite prism along z (or the given direction). */
const cutPoly: Command = (rt, args) =>
  openCut(rt, "CUTPOLY", () => {
    const nums = rt.numbers(args);
    const n = Math.round(nums[0] ?? 0);
    const pts = rowsAt(nums, 1, Math.min(n, cornerCap(rt.room())), 2);
    const dir = nums.length >= 1 + 2 * n + 3 ? nums.slice(1 + 2 * n, 4 + 2 * n) : [0, 0, 1];
    return prismCut(rt, pts, null, null, dir);
  });

/** CUTPOLYA n, status, d, rows of x, y, mask [, dx, dy, dz]: a prism from 0 to d, infinite when d is 0. */
const cutPolyA: Command = (rt, args) =>
  openCut(rt, "CUTPOLYA", () => {
    const nums = rt.numbers(args);
    const n = Math.round(nums[0] ?? 0);
    const d = nums[2] ?? 0;
    const pts = rowsAt(nums, 3, Math.min(n, cornerCap(rt.room())), 3);
    const dir = nums.length >= 3 + 3 * n + 3 ? nums.slice(3 + 3 * n, 6 + 3 * n) : [0, 0, 1];
    const [lo, hi]: [number | null, number | null] = d === 0 ? [null, null] : [Math.min(0, d), Math.max(0, d)];
    return prismCut(rt, pts, lo, hi, dir);
  });

/** CUTSHAPE d [, status]: a block d thick along x, unbounded along y and standing above the x-y plane. */
const cutShape: Command = (rt, args) =>
  openCut(rt, "CUTSHAPE", () => {
    const d = rt.numbers(args)[0] ?? 0;
    if (d === 0) return null;
    const m = rt.space.current;
    const lo = Math.min(0, d), hi = Math.max(0, d);
    return {
      kind: "convex",
      pieces: [[halfSpaceOf(m, [hi, 0, 0], [1, 0, 0]), halfSpaceOf(m, [lo, 0, 0], [-1, 0, 0]), halfSpaceOf(m, [0, 0, 0], [0, 0, -1])]],
    };
  });

/** CUTFORM n, method, status, rx, ry, rz, d, rows of x, y, mask [, mat]: a prism, pyramid or wedge. */
const cutForm: Command = (rt, args) =>
  openCut(rt, "CUTFORM", () => {
    const nums = rt.numbers(args);
    const n = Math.round(nums[0] ?? 0);
    const method = Math.round(nums[1] ?? 1);
    const status = Math.round(nums[2] ?? 0);
    const r: Vec3 = [nums[3] ?? 0, nums[4] ?? 0, nums[5] ?? 0];
    const d = nums[6] ?? 0;
    const width = status & 256 ? 4 : 3;
    const section = rowsAt(nums, 7, Math.min(n, cornerCap(rt.room())), width);
    // status bits 8 and 16 set the limit: both clear finite (0 to d), 16 alone semi-infinite (back to -INF), both infinite
    const j4 = (status & 8) !== 0, j5 = (status & 16) !== 0;
    // a null end is open: infinite leaves both, semi-infinite only the end at d
    const [lo, hi]: [number | null, number | null] = j4 && j5 ? [null, null] : !j4 && j5 ? [null, d] : [Math.min(0, d), Math.max(0, d)];
    if (method === 1) return prismCut(rt, section, lo, hi, r);
    if (method === 2) {
      const l = len(r);
      if (!(l > 0)) return null;
      if (section.length < 3) return null;
      return { kind: "pyramid", m: rt.space.current, base: section, apex: j4 && j5 ? null : r, dir: unit(r) };
    }
    rt.warn("CUTFORM: the wedge method is not cut yet");
    return null;
  });

const cutEnd: Command = (rt) => {
  const st = stateOf(rt);
  if (!st.cuts.length) rt.warn("CUTEND without a cut");
  else st.cuts.pop();
};

// ---- groups --------------------------------------------------------------------------------------

/** The inverse of M applied to a body's faces, turned back to the order the body made them in when M mirrors. */
function toLocalHook(m0: Mat): (b: Body) => Body[] {
  const inv = invAffine(m0);
  const flip = det(m0) < 0;
  return (b) => [
    {
      closed: b.closed,
      faces: b.faces.map((f) => {
        const pts = f.pts.map((p) => apply(inv, p));
        if (flip) pts.reverse();
        return { pts, material: f.material };
      }),
    },
  ];
}

/** The name of a group given as a string, a handle or a bare word the script never set. */
function groupKey(rt: Runtime, e: Expr): string | null {
  const v: Value = rt.value(e);
  if (typeof v === "string") return v.toUpperCase();
  if (e.k === "ref" && e.ref.path.length === 0) return e.ref.name.toUpperCase();
  return null;
}

function bodiesOf(rt: Runtime, e: Expr): Body[] {
  const key = groupKey(rt, e);
  if (key === null) {
    rt.warn("group: not a group name");
    return [];
  }
  const bodies = rt.model.groups.get(key);
  if (!bodies) {
    rt.warn(`group: no group ${key}`);
    return [];
  }
  return bodies;
}

function newGroup(rt: Runtime, bodies: Body[]): string {
  const st = stateOf(rt);
  stats.groups++;
  const key = `#GROUP${++st.seq}`;
  rt.model.groups.set(key, bodies);
  return key;
}

/**
 * GROUP "name" … ENDGROUP. A macro called in a group's definition may define groups of its own (a part Archicad writes from a
 * selection calls the parts it is made of inside a group): each is kept apart, and what the macro draws or places goes to the
 * group around it. A cut opened in the definition cuts its bodies; one open around it waits for PLACEGROUP.
 */
const GROUP: Command = (rt, args) => {
  const st = stateOf(rt);
  const model = rt.model;
  const name = (args.length ? rt.string(args[0]) : "").toUpperCase();
  startAgain(rt);
  st.open.push({ hook: model.cut, space: rt.space.snapshot() });
  const from = st.cuts.length;
  const local = toLocalHook(rt.space.current);
  model.cut = (b) => applyCuts(st, b, from).flatMap(local);
  model.defining.push({ name, bodies: [] });
};

const ENDGROUP: Command = (rt) => {
  const st = stateOf(rt);
  const model = rt.model;
  const g = model.defining.pop();
  if (!g) {
    rt.warn("ENDGROUP without a GROUP");
    return;
  }
  startAgain(rt);
  model.groups.set(g.name, g.bodies);
  const began = st.open.pop();
  model.cut = began?.hook ?? st.hook;
  // the transformations a definition leaves on the stack are its own: the script goes on from the stack
  // it had at GROUP (Urinal_macro's cutting cylinder ends its group without DEL)
  if (began) rt.space.reset(began.space);
};

const PLACEGROUP: Command = (rt, args) => {
  if (!args.length) return;
  const bodies = bodiesOf(rt, args[0]);
  stats.placements++;
  for (const b of bodies) rt.model.body(b.faces, b.closed);
};

const KILLGROUP: Command = (rt, args) => {
  if (!args.length) return;
  const key = groupKey(rt, args[0]);
  if (key !== null) rt.model.groups.set(key, []);
};

/** The bodies of a group as closed soups, one each, or null when a body is open (a boolean needs closed operands). */
function soupsOf(bodies: readonly Body[]): Float64Array[] | null {
  if (bodies.some((b) => !b.closed)) return null;
  return bodies.map((b) => trisOf(b.faces));
}

type Op = "add" | "sub" | "isect";

/** ADDGROUP, SUBGROUP, ISECTGROUP: the boolean of two groups, as a new group. */
function operate(rt: Runtime, args: readonly Expr[], op: Op): Value {
  const st = stateOf(rt);
  const b1 = args.length > 0 ? bodiesOf(rt, args[0]) : [];
  const b2 = args.length > 1 ? bodiesOf(rt, args[1]) : [];
  const trailing = rt.numbers(args, 2);
  const materialId = Math.round(trailing[1] ?? 0);
  let out: Body[];
  if (!b1.length || !b2.length) {
    // with an empty operand a sum is the other one, a difference is the first one, an intersection nothing
    out = op === "add" ? [...b1, ...b2] : op === "sub" ? b1.slice() : [];
  } else {
    out = booleanBodies(st, op, b1, b2, materialId);
  }
  return newGroup(rt, out);
}

/** What is left of an open surface outside each closed cutter, one after another. */
function trimmedByAll(surface: Float64Array, cutters: readonly Float64Array[]): { triangles: Float64Array } | null {
  let left: { triangles: Float64Array } | null = { triangles: surface };
  for (const c of cutters) if (left?.triangles.length) left = trimmedMesh(left.triangles, c, false);
  return left;
}

/**
 * The boolean of two groups' bodies. A difference and an intersection are taken of each body of the first group by itself:
 * its bodies may touch (a window frame's four members, mitred or butted), and a soup with two faces back to back is no solid.
 * An open body of the first group (a sheet, as Roof Surfacer's standing seams) keeps the part of its surface outside the
 * second group's solids, or inside them, and stays open.
 */
function booleanBodies(st: State, op: Op, b1: Body[], b2: Body[], materialId: number): Body[] {
  const fallback = (): Body[] => {
    stats.fallbacks++;
    st.warn(`group ${op}: a group is open or the boolean failed, the groups are kept as they are`);
    if (op === "add") return [...b1, ...b2];
    if (op === "sub") return b1.slice();
    return [];
  };
  const s1 = op === "add" ? soupsOf(b1) : b1.map((b) => trisOf(b.faces)), s2 = soupsOf(b2);
  if (!s1 || !s2) return fallback();
  st.spend([...s1, ...s2].reduce((n, s) => n + s.length, 0) / 9);
  const res: ({ triangles: Float64Array } | null)[] = [];
  try {
    if (op === "add") res.push(unionMeshes([...s1, ...s2]));
    else if (op === "sub") s1.forEach((s, i) => res.push(b1[i].closed ? subtractMeshes(s, s2) : trimmedByAll(s, s2)));
    else {
      const tool = s2.length > 1 ? unionMeshes(s2) : { triangles: s2[0] };
      s1.forEach((s, i) => res.push(tool && (b1[i].closed ? intersectMeshes([s, tool.triangles]) : trimmedMesh(s, tool.triangles, true))));
    }
  } catch (err) {
    st.warn(`group ${op}: ${(err as Error).message}`);
    return fallback();
  }
  if (res.some((x) => !x)) return fallback();
  stats.booleans++;
  const fb = materialId > 0 ? materialId : (b1[0]?.faces[0]?.material ?? 0);
  const sets = [b1.flatMap((b) => b.faces), b2.flatMap((b) => b.faces)];
  return res.map((x, i) => ({ faces: meshFaces(x!.triangles, sets, fb), closed: op === "add" || b1[i].closed })).filter((b) => b.faces.length);
}

/**
 * CREATEGROUPWITHMATERIAL(group, what, pen, material): a new group of the group's bodies, in another pen (`what` has 1), which
 * bodies don't keep, or all in one material (`what` has 2).
 */
const recoloured: Fn = (rt, args) => {
  const bodies = args.length ? bodiesOf(rt, args[0]) : [];
  const n = rt.numbers(args, 1);
  const material = Math.round(n[2] ?? 0);
  const one = Math.floor(Math.round(n[0] ?? 0) / 2) % 2 === 1 && material > 0;
  return newGroup(rt, one ? bodies.map((b) => ({ closed: b.closed, faces: b.faces.map((f) => ({ pts: f.pts, material })) })) : bodies.slice());
};

/** SWEEPGROUP and ISECTLINES are not built yet: the group comes back as its first operand, or empty. */
function notBuilt(rt: Runtime, args: readonly Expr[], name: string): Value {
  rt.warn(`${name} is not built yet`);
  const bodies = args.length ? bodiesOf(rt, args[0]).slice() : [];
  return newGroup(rt, bodies);
}

const groupFunction =
  (name: string, op: Op): Fn =>
  (rt, args) => {
    let out: Value = 0;
    guardedName(rt, name, () => {
      out = operate(rt, args, op);
    });
    return out;
  };

// ---- registration -------------------------------------------------------------------------------

registerCommands({
  CUTPLANE: planeCommand("CUTPLANE", "plain"),
  "CUTPLANE{2}": planeCommand("CUTPLANE{2}", "two"),
  "CUTPLANE{3}": planeCommand("CUTPLANE{3}", "three"),
  CUTPOLY: cutPoly,
  CUTPOLYA: cutPolyA,
  CUTSHAPE: cutShape,
  CUTFORM: cutForm,
  "CUTFORM{2}": cutForm,
  CUTEND: cutEnd,
  GROUP,
  ENDGROUP,
  PLACEGROUP,
  KILLGROUP,
});

// The group functions are expressions, so they go in the interpreter's function table, which looks a
// name up without its {n} suffix; the base names cover every version.
functions.set("ADDGROUP", groupFunction("ADDGROUP", "add"));
functions.set("SUBGROUP", groupFunction("SUBGROUP", "sub"));
functions.set("ISECTGROUP", groupFunction("ISECTGROUP", "isect"));
functions.set("CREATEGROUPWITHMATERIAL", recoloured);
functions.set("ISECTLINES", (rt, args) => {
  let out: Value = 0;
  guardedName(rt, "ISECTLINES", () => {
    out = notBuilt(rt, args, "ISECTLINES");
  });
  return out;
});
functions.set("SWEEPGROUP", (rt, args) => {
  let out: Value = 0;
  guardedName(rt, "SWEEPGROUP", () => {
    out = notBuilt(rt, args, "SWEEPGROUP");
  });
  return out;
});
