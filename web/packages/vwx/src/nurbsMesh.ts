// A NURBS surface (type 113) that has no body beside it, drawn from its own points and knots. Vectorworks keeps the edges
// and faces it draws a surface with in its body (114), but the plug-ins that make their objects by script (a lighting
// device's beam, a roadway) leave their surfaces without one, and Vectorworks draws those all the same, whole. One with
// curves it is trimmed by (111) and no body is one Vectorworks couldn't trim, and draws nothing of: so does this.
// nurbs_mesh.rs is the same in Rust, number for number (vwxNurbsSurface.check.ts).
//
// The record (FORMAT.md §3D): u32 counts of points along u and v at +0x98, of knots at +0xa0, the degrees at +0xa8, then
// from +0xb0 the points, x w, y w, z w, w, those along v together, then the u knots and the v knots.

import { f64, u32 } from "./bytes.ts";
import { NURBS_SURFACE, type SurfacePart } from "./nurbsSurface.ts";

const BODY = 114;
const TRIM = 111;
const COUNTS = 0x98;
const POINTS = 0xb0;
/** steps to a span of knots across a curved way, and with more cells than MAX_CELLS */
const STEPS = 8;
const FEW_STEPS = 2;
const MAX_CELLS = 65_536;
const MAX_DEGREE = 64;
/** a side this close to another is a seam, and one this short is a point, mm */
const SAME = 1e-3;

/** Whether a record is a surface to draw from its points: no body, and nothing it is trimmed by. */
export function isBareSurface(type: number, parts: readonly Pick<SurfacePart, "type">[]): boolean {
  return type === NURBS_SURFACE && !parts.some((c) => c.type === BODY || c.type === TRIM);
}

/** One way across a surface: its degree, its count of points and its knots. */
interface Way {
  degree: number;
  n: number;
  knots: number[];
}

/** The parameters along a way: each knot between its ends, with `steps` to a span when it curves. */
function stops(w: Way, steps: number): number[] {
  const out = [w.knots[w.degree]!];
  for (let i = w.degree; i < w.n; i++) {
    const [a, b] = [w.knots[i]!, w.knots[i + 1]!];
    if (!(b > a)) continue;
    const k = w.degree > 1 ? steps : 1;
    for (let s = 1; s < k; s++) out.push(a + ((b - a) * s) / k);
    out.push(b);
  }
  return out;
}

/** The first of the points that bear on a parameter, and how much each of them (degree + 1) does. */
function bearing(w: Way, t: number): { from: number; by: number[] } {
  const { degree: p, n, knots } = w;
  let j = p;
  while (j < n - 1 && knots[j + 1]! <= t) j++;
  const by = [1];
  for (let k = 1; k <= p; k++) {
    let carried = 0;
    for (let q = 0; q < k; q++) {
      const right = knots[j + q + 1]! - t;
      const left = t - knots[j + 1 - k + q]!;
      const share = right + left === 0 ? 0 : by[q]! / (right + left);
      by[q] = carried + right * share;
      carried = left * share;
    }
    by.push(carried);
  }
  return { from: j - p, by };
}

/** A surface's points where its stops across u and v meet, x, y, z each, those along v together. */
interface Grid {
  nu: number;
  nv: number;
  at: Float64Array;
}

/** The grid a surface is drawn by, or null when its record doesn't read. */
function gridOf(d: Uint8Array): Grid | null {
  if (d.length < POINTS) return null;
  const [nu, nv, ku, kv, du, dv] = [0, 4, 8, 12, 16, 20].map((k) => u32(d, COUNTS + k)) as [number, number, number, number, number, number];
  const n = nu * nv;
  if (du < 1 || dv < 1 || du > MAX_DEGREE || dv > MAX_DEGREE || du >= nu || dv >= nv || ku !== nu + du + 1 || kv !== nv + dv + 1 || POINTS + 32 * n + 8 * (ku + kv) > d.length) return null;
  const values = Array.from({ length: 4 * n }, (_, i) => f64(d, POINTS + 8 * i));
  const knots = (at: number, count: number): number[] => Array.from({ length: count }, (_, i) => f64(d, at + 8 * i));
  const u: Way = { degree: du, n: nu, knots: knots(POINTS + 32 * n, ku) };
  const v: Way = { degree: dv, n: nv, knots: knots(POINTS + 32 * n + 8 * ku, kv) };
  if (!values.every(Number.isFinite)) return null;
  for (let i = 0; i < n; i++) if (!(values[4 * i + 3]! > 0)) return null;
  for (const w of [u, v]) {
    if (!w.knots.every((k, i) => Number.isFinite(k) && (i === 0 || k >= w.knots[i - 1]!)) || !(w.knots[w.n]! > w.knots[w.degree]!)) return null;
  }
  let [us, vs] = [stops(u, STEPS), stops(v, STEPS)];
  if ((us.length - 1) * (vs.length - 1) > MAX_CELLS) [us, vs] = [stops(u, FEW_STEPS), stops(v, FEW_STEPS)];
  if ((us.length - 1) * (vs.length - 1) > MAX_CELLS) [us, vs] = [stops(u, 1), stops(v, 1)];
  const across = us.map((t) => bearing(u, t));
  const along = vs.map((t) => bearing(v, t));
  const at = new Float64Array(3 * us.length * vs.length);
  let o = 0;
  for (const a of across) {
    for (const b of along) {
      const h = [0, 0, 0, 0];
      for (let i = 0; i <= du; i++) {
        for (let j = 0; j <= dv; j++) {
          const by = a.by[i]! * b.by[j]!;
          const q = 4 * ((a.from + i) * nv + b.from + j);
          for (let k = 0; k < 4; k++) h[k] = h[k]! + by * values[q + k]!;
        }
      }
      for (let k = 0; k < 3; k++) at[o++] = h[k]! / h[3]!;
    }
  }
  return { nu: us.length, nv: vs.length, at };
}

/** A grid's sides as runs of its points: u at its start and end, then v. Without those that are a seam or a point. */
function sidesOf(g: Grid): number[][] {
  const row = (i: number): number[] => Array.from({ length: g.nv }, (_, j) => i * g.nv + j);
  const column = (j: number): number[] => Array.from({ length: g.nu }, (_, i) => i * g.nv + j);
  const near = (a: number, b: number): boolean => [0, 1, 2].every((k) => Math.abs(g.at[3 * a + k]! - g.at[3 * b + k]!) <= SAME);
  const out: number[][] = [];
  for (const [first, last] of [[row(0), row(g.nu - 1)], [column(0), column(g.nv - 1)]] as const) {
    if (first.every((a, i) => near(a, last[i]!))) continue;
    for (const side of [first, last]) if (!side.every((a) => near(a, side[0]!))) out.push(side);
  }
  return out;
}

/** A surface's faces, nine numbers a triangle, facing the way u turns to v, and its sides as lines of six; null when it doesn't read. */
export function surfaceFaces(d: Uint8Array): { triangles: Float64Array; edges: Float64Array } | null {
  const g = gridOf(d);
  if (!g) return null;
  const triangles: number[] = [];
  const same = (a: number, b: number): boolean => [0, 1, 2].every((k) => g.at[3 * a + k] === g.at[3 * b + k]);
  const face = (a: number, b: number, c: number): void => {
    // (none where a side of the grid is a point)
    if (same(a, b) || same(b, c) || same(c, a)) return;
    for (const p of [a, b, c]) triangles.push(g.at[3 * p]!, g.at[3 * p + 1]!, g.at[3 * p + 2]!);
  };
  for (let i = 0; i + 1 < g.nu; i++) {
    for (let j = 0; j + 1 < g.nv; j++) {
      const a = i * g.nv + j;
      face(a, a + g.nv, a + g.nv + 1);
      face(a, a + g.nv + 1, a + 1);
    }
  }
  const edges: number[] = [];
  for (const side of sidesOf(g)) {
    for (let i = 1; i < side.length; i++) for (const p of [side[i - 1]!, side[i]!]) edges.push(g.at[3 * p]!, g.at[3 * p + 1]!, g.at[3 * p + 2]!);
  }
  return { triangles: Float64Array.from(triangles), edges: Float64Array.from(edges) };
}

/** A surface's sides as bodyWire gives a body's edges: each its count of points and then their x, y, z. Null when it doesn't read. */
export function surfaceWire(d: Uint8Array): Float64Array | null {
  const g = gridOf(d);
  if (!g) return null;
  const out: number[] = [];
  for (const side of sidesOf(g)) {
    out.push(side.length);
    for (const p of side) out.push(g.at[3 * p]!, g.at[3 * p + 1]!, g.at[3 * p + 2]!);
  }
  return Float64Array.from(out);
}
