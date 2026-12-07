// The free-form surfaces of an OBJ file (a `surf` statement in a `cstype bezier` or non-rational `cstype bspline`
// block), evaluated to a grid of points that the reader draws as two triangles per cell. A `surf` names its control
// vertices in the order the Wavefront description gives: the u index varies fastest, so the vertex at (i, j) is the
// (i + nu * j)-th one named, with nu the number of control points in u. A bezier patch is a bspline with its knots
// clamped at 0 and 1 (nu = degU + 1). Rational surfaces, the other bases (bmatrix, cardinal, taylor) and trimmed
// surfaces (drawn untrimmed by the reader) are handled by the reader, not here; a block that doesn't fit gives null.

import { basisAt } from "./objCurves.ts";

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

/** The control count and knot vector of one parametric direction, or null when the knots do not fit the points. */
function directionOf(kind: string, p: number, knots: readonly number[]): { n: number; U: readonly number[] } | null {
  if (kind === "bezier") {
    return { n: p + 1, U: [...Array<number>(p + 1).fill(0), ...Array<number>(p + 1).fill(1)] };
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
  const kind = basis.trim();
  if (kind !== "bspline" && kind !== "bezier") return null;
  const pu = Math.trunc(degU);
  const pv = Math.trunc(degV);
  if (!(pu >= 1) || !(pv >= 1)) return null;
  const range = [surf.s0, surf.s1, surf.t0, surf.t1];
  if (!range.every(Number.isFinite) || !(surf.s1 > surf.s0) || !(surf.t1 > surf.t0)) return null;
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
  const points: number[] = [];
  for (let b = 0; b <= sv; b++) {
    const v = Math.min(hiV, Math.max(loV, surf.t0 + ((surf.t1 - surf.t0) * b) / sv));
    const B = basisAt(dv.U, pv, nv, v);
    for (let a = 0; a <= su; a++) {
      const u = Math.min(hiU, Math.max(loU, surf.s0 + ((surf.s1 - surf.s0) * a) / su));
      const A = basisAt(du.U, pu, nu, u);
      const x = [0, 0, 0];
      for (let j = 0; j <= pv; j++) {
        for (let i = 0; i <= pu; i++) {
          const w = A.N[i] * B.N[j];
          const q = ctrl[A.k - pu + i + nu * (B.k - pv + j)];
          x[0] += w * q[0];
          x[1] += w * q[1];
          x[2] += w * q[2];
        }
      }
      points.push(x[0], x[1], x[2]);
    }
  }
  return { nu: su + 1, nv: sv + 1, points };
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
