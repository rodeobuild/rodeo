// The free-form surfaces of an OBJ file (a `surf` statement in a `cstype bezier` or non-rational `cstype bspline`
// block), evaluated to a grid of points that the reader draws as two triangles per cell. A `surf` names its control
// vertices in the order the Wavefront description gives: the u index varies fastest, so the vertex at (i, j) is the
// (i + nu * j)-th one named, with nu the number of control points in u. A bezier patch is a bspline with its knots
// clamped at its parameter range, which is [0, 1] unless its `parm` gives two values. Rational surfaces, the other
// bases (bmatrix, cardinal, taylor) and blocks that don't fit are refused (null).
//
// A surface with `trim` or `hole` loops is cut to them (evalObjSurfaceCut): each loop is a sequence of `curv2`
// pieces, each piece a 2D curve in the surface's parameter space, evaluated over the range its trim statement gives.
// The region is the union of the trim groups, each an outer loop less the holes that follow it (the description says
// the order of trim and hole matters). Cells of the grid that lie wholly inside keep their two triangles; the cells the
// boundary crosses are clipped to it and triangulated, and every (u, v) is mapped through the surface.

import polygonClipping, { type MultiPolygon, type Pair } from "polygon-clipping";
import earcut from "earcut";
import { basisAt } from "./curves.ts";

/** One `surf` statement: its parameter range and the vertices it names, as positions in the vertex list. */
export interface ObjSurface {
  s0: number;
  s1: number;
  t0: number;
  t1: number;
  /** the control vertices' positions, in the order the file names them (u fastest) */
  refs: number[];
}

/** The points of an evaluated surface: nu by nv points, point (a, b) at index a + nu * b, as flat x, y, z. */
export interface ObjSurfaceGrid {
  nu: number;
  nv: number;
  points: number[];
}

/**
 * One `curv2` statement: a 2D curve in a surface's parameter space. Its basis and degree are the block's `cstype`
 * and `deg`, its knots the block's `parm u`, and its control points the `vp` vertices it names (u, v pairs), or null
 * when one of them is missing.
 */
export interface ObjTrimCurve {
  basis: string;
  deg: number;
  knots: readonly number[];
  ctrl: [number, number][] | null;
}

/** One `curv2d` piece of a trim or hole statement: the curve and the range [u0, u1] of it to use (u1 may be below u0). */
export interface ObjTrimPiece {
  u0: number;
  u1: number;
  /** undefined when the reference names no curv2 of the file */
  curve: ObjTrimCurve | undefined;
}

/**
 * The trimming of one surface: a `trim` statement's outer loop with the `hole` loops after it. The outer loop is null
 * when the file has `hole` with no `trim` before it, which makes the outer loop the surface's parameter range.
 */
export interface ObjTrimGroup {
  outer: ObjTrimPiece[] | null;
  holes: ObjTrimPiece[][];
}

/** The knots and degree of one parametric direction, or null when they do not fit the points. */
function directionOf(kind: string, p: number, knots: readonly number[]): { n: number; U: readonly number[] } | null {
  if (kind === "bezier") {
    // the parameter range of a bezier is [0, 1], or the two values of its parm
    let lo = 0;
    let hi = 1;
    if (knots.length === 2) [lo, hi] = knots;
    else if (knots.length !== 0) return null;
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || !(hi > lo)) return null;
    return { n: p + 1, U: [...Array<number>(p + 1).fill(lo), ...Array<number>(p + 1).fill(hi)] };
  }
  const n = knots.length - p - 1;
  if (n < p + 1 || knots.some((k) => !Number.isFinite(k))) return null;
  for (let i = 1; i < knots.length; i++) if (knots[i] < knots[i - 1]) return null;
  return { n, U: knots };
}

/** Samples per direction: 8 per knot span, between 4 and 32 (a bezier patch has one span). */
function samplesOf(n: number, p: number): number {
  return Math.min(32, Math.max(4, 8 * (n - p)));
}

/** A surface set up for evaluation: its sample counts, the parameter value of each sample, and its point evaluator. */
interface SurfaceSetup {
  su: number;
  sv: number;
  uAt: (a: number) => number;
  vAt: (b: number) => number;
  point: (u: number, v: number) => [number, number, number];
}

/** The surface's set-up, or null when the block cannot be evaluated (see evalObjSurface). */
function setupSurface(
  basis: string,
  degU: number,
  degV: number,
  knotsU: readonly number[],
  knotsV: readonly number[],
  surf: ObjSurface,
  verts: readonly number[],
): SurfaceSetup | null {
  const kind = basis.trim();
  if (kind !== "bspline" && kind !== "bezier") return null;
  const pu = Math.trunc(degU);
  const pv = Math.trunc(degV);
  if (!(pu >= 1) || !(pv >= 1)) return null;
  const range = [surf.s0, surf.s1, surf.t0, surf.t1];
  if (!range.every(Number.isFinite) || !(surf.s1 > surf.s0) || !(surf.t1 > surf.t0)) return null;
  // a bezier's point count is its degree plus one in each direction: a degree the vertices cannot fill is refused before
  // its knots are laid out (a huge degree would take the memory it asks for; the count check below refuses it anyway)
  if (kind === "bezier" && (pu + 1) * (pv + 1) !== surf.refs.length) return null;
  const du = directionOf(kind, pu, knotsU);
  const dv = directionOf(kind, pv, knotsV);
  if (!du || !dv) return null;
  const nu = du.n;
  const nv = dv.n;
  if (surf.refs.length !== nu * nv || surf.refs.some((i) => !(i >= 0) || 3 * i + 2 >= verts.length)) return null;
  const ctrl = surf.refs.map((i) => [verts[3 * i], verts[3 * i + 1], verts[3 * i + 2]]);
  if (ctrl.some((q) => !q.every(Number.isFinite))) return null;
  // the sample range is the statement's, clamped to each direction's own domain
  const loU = du.U[pu];
  const hiU = du.U[nu];
  const loV = dv.U[pv];
  const hiV = dv.U[nv];
  if (!(hiU > loU) || !(hiV > loV)) return null;
  const su = samplesOf(nu, pu);
  const sv = samplesOf(nv, pv);
  return {
    su,
    sv,
    uAt: (a) => Math.min(hiU, Math.max(loU, surf.s0 + ((surf.s1 - surf.s0) * a) / su)),
    vAt: (b) => Math.min(hiV, Math.max(loV, surf.t0 + ((surf.t1 - surf.t0) * b) / sv)),
    point: (u, v) => {
      const A = basisAt(du.U, pu, nu, u);
      const B = basisAt(dv.U, pv, nv, v);
      const x: [number, number, number] = [0, 0, 0];
      for (let j = 0; j <= pv; j++) {
        for (let i = 0; i <= pu; i++) {
          const w = A.N[i] * B.N[j];
          const q = ctrl[A.k - pu + i + nu * (B.k - pv + j)];
          x[0] += w * q[0];
          x[1] += w * q[1];
          x[2] += w * q[2];
        }
      }
      return x;
    },
  };
}

/**
 * The grid of points of a surface, sampled across its range; null when the block cannot be evaluated (a rational
 * or unknown basis, degrees that do not fit, knots that do not fit the points, or a range that is empty).
 */
export function evalObjSurface(
  basis: string,
  degU: number,
  degV: number,
  knotsU: readonly number[],
  knotsV: readonly number[],
  surf: ObjSurface,
  verts: readonly number[],
): ObjSurfaceGrid | null {
  const st = setupSurface(basis, degU, degV, knotsU, knotsV, surf, verts);
  if (!st) return null;
  const points: number[] = [];
  for (let b = 0; b <= st.sv; b++) {
    const v = st.vAt(b);
    for (let a = 0; a <= st.su; a++) points.push(...st.point(st.uAt(a), v));
  }
  return { nu: st.su + 1, nv: st.sv + 1, points };
}

/** The triangles of a grid, two per cell, each as nine numbers (three corners' x, y, z). */
export function surfaceTriangles(grid: ObjSurfaceGrid): number[][] {
  const out: number[][] = [];
  const at = (k: number): number[] => [grid.points[3 * k], grid.points[3 * k + 1], grid.points[3 * k + 2]];
  for (let b = 0; b + 1 < grid.nv; b++) {
    for (let a = 0; a + 1 < grid.nu; a++) {
      const p00 = a + grid.nu * b;
      const p10 = p00 + 1;
      const p01 = p00 + grid.nu;
      const p11 = p01 + 1;
      out.push([...at(p00), ...at(p10), ...at(p11)], [...at(p00), ...at(p11), ...at(p01)]);
    }
  }
  return out;
}

/**
 * The points of a trim curve over the range [u0, u1] of its parameter, as (u, v) pairs in the order of the range; null
 * when the curve cannot be evaluated (a rational or unknown basis, a degree or knot count that does not fit, a
 * missing vp) or the range lies outside the curve's own parameter range.
 *
 * A bspline is evaluated as an ordinary B-spline over its knots. A bezier curve with m segments has n = m * deg + 1
 * control points and m + 1 parm values, which are the ends of its segments: segment j is the bezier of control points
 * j * deg to j * deg + deg, over the parm values j and j + 1. (A single segment is the usual bezier, with no parm or
 * two parm values.) The Wavefront description gives the parm values as "global parameter values" for a polynomial
 * curve, and the public example 7 (a deg 1 bezier with five points and parm 0 1 2 3 4) is a square only read this way.
 */
export function evalObjTrimCurve(curve: ObjTrimCurve | undefined, u0: number, u1: number): [number, number][] | null {
  if (!curve || !curve.ctrl) return null;
  const kind = curve.basis.trim();
  const p = Math.trunc(curve.deg);
  const ctrl = curve.ctrl;
  const n = ctrl.length;
  if (!(p >= 1) || n < p + 1 || !Number.isFinite(u0) || !Number.isFinite(u1) || u0 === u1) return null;
  if (ctrl.some((q) => !Number.isFinite(q[0]) || !Number.isFinite(q[1]))) return null;
  const k = curve.knots;
  let lo: number;
  let hi: number;
  let breaks: number[];
  let spans: number;
  let at: (u: number) => [number, number];
  if (kind === "bezier") {
    const bounds = k.length === 0 ? [0, 1] : [...k];
    const m = bounds.length - 1;
    if (!(m >= 1) || n !== m * p + 1) return null;
    for (let i = 0; i < m; i++) if (!Number.isFinite(bounds[i + 1]) || !(bounds[i + 1] > bounds[i])) return null;
    lo = bounds[0];
    hi = bounds[m];
    breaks = bounds.slice(1, m);
    spans = m;
    at = (u) => {
      let j = 0;
      while (j < m - 1 && u >= bounds[j + 1]) j++;
      const t = (u - bounds[j]) / (bounds[j + 1] - bounds[j]);
      const pts = ctrl.slice(j * p, j * p + p + 1).map((q): [number, number] => [q[0], q[1]]);
      for (let r = 1; r <= p; r++) {
        for (let i = 0; i <= p - r; i++) {
          pts[i] = [(1 - t) * pts[i][0] + t * pts[i + 1][0], (1 - t) * pts[i][1] + t * pts[i + 1][1]];
        }
      }
      return pts[0];
    };
  } else if (kind === "bspline") {
    if (k.length !== n + p + 1 || k.some((x) => !Number.isFinite(x))) return null;
    for (let i = 1; i < k.length; i++) if (k[i] < k[i - 1]) return null;
    lo = k[p];
    hi = k[n];
    if (!(hi > lo)) return null;
    breaks = [];
    spans = 0;
    for (let i = 0; i + 1 < k.length; i++) {
      if (k[i + 1] > k[i] && k[i] >= lo && k[i + 1] <= hi) {
        spans++;
        if (k[i + 1] < hi) breaks.push(k[i + 1]);
      }
    }
    at = (u) => {
      const { k: span, N } = basisAt(k, p, n, u);
      const x: [number, number] = [0, 0];
      for (let j = 0; j <= p; j++) {
        x[0] += N[j] * ctrl[span - p + j][0];
        x[1] += N[j] * ctrl[span - p + j][1];
      }
      return x;
    };
  } else return null;
  // the range must lie in the curve's own parameter range (a loop that runs past it is refused, not clamped)
  const a = Math.min(u0, u1);
  const b = Math.max(u0, u1);
  const eps = 1e-9 * (hi - lo);
  if (a < lo - eps || b > hi + eps) return null;
  // uniform samples over the range, plus the breaks inside it (so a polyline's corners are exact), in the order u0 to u1
  const count = Math.min(400, Math.max(8, 16 * spans));
  const us: number[] = [];
  for (let s = 0; s <= count; s++) us.push(u0 + ((u1 - u0) * s) / count);
  for (const br of breaks) if (br > a && br < b) us.push(br);
  us.sort((x, y) => (u1 > u0 ? x - y : y - x));
  const out: [number, number][] = [];
  for (const u of us) {
    const uc = Math.min(hi, Math.max(lo, u));
    const q = at(uc);
    if (!q.every(Number.isFinite)) return null;
    if (out.length && out[out.length - 1][0] === q[0] && out[out.length - 1][1] === q[1]) continue;
    out.push(q);
  }
  return out.length >= 2 ? out : null;
}

/**
 * One closed trimming loop in parameter space: its pieces evaluated and joined end to end, the last joined back to
 * the first. Null when a piece cannot be evaluated, two pieces do not meet, or the loop does not close.
 */
export function evalObjTrimLoop(pieces: ObjTrimPiece[]): [number, number][] | null {
  if (pieces.length === 0) return null;
  const out: [number, number][] = [];
  const parts: [number, number][][] = [];
  let scale = 1;
  for (const pc of pieces) {
    const pts = evalObjTrimCurve(pc.curve, pc.u0, pc.u1);
    if (!pts) return null;
    for (const q of pts) scale = Math.max(scale, Math.abs(q[0]), Math.abs(q[1]));
    parts.push(pts);
  }
  const tol = 1e-6 * scale;
  const same = (a: [number, number], b: [number, number]): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;
  for (const pts of parts) {
    for (let i = 0; i < pts.length; i++) {
      if (i === 0 && out.length) {
        // the joint between two pieces: the next piece starts where the last one ended
        if (!same(out[out.length - 1], pts[0])) return null;
        continue;
      }
      out.push(pts[i]);
    }
  }
  if (out.length < 4 || !same(out[out.length - 1], out[0])) return null;
  out.pop();
  return out;
}

/**
 * The triangles of a surface cut to its trimming, each as nine numbers (three corners' x, y, z), or null when the
 * surface or one of its loops cannot be read (the caller then draws the surface whole). The region is the union of the
 * groups, each an outer loop less its holes. A grid cell wholly inside the region keeps its two triangles; a cell that
 * the boundary crosses is clipped to the region and triangulated, each vertex mapped through the surface. Triangles
 * are counter-clockwise in parameter space, as the grid's are.
 */
/** The area a closed ring (last point repeating the first) encloses, without sign. */
function ringArea(r: readonly Pair[]): number {
  let twice = 0;
  for (let i = 0; i + 1 < r.length; i++) twice += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1];
  return Math.abs(twice) / 2;
}

export function evalObjSurfaceCut(
  basis: string,
  degU: number,
  degV: number,
  knotsU: readonly number[],
  knotsV: readonly number[],
  surf: ObjSurface,
  verts: readonly number[],
  groups: ObjTrimGroup[],
): number[][] | null {
  const st = setupSurface(basis, degU, degV, knotsU, knotsV, surf, verts);
  if (!st || groups.length === 0) return null;
  const uLo = st.uAt(0);
  const uHi = st.uAt(st.su);
  const vLo = st.vAt(0);
  const vHi = st.vAt(st.sv);
  const ring = (loop: [number, number][]): Pair[] => [...loop, loop[0]].map((q): Pair => [q[0], q[1]]);
  try {
    let region: MultiPolygon = [];
    for (const g of groups) {
      const outer = g.outer ? evalObjTrimLoop(g.outer) : [[uLo, vLo], [uHi, vLo], [uHi, vHi], [uLo, vHi]] as [number, number][];
      if (!outer) return null;
      let part: MultiPolygon = [[ring(outer)]];
      if (g.holes.length) {
        const holes: MultiPolygon[] = [];
        for (const h of g.holes) {
          const loop = evalObjTrimLoop(h);
          if (!loop) return null;
          holes.push([[ring(loop)]]);
        }
        part = polygonClipping.difference(part, ...holes);
      }
      region = region.length ? polygonClipping.union(region, part) : part;
    }
    // the region's extent, so the cells it cannot reach are skipped
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const poly of region) for (const r of poly) for (const q of r) {
      minU = Math.min(minU, q[0]);
      maxU = Math.max(maxU, q[0]);
      minV = Math.min(minV, q[1]);
      maxV = Math.max(maxV, q[1]);
    }
    const out: number[][] = [];
    if (region.length === 0) return out;
    // the grid's points, as surfaceTriangles has them (index a + (su + 1) * b)
    const W = st.su + 1;
    const G: [number, number, number][] = [];
    for (let b = 0; b <= st.sv; b++) for (let a = 0; a <= st.su; a++) G.push(st.point(st.uAt(a), st.vAt(b)));
    const pushTri = (p: [number, number, number][]): void => {
      out.push([...p[0], ...p[1], ...p[2]]);
    };
    for (let b = 0; b < st.sv; b++) {
      for (let a = 0; a < st.su; a++) {
        const u0 = st.uAt(a);
        const u1 = st.uAt(a + 1);
        const v0 = st.vAt(b);
        const v1 = st.vAt(b + 1);
        if (!(u1 > u0) || !(v1 > v0)) continue;
        if (u1 < minU || u0 > maxU || v1 < minV || v0 > maxV) continue;
        const cell: MultiPolygon = [[[[u0, v0], [u1, v0], [u1, v1], [u0, v1], [u0, v0]]]];
        const inside = polygonClipping.intersection(cell, region);
        if (inside.length === 0) continue;
        // a cell the region covers whole (one ring, no hole, the cell's area) keeps the grid's own two triangles
        const p00 = a + W * b;
        if (inside.length === 1 && inside[0].length === 1 && Math.abs(ringArea(inside[0][0]) - (u1 - u0) * (v1 - v0)) <= 1e-9 * (u1 - u0) * (v1 - v0)) {
          pushTri([G[p00], G[p00 + 1], G[p00 + 1 + W]]);
          pushTri([G[p00], G[p00 + 1 + W], G[p00 + W]]);
          continue;
        }
        for (const poly of inside) {
          const data: number[] = [];
          const holeAt: number[] = [];
          poly.forEach((r, ri) => {
            if (ri > 0) holeAt.push(data.length / 2);
            for (let i = 0; i < r.length - 1; i++) data.push(r[i][0], r[i][1]);
          });
          const idx = earcut(data, holeAt.length ? holeAt : null, 2);
          for (let t = 0; t + 2 < idx.length; t += 3) {
            const uv = [idx[t], idx[t + 1], idx[t + 2]].map((i): [number, number] => [data[2 * i], data[2 * i + 1]]);
            const area = (uv[1][0] - uv[0][0]) * (uv[2][1] - uv[0][1]) - (uv[2][0] - uv[0][0]) * (uv[1][1] - uv[0][1]);
            if (area === 0) continue;
            const order = area > 0 ? [0, 1, 2] : [0, 2, 1];
            pushTri(order.map((i) => st.point(uv[i][0], uv[i][1])));
          }
        }
      }
    }
    return out;
  } catch {
    return null;
  }
}
