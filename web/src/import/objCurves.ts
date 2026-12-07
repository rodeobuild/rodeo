// The free-form curves of an OBJ file (its `cstype`, `deg`, `parm u` and `curv` statements, closed by `end`),
// evaluated to points so the reader can draw each as a line. A `curv` is a 3D curve whose control points are
// the vertices it names; its basis is the block's `cstype` (bspline or bezier, not rational), its degree the
// block's `deg`, and its knots the block's `parm u` values. Rational curves, the other bases (bmatrix, step)
// and the curves of a surface block are not evaluated: the reader counts them, as before.

/** One `curv` statement: its parameter range and the vertices it names, as positions in the vertex list. */
export interface ObjCurve {
  u0: number;
  u1: number;
  /** vertex positions (already read as indices into the vertex list), -1 for a reference naming none */
  refs: number[];
}

/**
 * The points of a curve, sampled across its range, in the file's units; null when the block cannot be
 * evaluated (a rational or unknown basis, a degree that does not fit, knots that do not fit the points).
 */
export function evalObjCurve(basis: string, deg: number, knots: readonly number[], c: ObjCurve, verts: readonly number[]): number[] | null {
  const kind = basis.trim();
  if (kind !== "bspline" && kind !== "bezier") return null;
  const p = Math.trunc(deg);
  const n = c.refs.length;
  if (!(p >= 1) || n < p + 1 || c.refs.some((i) => i < 0 || !Number.isFinite(c.u0) || !Number.isFinite(c.u1))) return null;
  if (!(c.u1 > c.u0)) return null;
  // a bezier curve is a bspline with its knots clamped at 0 and 1 (n = deg + 1 control points)
  let U: readonly number[];
  if (kind === "bezier") {
    if (n !== p + 1) return null;
    U = [...Array<number>(p + 1).fill(0), ...Array<number>(p + 1).fill(1)];
  } else {
    if (knots.length !== n + p + 1 || knots.some((k) => !Number.isFinite(k))) return null;
    for (let i = 1; i < knots.length; i++) if (knots[i] < knots[i - 1]) return null;
    U = knots;
  }
  const ctrl = c.refs.map((i) => [verts[3 * i], verts[3 * i + 1], verts[3 * i + 2]]);
  if (ctrl.some((q) => !q.every(Number.isFinite))) return null;
  // sample across the statement's range, clamped to the curve's own domain
  const lo = U[p];
  const hi = U[n];
  const samples = Math.min(400, Math.max(8, 16 * (n - p)));
  const out: number[] = [];
  for (let s = 0; s <= samples; s++) {
    const u = Math.min(hi, Math.max(lo, c.u0 + ((c.u1 - c.u0) * s) / samples));
    const { k, N } = basisAt(U, p, n, u);
    const x = [0, 0, 0];
    for (let j = 0; j <= p; j++) for (let d = 0; d < 3; d++) x[d] += N[j] * ctrl[k - p + j][d];
    out.push(x[0], x[1], x[2]);
  }
  return out;
}

/** The non-zero basis functions of degree p at u (the algorithm A2.2 of The NURBS Book): the span k and N[j] for control point k - p + j. Shared with objSurfaces.ts. */
export function basisAt(U: readonly number[], p: number, n: number, u: number): { k: number; N: number[] } {
  let k = p;
  while (k < n - 1 && U[k + 1] <= u) k++;
  const N: number[] = [1];
  const left: number[] = [0];
  const right: number[] = [0];
  for (let j = 1; j <= p; j++) {
    left[j] = u - U[k + 1 - j];
    right[j] = U[k + j] - u;
    let saved = 0;
    for (let r = 0; r < j; r++) {
      const d = right[r + 1] + left[j - r];
      const t = d === 0 ? 0 : N[r] / d;
      N[r] = saved + right[r + 1] * t;
      saved = left[j - r] * t;
    }
    N[j] = saved;
  }
  return { k, N };
}
