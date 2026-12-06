// Tessellates an FBX NurbsSurface (a tensor-product B-spline surface, Maya and 3ds Max's kind) into
// triangles, for the FBX reader. No DOM, no FBX records: the reader passes the record's fields in
// and gets back plain vertices and polygon corners, in the same shape the reader gives a Mesh, so the
// surface is drawn like any other polygons. The surface's order, dimensions, knot vectors, control
// points (x, y, z, w per point, U varying fastest) and its form (Open, or Periodic in one direction)
// are read as FBX writes them; Step gives the samples per knot span, as the file's own display setting.
// Refused with a message when the fields do not fit together, or the surface is too large to draw.

/** A NURBS surface's fields as the reader reads them from its record. */
export interface NurbsFields {
  /** NurbsSurfaceOrder: the order in U and V (degree plus one) */
  order: [number, number];
  /** Dimensions: the number of control points in U and V */
  dimensions: [number, number];
  /** Form: "Open" or "Periodic" in U and V */
  form: [string, string];
  /** KnotVectorU and KnotVectorV */
  knots: [ArrayLike<number>, ArrayLike<number>];
  /** Points: four numbers per control point (x, y, z, w), U varying fastest */
  points: ArrayLike<number>;
  /** Step: the samples per knot span in U and V (4 when the file gives none) */
  step?: [number, number];
}

/** The triangles of a tessellated surface: its vertices (x, y, z per vertex) and its corners as FBX writes them (the last corner of a triangle as ~index). */
export interface Tessellation {
  verts: Float64Array;
  pvi: number[];
}

/** Most triangles one surface may make, which bounds the work and the memory a file can ask for. */
const MAX_TRIANGLES = 2_000_000;
/** Most samples per knot span in either direction, whatever the file's Step says. */
const MAX_STEP = 32;

/**
 * The p basis functions that are not zero at `u` in span `k` (Piegl and Tiller's BasisFuns), as
 * `[index, value]` pairs: index k - p + 1 + r, and value its B-spline weight at `u`.
 */
function basisAt(t: ArrayLike<number>, p: number, k: number, u: number): number[] {
  const d = p - 1;
  const N = new Array<number>(p).fill(0);
  const left = new Array<number>(p + 1).fill(0);
  const right = new Array<number>(p + 1).fill(0);
  N[0] = 1;
  for (let j = 1; j <= d; j++) {
    left[j] = u - t[k + 1 - j];
    right[j] = t[k + j] - u;
    let saved = 0;
    for (let r = 0; r < j; r++) {
      const den = right[r + 1] + left[j - r];
      const temp = den === 0 ? 0 : N[r] / den;
      N[r] = saved + right[r + 1] * temp;
      saved = left[j - r] * temp;
    }
    N[j] = saved;
  }
  return N;
}

/**
 * The samples of one direction: for each knot span with length, `step` samples in it, plus the
 * domain's end for an open direction (a periodic direction stops short of its end, since the end is
 * the start again). Each sample is [span, u].
 */
function samplesOf(t: ArrayLike<number>, p: number, m: number, step: number, open: boolean): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let k = p - 1; k < m; k++) {
    const a = t[k];
    const b = t[k + 1];
    if (!(b > a)) continue;
    for (let j = 0; j < step; j++) out.push([k, a + ((b - a) * j) / step]);
  }
  if (open) out.push([m - 1, t[m]]);
  return out;
}

/**
 * Tessellates a NURBS surface into triangles. Throws an Error with a message when the surface's
 * fields do not fit together (its knot counts, its point count, its form) or it is too large.
 */
export function tessellateNurbsSurface(f: NurbsFields): Tessellation {
  const [pu, pv] = f.order;
  const [nu, nv] = f.dimensions;
  if (!(pu >= 2 && pv >= 2) || !(nu >= pu && nv >= pv)) throw new Error("a surface's order or dimensions are out of range");
  if (f.points.length !== nu * nv * 4) throw new Error("a surface's control points are not 4 for each of its dimensions");
  const dirs = [0, 1].map((d) => {
    const p = d === 0 ? pu : pv;
    const n = d === 0 ? nu : nv;
    const t = f.knots[d];
    const periodic = f.form[d] === "Periodic";
    if (f.form[d] !== "Open" && !periodic) throw new Error(`a surface's form is ${f.form[d]}, not Open or Periodic`);
    // the basis functions: a knot vector of n + p knots (Open) or n + 2p - 1 (Periodic, which wraps p - 1 of them);
    // the domain runs from knot p - 1 to knot m, where m is the knot count less p
    const m = t.length - p;
    if (m !== (periodic ? n + p - 1 : n)) throw new Error("a surface's knot vector does not fit its control points");
    return { p, n, t, periodic, m };
  });
  const [U, V] = dirs;
  const stepU = Math.min(MAX_STEP, Math.max(1, Math.round(f.step?.[0] ?? 4)));
  const stepV = Math.min(MAX_STEP, Math.max(1, Math.round(f.step?.[1] ?? 4)));
  const su = samplesOf(U.t, U.p, U.m, stepU, !U.periodic);
  const sv = samplesOf(V.t, V.p, V.m, stepV, !V.periodic);
  const cols = su.length;
  const rows = sv.length;
  if (cols < 1 || rows < 1) throw new Error("a surface has no knot span to draw");
  // the grid's wrap: a periodic direction joins its last sample back to its first
  const quadsU = U.periodic ? cols : cols - 1;
  const quadsV = V.periodic ? rows : rows - 1;
  if (quadsU < 1 || quadsV < 1) throw new Error("a surface has no knot span to draw");
  if (2 * quadsU * quadsV > MAX_TRIANGLES) throw new Error("a surface is too large to draw");

  // every grid point: the surface at its (u, v), each control point weighted by the basis products
  const verts = new Float64Array(cols * rows * 3);
  for (let jv = 0; jv < rows; jv++) {
    const [kv, v] = sv[jv];
    const bv = basisAt(V.t, V.p, kv, v);
    for (let iu = 0; iu < cols; iu++) {
      const [ku, u] = su[iu];
      const bu = basisAt(U.t, U.p, ku, u);
      let x = 0, y = 0, z = 0, w = 0;
      for (let b = 0; b < V.p; b++) {
        const jj = kv - V.p + 1 + b;
        const row = V.periodic ? ((jj % nv) + nv) % nv : jj;
        for (let a = 0; a < U.p; a++) {
          const ii = ku - U.p + 1 + a;
          const col = U.periodic ? ((ii % nu) + nu) % nu : ii;
          const g = bu[a] * bv[b];
          if (g === 0) continue;
          const q = 4 * (row * nu + col);
          // Points hold x, y, z as they are and w apart (FBX does not pre-multiply them, as ufbx reads them), so each
          // point counts with its weight g * w, and the sum is divided by the summed weight
          const gw = g * f.points[q + 3];
          x += gw * f.points[q];
          y += gw * f.points[q + 1];
          z += gw * f.points[q + 2];
          w += gw;
        }
      }
      const at = 3 * (jv * cols + iu);
      if (w === 0 || !Number.isFinite(w)) throw new Error("a surface has a point with no weight");
      verts[at] = x / w;
      verts[at + 1] = y / w;
      verts[at + 2] = z / w;
    }
  }

  // two triangles per quad, dropping the ones with no area (the poles of a sphere are whole rows of one point)
  const pvi: number[] = [];
  const at = (iu: number, jv: number): number => (jv % rows) * cols + (iu % cols);
  const corner = (c: number): [number, number, number] => [verts[3 * c], verts[3 * c + 1], verts[3 * c + 2]];
  const area2 = (a: number, b: number, c: number): number => {
    const [ax, ay, az] = corner(a);
    const [bx, by, bz] = corner(b);
    const [cx, cy, cz] = corner(c);
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    return nx * nx + ny * ny + nz * nz;
  };
  const tri = (a: number, b: number, c: number): void => {
    if (area2(a, b, c) > 1e-24) pvi.push(a, b, ~c);
  };
  for (let jv = 0; jv < quadsV; jv++) {
    for (let iu = 0; iu < quadsU; iu++) {
      const a = at(iu, jv);
      const b = at(iu + 1, jv);
      const c = at(iu + 1, jv + 1);
      const d = at(iu, jv + 1);
      tri(a, b, c);
      tri(a, c, d);
    }
  }
  return { verts, pvi };
}

/** A NURBS curve's fields as the reader reads them from its record. */
export interface NurbsCurveFields {
  /** Order: the order of the curve (degree plus one) */
  order: number;
  /** Form: "Open", "Periodic" or "Closed" */
  form: string;
  /** KnotVector */
  knots: ArrayLike<number>;
  /** Points: four numbers per control point (x, y, z, w) */
  points: ArrayLike<number>;
  /** Step: the samples per knot span (4 when the file gives none) */
  step?: number;
}

/** A tessellated curve: its points, x, y, z each, and whether it closes back on its first point (a periodic or closed curve). */
export interface Polyline {
  points: number[];
  closed: boolean;
}

/**
 * Tessellates a NURBS curve into a polyline. The same evaluation as a surface, in one direction. FBX's
 * Periodic form repeats its first order - 1 control points after the end, so its knot vector has n + 2p - 1
 * knots; its Closed form repeats the first control point after the end (ufbx's topology), so it has n + p + 1.
 * Either way the control point index wraps, and the last sample is left out, since it is the first again.
 * Throws when the fields do not fit.
 */
export function tessellateNurbsCurve(f: NurbsCurveFields): Polyline {
  const p = f.order;
  const n = f.points.length / 4;
  if (!(p >= 2) || !(n >= p) || !Number.isInteger(n) || f.points.length !== 4 * n) throw new Error("a curve's order or control points are out of range");
  if (f.form !== "Open" && f.form !== "Periodic" && f.form !== "Closed") throw new Error(`a curve's form is ${f.form}, not Open, Periodic or Closed`);
  const periodic = f.form === "Periodic";
  const closed = f.form === "Closed";
  const m = f.knots.length - p;
  if (m !== (periodic ? n + p - 1 : closed ? n + 1 : n)) throw new Error("a curve's knot vector does not fit its control points");
  const step = Math.min(MAX_STEP, Math.max(1, Math.round(f.step ?? 4)));
  const wraps = periodic || closed;
  const samples = samplesOf(f.knots, p, m, step, !wraps);
  if (samples.length > MAX_TRIANGLES) throw new Error("a curve is too large to draw");
  const points: number[] = [];
  for (const [k, u] of samples) {
    const b = basisAt(f.knots, p, k, u);
    let x = 0, y = 0, z = 0, w = 0;
    for (let a = 0; a < p; a++) {
      const i = k - p + 1 + a;
      const c = 4 * (wraps ? ((i % n) + n) % n : i);
      const bw = b[a] * f.points[c + 3];
      x += bw * f.points[c];
      y += bw * f.points[c + 1];
      z += bw * f.points[c + 2];
      w += bw;
    }
    if (w === 0 || !Number.isFinite(w)) throw new Error("a curve has a point with no weight");
    points.push(x / w, y / w, z / w);
  }
  return { points, closed: wraps };
}
