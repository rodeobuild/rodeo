// The pure geometry of the CAD plug-in LISP commands (modify.ts, draw.ts): which side of a directed segment a point lies
// on, the distance from a point to a segment, the start and sweep of an arc, the arc through a radius, and the trim of a
// line at a point. Points are plain numbers ([x, y, z]), with no editor, document or message in them: the commands keep
// their parsing, the guest document and their messages, and call these. Each export runs in the geom module
// (rust/src/lisp_commands.rs, module 28, ops 2800 to 2805) once a program hands the module over, and in its ...Ts body until
// then or if the module traps; the values are the same to the bit.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export type V3 = readonly [number, number, number];

const TAU = 2 * Math.PI;

const angleRad = (a: readonly number[], b: readonly number[]): number => Math.atan2((b[1] ?? 0) - (a[1] ?? 0), (b[0] ?? 0) - (a[0] ?? 0));
const dist2 = (a: readonly number[], b: readonly number[]): number => Math.hypot((a[0] ?? 0) - (b[0] ?? 0), (a[1] ?? 0) - (b[1] ?? 0));
const degOf = (r: number): number => (r * 180) / Math.PI;
const turn2 = (r: number): number => ((r % TAU) + TAU) % TAU;

// ---- sides and distances -----------------------------------------------------------------------

/** The side of a directed segment a point lies on: +1 left, -1 right. */
export function sideOfTs(a: readonly number[], b: readonly number[], p: readonly number[]): number {
  const dx = (b[0] ?? 0) - (a[0] ?? 0);
  const dy = (b[1] ?? 0) - (a[1] ?? 0);
  const cross = dx * ((p[1] ?? 0) - (a[1] ?? 0)) - dy * ((p[0] ?? 0) - (a[0] ?? 0));
  return cross >= 0 ? 1 : -1;
}

/** The distance from a point to a segment (a, b), in the plane. */
export function distToSegmentTs(p: readonly number[], a: readonly number[], b: readonly number[]): number {
  const dx = (b[0] ?? 0) - (a[0] ?? 0);
  const dy = (b[1] ?? 0) - (a[1] ?? 0);
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, (((p[0] ?? 0) - (a[0] ?? 0)) * dx + ((p[1] ?? 0) - (a[1] ?? 0)) * dy) / l2));
  return Math.hypot((a[0] ?? 0) + t * dx - (p[0] ?? 0), (a[1] ?? 0) + t * dy - (p[1] ?? 0));
}

/** The side of a directed segment each point of a list lies on (+1 left, -1 right). */
export function sideOf(a: readonly number[], b: readonly number[], p: readonly number[]): number {
  SIDE_IN[0] = a[0] ?? 0;
  SIDE_IN[1] = a[1] ?? 0;
  SIDE_IN[2] = b[0] ?? 0;
  SIDE_IN[3] = b[1] ?? 0;
  SIDE_IN[4] = p[0] ?? 0;
  SIDE_IN[5] = p[1] ?? 0;
  const out = wasm.fastNumber(2800, SIDE_IN);
  return out === NO_WASM ? sideOfTs(a, b, p) : out;
}
/** sideOf's six numbers for the fast lane, kept from call to call. */
const SIDE_IN = new Float64Array(6);

/** The distance from a point to a segment, in the plane. */
export function distToSegment(p: readonly number[], a: readonly number[], b: readonly number[]): number {
  const out = wasm.call(2801, [Float64Array.of(p[0] ?? 0, p[1] ?? 0, a[0] ?? 0, a[1] ?? 0, b[0] ?? 0, b[1] ?? 0)]);
  return out === NO_WASM ? distToSegmentTs(p, a, b) : (out as number);
}

/** The distance from one point to each segment of a polyline, the segments as (ax, ay, bx, by) in a row: the batch form. */
export function distsToSegmentsTs(p: readonly number[], segs: readonly (readonly number[])[]): number[] {
  return segs.map((s) => distToSegmentTs(p, [s[0] ?? 0, s[1] ?? 0], [s[2] ?? 0, s[3] ?? 0]));
}

export function distsToSegments(p: readonly number[], segs: readonly (readonly number[])[]): number[] {
  const flat = new Float64Array(segs.length * 4);
  segs.forEach((s, i) => {
    flat[4 * i] = s[0] ?? 0;
    flat[4 * i + 1] = s[1] ?? 0;
    flat[4 * i + 2] = s[2] ?? 0;
    flat[4 * i + 3] = s[3] ?? 0;
  });
  const out = wasm.call(2805, [Float64Array.of(p[0] ?? 0, p[1] ?? 0), flat]);
  return out === NO_WASM ? distsToSegmentsTs(p, segs) : Array.from(out as Float64Array);
}

// ---- arcs ----------------------------------------------------------------------------------------

/** Start and sweep (degrees) of the counter-clockwise arc from s to e about c. */
export function sweepCcwTs(c: readonly number[], s: readonly number[], e: readonly number[]): { start: number; sweep: number } {
  const a1 = angleRad(c, s);
  return { start: degOf(a1), sweep: degOf(turn2(angleRad(c, e) - a1)) };
}

/** The arc from s to e of radius r whose centre lies to the left of s to e (the minor arc counter-clockwise); null when there is none. */
export function arcWithRadiusTs(s: V3, e: V3, r: number): { c: V3; start: number; sweep: number } | null {
  const h = dist2(s, e) / 2;
  if (h <= 0 || h > r + 1e-9) return null;
  const d = Math.sqrt(Math.max(0, r * r - h * h));
  const len = dist2(s, e);
  const nx = -(e[1] - s[1]) / len;
  const ny = (e[0] - s[0]) / len;
  const c: V3 = [(s[0] + e[0]) / 2 + nx * d, (s[1] + e[1]) / 2 + ny * d, s[2]];
  return { c, ...sweepCcwTs(c, s, e) };
}

export function sweepCcw(c: readonly number[], s: readonly number[], e: readonly number[]): { start: number; sweep: number } {
  const out = wasm.call(2802, [Float64Array.of(c[0] ?? 0, c[1] ?? 0, s[0] ?? 0, s[1] ?? 0, e[0] ?? 0, e[1] ?? 0)]);
  if (out === NO_WASM) return sweepCcwTs(c, s, e);
  const v = out as Float64Array;
  return { start: v[0] ?? NaN, sweep: v[1] ?? NaN };
}

export function arcWithRadius(s: V3, e: V3, r: number): { c: V3; start: number; sweep: number } | null {
  const out = wasm.call(2803, [Float64Array.of(s[0], s[1], s[2], e[0], e[1], e[2], r)]);
  if (out === NO_WASM) return arcWithRadiusTs(s, e, r);
  const v = out as Float64Array;
  if (v.length === 0) return null;
  return { c: [v[0] ?? NaN, v[1] ?? NaN, v[2] ?? NaN], start: v[3] ?? NaN, sweep: v[4] ?? NaN };
}

// ---- lines ---------------------------------------------------------------------------------------

/** The line (a, b) cut at point t, keeping the part that holds the pick point. */
export function trimLineTs(a: V3, b: V3, t: V3, pick: V3): { a: V3; b: V3 } {
  const d = [b[0] - a[0], b[1] - a[1]];
  const len2 = d[0] * d[0] + d[1] * d[1];
  const param = (p: V3): number => ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / len2;
  return param(pick) > param(t) ? { a: [...t], b: [...b] } : { a: [...a], b: [...t] };
}

export function trimLine(a: V3, b: V3, t: V3, pick: V3): { a: V3; b: V3 } {
  const out = wasm.call(2804, [Float64Array.of(...a, ...b, ...t, ...pick)]);
  if (out === NO_WASM) return trimLineTs(a, b, t, pick);
  const v = out as Float64Array;
  return { a: [v[0] ?? NaN, v[1] ?? NaN, v[2] ?? NaN], b: [v[3] ?? NaN, v[4] ?? NaN, v[5] ?? NaN] };
}

// ---- the helpers the rest of the commands share (engine.ts's, copied: the package imports nothing from the editor) ----

const DEG = Math.PI / 180;
const sub3 = (a: readonly number[], b: readonly number[]): V3 => [(a[0] ?? 0) - (b[0] ?? 0), (a[1] ?? 0) - (b[1] ?? 0), (a[2] ?? 0) - (b[2] ?? 0)];
const mod360 = (d: number): number => ((d % 360) + 360) % 360;
const angleDeg = (c: readonly number[], p: readonly number[]): number => mod360(Math.atan2((p[1] ?? 0) - (c[1] ?? 0), (p[0] ?? 0) - (c[0] ?? 0)) / DEG);
const dot2 = (u: readonly number[], v: readonly number[]): number => (u[0] ?? 0) * (v[0] ?? 0) + (u[1] ?? 0) * (v[1] ?? 0);
const cross2 = (u: readonly number[], v: readonly number[]): number => (u[0] ?? 0) * (v[1] ?? 0) - (u[1] ?? 0) * (v[0] ?? 0);
const EPS = 1e-9;

/** The point where the line p + t u meets the line q + s v, in the plane (z of p); null when they are parallel. */
export function crossLinesTs(p: readonly number[], u: readonly number[], q: readonly number[], v: readonly number[]): V3 | null {
  const den = (u[0] ?? 0) * (v[1] ?? 0) - (u[1] ?? 0) * (v[0] ?? 0);
  if (Math.abs(den) < 1e-12) return null;
  const dx = (q[0] ?? 0) - (p[0] ?? 0);
  const dy = (q[1] ?? 0) - (p[1] ?? 0);
  const t = (dx * (v[1] ?? 0) - dy * (v[0] ?? 0)) / den;
  return [(p[0] ?? 0) + t * (u[0] ?? 0), (p[1] ?? 0) + t * (u[1] ?? 0), p[2] ?? 0];
}

/** The circumcentre of three points in the plane (z of a); null when they are collinear. */
function circumcentreTs(a: readonly number[], b: readonly number[], c: readonly number[]): V3 | null {
  const ax = a[0] ?? 0;
  const ay = a[1] ?? 0;
  const bx = b[0] ?? 0;
  const by = b[1] ?? 0;
  const cx = c[0] ?? 0;
  const cy = c[1] ?? 0;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-12) return null;
  const a2 = ax * ax + ay * ay;
  const b2 = bx * bx + by * by;
  const c2 = cx * cx + cy * cy;
  return [(a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d, (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d, a[2] ?? 0];
}

// ---- arcs through three points -----------------------------------------------------------------------

/** The arc through three points: its centre, radius, start and sweep (degrees, counter-clockwise); null when they are collinear. */
export function arcThroughTs(s: V3, b: V3, e: V3): { c: V3; r: number; start: number; sweep: number } | null {
  const c = circumcentreTs(s, b, e);
  if (c === null) return null;
  const a1 = angleRad(c, s);
  const a2 = angleRad(c, b);
  const a3 = angleRad(c, e);
  const sw = turn2(a3 - a1);
  if (turn2(a2 - a1) < sw) return { c, r: dist2(c, s), start: degOf(a1), sweep: degOf(sw) };
  return { c, r: dist2(c, s), start: degOf(a3), sweep: degOf(turn2(a1 - a3)) };
}

export function arcThrough(s: V3, b: V3, e: V3): { c: V3; r: number; start: number; sweep: number } | null {
  const out = wasm.call(2806, [Float64Array.of(s[0], s[1], s[2], b[0], b[1], b[2], e[0], e[1], e[2])]);
  if (out === NO_WASM) return arcThroughTs(s, b, e);
  const v = out as Float64Array;
  if (v.length === 0) return null;
  return { c: [v[0] ?? NaN, v[1] ?? NaN, v[2] ?? NaN], r: v[3] ?? NaN, start: v[4] ?? NaN, sweep: v[5] ?? NaN };
}

// ---- offsets ---------------------------------------------------------------------------------------

/** A shape the offset reads: a line, a circle, an arc (its angles already defaulted) or a polyline. */
export type Shape2 =
  | { readonly kind: "line"; readonly a: V3; readonly b: V3 }
  | { readonly kind: "circle"; readonly center: V3; readonly radius: number }
  | { readonly kind: "arc"; readonly center: V3; readonly radius: number; readonly start: number; readonly sweep: number }
  | { readonly kind: "polyline"; readonly points: readonly V3[]; readonly closed: boolean };

/** The parallel of a shape at distance d on the side of `side`, as the new shape's data; null when the kind is not offset. */
export function offsetShapeTs(e: Shape2, d: number, side: V3): Shape2 | null {
  if (e.kind === "line") {
    const [a, b] = [e.a, e.b];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len === 0) return null;
    const nx = -dy / len;
    const ny = dx / len;
    const s = (side[0] - a[0]) * nx + (side[1] - a[1]) * ny >= 0 ? 1 : -1;
    const ox = nx * d * s;
    const oy = ny * d * s;
    return { kind: "line", a: [a[0] + ox, a[1] + oy, a[2]], b: [b[0] + ox, b[1] + oy, b[2]] };
  }
  if (e.kind === "circle" || e.kind === "arc") {
    const inside = dist2(side, e.center) < e.radius;
    const r = inside ? e.radius - d : e.radius + d;
    if (r <= 0) return null;
    if (e.kind === "circle") return { kind: "circle", center: e.center, radius: r };
    return { kind: "arc", center: e.center, radius: r, start: e.start, sweep: e.sweep };
  }
  if (e.kind === "polyline" && e.points.length >= 2) {
    const pts = e.points;
    const n = pts.length;
    const closed = e.closed;
    const segs = closed ? n : n - 1;
    // the side is the one of the segment nearest the side point
    let best = Infinity;
    let s = 1;
    for (let i = 0; i < segs; i++) {
      const p = pts[i] as V3;
      const q = pts[(i + 1) % n] as V3;
      const dd = distToSegmentTs(side, p, q);
      if (dd < best) {
        best = dd;
        s = sideOfTs(p, q, side);
      }
    }
    const dirs: { p: V3; ux: number; uy: number; nx: number; ny: number }[] = [];
    for (let i = 0; i < segs; i++) {
      const p = pts[i] as V3;
      const q = pts[(i + 1) % n] as V3;
      const len = dist2(p, q);
      if (len === 0) return null;
      const ux = (q[0] - p[0]) / len;
      const uy = (q[1] - p[1]) / len;
      dirs.push({ p, ux, uy, nx: -uy * s, ny: ux * s });
    }
    const out: V3[] = [];
    for (let i = 0; i < n; i++) {
      const prev = closed ? dirs[(i - 1 + segs) % segs] : dirs[i - 1];
      const next = closed ? dirs[i % segs] : dirs[i];
      const at = pts[i] as V3;
      if (!prev && next) out.push([at[0] + next.nx * d, at[1] + next.ny * d, at[2]]);
      else if (prev && !next) out.push([at[0] + prev.nx * d, at[1] + prev.ny * d, at[2]]);
      else if (prev && next) {
        const x = crossLinesTs([at[0] + prev.nx * d, at[1] + prev.ny * d, at[2]], [prev.ux, prev.uy, 0], [at[0] + next.nx * d, at[1] + next.ny * d, at[2]], [next.ux, next.uy, 0]);
        out.push(x ?? [at[0] + next.nx * d, at[1] + next.ny * d, at[2]]);
      }
    }
    return { kind: "polyline", points: out, closed };
  }
  return null;
}

/** Encodes a shape for the module: kind 0 line (a, b), 1 circle (centre, radius), 2 arc (centre, radius, start, sweep), 3 polyline (closed, n, points). */
function encodeShape(e: Shape2): number[] {
  switch (e.kind) {
    case "line":
      return [0, ...e.a, ...e.b];
    case "circle":
      return [1, ...e.center, e.radius];
    case "arc":
      return [2, ...e.center, e.radius, e.start, e.sweep];
    case "polyline":
      return [3, e.closed ? 1 : 0, e.points.length, ...e.points.flat()];
  }
}

export function offsetShape(e: Shape2, d: number, side: V3): Shape2 | null {
  const out = wasm.call(2807, [Float64Array.of(...encodeShape(e)), Float64Array.of(side[0], side[1], side[2], d)]);
  if (out === NO_WASM) return offsetShapeTs(e, d, side);
  const v = out as Float64Array;
  if (v.length === 0) return null;
  const pt = (i: number): V3 => [v[i] ?? NaN, v[i + 1] ?? NaN, v[i + 2] ?? NaN];
  switch (v[0]) {
    case 0:
      return { kind: "line", a: pt(1), b: pt(4) };
    case 1:
      return { kind: "circle", center: pt(1), radius: v[4] ?? NaN };
    case 2:
      return { kind: "arc", center: pt(1), radius: v[4] ?? NaN, start: v[5] ?? NaN, sweep: v[6] ?? NaN };
    default: {
      const n = v[2] ?? 0;
      const points: V3[] = [];
      for (let i = 0; i < n; i++) points.push(pt(3 + 3 * i));
      return { kind: "polyline", points, closed: v[1] === 1 };
    }
  }
}

// ---- joins and corners -------------------------------------------------------------------------------

/**
 * Joins the open pieces (point lists) whose ends meet onto the first one: the points, whether it closed, and the pool indexes
 * used. A piece joins once: pieces with the same group (the same object picked twice) are skipped after one of them joins.
 */
export function joinChainsTs(first: readonly V3[], pool: readonly (readonly V3[])[], groups: readonly number[] = pool.map((_, k) => k)): { points: V3[]; closed: boolean; used: number[] } {
  const TOL = 1e-6;
  const near = (p: readonly number[], q: readonly number[]): boolean => dist2(p, q) <= TOL;
  let chain: V3[] = [...first];
  const used: number[] = [];
  let grew = true;
  while (grew) {
    grew = false;
    for (let k = 0; k < pool.length; k++) {
      if (used.some((u) => groups[u] === groups[k])) continue;
      const p = pool[k] as readonly V3[];
      const s = chain[0] as V3;
      const t = chain[chain.length - 1] as V3;
      const ps = p[0] as V3;
      const pe = p[p.length - 1] as V3;
      if (near(t, ps)) chain = [...chain, ...p.slice(1)];
      else if (near(t, pe)) chain = [...chain, ...p.slice(0, -1).reverse()];
      else if (near(s, pe)) chain = [...p.slice(0, -1), ...chain];
      else if (near(s, ps)) chain = [...p.slice(1).reverse(), ...chain];
      else continue;
      used.push(k);
      grew = true;
    }
  }
  if (used.length === 0) return { points: chain, closed: false, used };
  const closed = chain.length > 2 && near(chain[0] as V3, chain[chain.length - 1] as V3);
  return { points: closed ? chain.slice(0, -1) : chain, closed, used };
}

export function joinChains(first: readonly V3[], pool: readonly (readonly V3[])[], groups: readonly number[] = pool.map((_, k) => k)): { points: V3[]; closed: boolean; used: number[] } {
  const flat = (pts: readonly V3[]): number[] => pts.flat();
  const out = wasm.call(2808, [Float64Array.of(...flat(first)), Float64Array.of(...pool.flatMap(flat)), Float64Array.of(...pool.map((p) => p.length)), Float64Array.of(...groups)]);
  if (out === NO_WASM) return joinChainsTs(first, pool, groups);
  const v = out as Float64Array;
  const nUsed = v[0] ?? 0;
  const closed = v[1] === 1;
  const nPts = v[2] ?? 0;
  const points: V3[] = [];
  for (let i = 0; i < nPts; i++) points.push([v[3 + 3 * i] ?? NaN, v[4 + 3 * i] ?? NaN, v[5 + 3 * i] ?? NaN]);
  const usedAt = 3 + 3 * nPts;
  const used: number[] = [];
  for (let i = 0; i < nUsed; i++) used.push(v[usedAt + i] ?? NaN);
  return { points, closed, used };
}

/** The corner of two lines (their meeting point and each line's unit direction towards its picked side); null when they don't meet. */
export function cornerTs(l1a: V3, l1b: V3, l2a: V3, l2b: V3, pickA: V3, pickB: V3): { i: V3; u1: V3; u2: V3 } | null {
  const i = crossLinesTs(l1a, sub3(l1b, l1a), l2a, sub3(l2b, l2a));
  if (i === null) return null;
  const dir = (a: V3, b: V3, pick: V3): V3 => {
    const d = sub3(b, a);
    const len = Math.hypot(d[0], d[1]);
    const u: V3 = [d[0] / len, d[1] / len, 0];
    const side = (pick[0] - i[0]) * u[0] + (pick[1] - i[1]) * u[1];
    return side >= 0 ? u : [-u[0], -u[1], 0];
  };
  return { i, u1: dir(l1a, l1b, pickA), u2: dir(l2a, l2b, pickB) };
}

export function corner(l1a: V3, l1b: V3, l2a: V3, l2b: V3, pickA: V3, pickB: V3): { i: V3; u1: V3; u2: V3 } | null {
  const out = wasm.call(2809, [Float64Array.of(...l1a, ...l1b, ...l2a, ...l2b, ...pickA, ...pickB)]);
  if (out === NO_WASM) return cornerTs(l1a, l1b, l2a, l2b, pickA, pickB);
  const v = out as Float64Array;
  if (v.length === 0) return null;
  const pt = (i: number): V3 => [v[i] ?? NaN, v[i + 1] ?? NaN, v[i + 2] ?? NaN];
  return { i: pt(0), u1: pt(3), u2: pt(6) };
}

// ---- rings --------------------------------------------------------------------------------------------

/** Triangle faces (x y z of three corners each) of a disc, or of a ring between two circles. */
export function ringFacesTs(centre: readonly number[], inner: number, outer: number, segments = 48): number[][] {
  const faces: number[][] = [];
  const pt = (r: number, i: number): number[] => {
    const t = (2 * Math.PI * i) / segments;
    return [centre[0]! + r * Math.cos(t), centre[1]! + r * Math.sin(t), centre[2]!];
  };
  for (let i = 0; i < segments; i++) {
    const o0 = pt(outer, i);
    const o1 = pt(outer, i + 1);
    if (inner <= 0) {
      faces.push([...centre, ...o0, ...o1]);
    } else {
      const i0 = pt(inner, i);
      const i1 = pt(inner, i + 1);
      faces.push([...o0, ...o1, ...i1], [...o0, ...i1, ...i0]);
    }
  }
  return faces;
}

export function ringFaces(centre: V3, inner: number, outer: number, segments = 48): number[][] {
  const out = wasm.call(2810, [Float64Array.of(centre[0], centre[1], centre[2], inner, outer, segments)]);
  if (out === NO_WASM) return ringFacesTs(centre, inner, outer, segments);
  const v = out as Float64Array;
  const faces: number[][] = [];
  for (let i = 0; i + 9 <= v.length; i += 9) faces.push(Array.from(v.subarray(i, i + 9)));
  return faces;
}

// ---- hits and pieces of lines -----------------------------------------------------------------------

/** A cutting edge: a straight piece, or an arc (centre, radius, start and sweep in degrees). */
export type Edge = { readonly kind: "seg"; readonly a: V3; readonly b: V3 } | { readonly kind: "arc"; readonly c: V3; readonly r: number; readonly start: number; readonly sweep: number };

const along = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Where the line a to b meets each edge, as parameters t on that line (a at 0, b at 1), sorted. */
export function hitsOnLineTs(a: V3, b: V3, edges: readonly Edge[]): number[] {
  const d = sub3(b, a);
  const out: number[] = [];
  for (const ed of edges) {
    if (ed.kind === "seg") {
      const e = sub3(ed.b, ed.a);
      const den = cross2(d, e);
      if (Math.abs(den) < EPS) continue;
      const w = sub3(ed.a, a);
      const t = cross2(w, e) / den;
      const u = cross2(w, d) / den;
      if (u >= -EPS && u <= 1 + EPS) out.push(t);
    } else {
      const f = sub3(a, ed.c);
      const A = dot2(d, d);
      if (A < EPS) continue;
      const B = 2 * dot2(d, f);
      const C = dot2(f, f) - ed.r * ed.r;
      const disc = B * B - 4 * A * C;
      if (disc < -EPS) continue;
      const root = Math.sqrt(Math.max(0, disc));
      for (const t of [(-B - root) / (2 * A), (-B + root) / (2 * A)]) {
        const p = along(a, b, t);
        const rel = mod360(angleDeg(ed.c, p) - ed.start);
        if (rel <= ed.sweep + 1e-7 || ed.sweep >= 360) out.push(t);
      }
    }
  }
  return out.sort((x, y) => x - y);
}

/** The line a to b cut to its part between parameters lo and hi as pieces: before lo, and after hi. */
export function linePiecesTs(a: V3, b: V3, lo: number, hi: number): { a: V3; b: V3 }[] {
  const out: { a: V3; b: V3 }[] = [];
  if (lo > EPS) out.push({ a, b: along(a, b, lo) });
  if (hi < 1 - EPS) out.push({ a: along(a, b, hi), b });
  return out;
}

export function hitsOnLine(a: V3, b: V3, edges: readonly Edge[]): number[] {
  const flat: number[] = [];
  for (const ed of edges) {
    if (ed.kind === "seg") flat.push(0, ...ed.a, ...ed.b);
    else flat.push(1, ...ed.c, ed.r, ed.start, ed.sweep);
  }
  const out = wasm.call(2811, [Float64Array.of(a[0], a[1], a[2], b[0], b[1], b[2]), Float64Array.from(flat)]);
  if (out === NO_WASM) return hitsOnLineTs(a, b, edges);
  return Array.from(out as Float64Array);
}

export function linePieces(a: V3, b: V3, lo: number, hi: number): { a: V3; b: V3 }[] {
  const out = wasm.call(2812, [Float64Array.of(a[0], a[1], a[2], b[0], b[1], b[2], lo, hi)]);
  if (out === NO_WASM) return linePiecesTs(a, b, lo, hi);
  const v = out as Float64Array;
  const pieces: { a: V3; b: V3 }[] = [];
  for (let i = 0; i + 6 <= v.length; i += 6) pieces.push({ a: [v[i] ?? NaN, v[i + 1] ?? NaN, v[i + 2] ?? NaN], b: [v[i + 3] ?? NaN, v[i + 4] ?? NaN, v[i + 5] ?? NaN] });
  return pieces;
}

// ---- intersections of lines in the plane (the LISP core's INTERSECT) -------------------------------

/** Intersection of the lines p1p2 and p3p4 (x and y); with a segment check when onSeg is set. */
export function intersectPtsTs(p1: readonly number[], p2: readonly number[], p3: readonly number[], p4: readonly number[], onSeg: boolean): [number, number] | null {
  const [x1, y1] = p1;
  const [x2, y2] = p2;
  const [x3, y3] = p3;
  const [x4, y4] = p4;
  const den = (x1! - x2!) * (y3! - y4!) - (y1! - y2!) * (x3! - x4!);
  if (den === 0) return null;
  const t = ((x1! - x3!) * (y3! - y4!) - (y1! - y3!) * (x3! - x4!)) / den;
  const u = -((x1! - x2!) * (y1! - y3!) - (y1! - y2!) * (x1! - x3!)) / den;
  if (onSeg && (t < 0 || t > 1 || u < 0 || u > 1)) return null;
  return [x1! + t * (x2! - x1!), y1! + t * (y2! - y1!)];
}

export function intersectPts(p1: readonly number[], p2: readonly number[], p3: readonly number[], p4: readonly number[], onSeg: boolean): [number, number] | null {
  const out = wasm.call(2813, [Float64Array.of(p1[0]!, p1[1]!, p2[0]!, p2[1]!, p3[0]!, p3[1]!, p4[0]!, p4[1]!, onSeg ? 1 : 0)]);
  if (out === NO_WASM) return intersectPtsTs(p1, p2, p3, p4, onSeg);
  const v = out as Float64Array;
  if (v.length === 0) return null;
  return [v[0] ?? NaN, v[1] ?? NaN];
}
