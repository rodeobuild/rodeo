// GDL's own B-rep: the statements a 3D script lists a body's corners and faces with, and BODY, which
// turns the list into a body. VERT (and TEVE, which is a vertex with texture coordinates this module
// does not keep) gives a corner; EDGE joins two corners; PGON lists a face's edges in order, each
// with a sign (negative: walked backwards), and a 0 opens a hole, so the edges after each 0 make one
// hole; BODY closes the list into faces and hands them to the model and, like BASE, clears the lists, so the
// indices count from 1 again; so do GROUP and ENDGROUP. VECT, COOR and the texture statements draw nothing and are accepted.
// A corner is kept in the place the stack gave it when its VERT was written, and BODY takes it into its
// own frame, so the body lands where the script placed each corner even when the stack differs at
// BODY. Layouts, from the GDL reference's "Basic Shapes" chapter:
//   VERT x, y, z;  TEVE x, y, z, u, v;  VECT x, y, z;  EDGE vert1, vert2, pgon1, pgon2, status
//   PGON n, vect, status, edge1, ..., edgen (a 0 starts or ends a hole);  BODY status;  BASE
// Polygons keep their order as given: a face is the loop of its edges' starting corners, counter-
// clockwise seen from outside, as the reference has it. A closed body whose volume comes out
// negative was written inside out and is turned.

import { triangulate } from "./polygon.ts";
import { signedVolume } from "./prisms.ts";
import { apply, det, IDENTITY, registerCommands, type Command, type Mat, type Runtime, type Vec3 } from "./runtime.ts";

const EPS = 1e-9;

/** The corners, edges and polygons given since the last BASE, for one part's model. */
interface Prim {
  /** each corner in the place the stack gave it at its VERT (1-based in GDL: index i is corner i + 1) */
  verts: Vec3[];
  /** each edge: its two corners, from the first to the second */
  edges: { a: number; b: number }[];
  /** each polygon: its signed edges, the 0s that open holes included */
  pgons: number[][];
}

/** The lists are kept per model, since a part's script and its macros share one model and no other slot exists. */
const lists = new WeakMap<object, Prim>();

function primOf(rt: Runtime): Prim {
  let p = lists.get(rt.model);
  if (!p) {
    p = { verts: [], edges: [], pgons: [] };
    lists.set(rt.model, p);
  }
  return p;
}

/** The guard every command runs under: a script's bad input is counted, never thrown. */
function guarded(rt: Runtime, name: string, body: () => void): void {
  try {
    body();
  } catch (err) {
    rt.warn(`${name}: ${(err as Error).message}`);
  }
}

/** The inverse of a 3×4 affine matrix: the place a point in the world is in the frame m describes. */
function invert(m: Mat): Mat {
  const d = det(m);
  if (Math.abs(d) < EPS) return IDENTITY;
  const a0 = m[0], a1 = m[1], a2 = m[2], a3 = m[4], a4 = m[5], a5 = m[6], a6 = m[8], a7 = m[9], a8 = m[10];
  // the cofactors, so that the inverse's entry (r, c) is cofactor(c, r) / d
  const c00 = a4 * a8 - a5 * a7, c01 = a5 * a6 - a3 * a8, c02 = a3 * a7 - a4 * a6;
  const c10 = a2 * a7 - a1 * a8, c11 = a0 * a8 - a2 * a6, c12 = a1 * a6 - a0 * a7;
  const c20 = a1 * a5 - a2 * a4, c21 = a2 * a3 - a0 * a5, c22 = a0 * a4 - a1 * a3;
  const i00 = c00 / d, i01 = c10 / d, i02 = c20 / d;
  const i10 = c01 / d, i11 = c11 / d, i12 = c21 / d;
  const i20 = c02 / d, i21 = c12 / d, i22 = c22 / d;
  const t0 = m[3], t1 = m[7], t2 = m[11];
  return [i00, i01, i02, -(i00 * t0 + i01 * t1 + i02 * t2), i10, i11, i12, -(i10 * t0 + i11 * t1 + i12 * t2), i20, i21, i22, -(i20 * t0 + i21 * t1 + i22 * t2)];
}

/**
 * The loops of a polygon: each loop is the starting corners of its edges in order, a 0 closing one
 * loop and opening the next. The first loop is the outline; the rest are holes. Null when an edge or
 * corner index is out of range.
 */
function loopsOf(prim: { readonly verts: readonly Vec3[]; readonly edges: readonly { a: number; b: number }[] }, signed: readonly number[]): Vec3[][] | null {
  const loops: Vec3[][] = [];
  let cur: Vec3[] = [];
  for (const s of signed) {
    if (s === 0) {
      if (cur.length) loops.push(cur);
      cur = [];
      continue;
    }
    const e = prim.edges[Math.abs(s) - 1];
    if (!e) return null;
    const from = s > 0 ? e.a : e.b;
    const to = s > 0 ? e.b : e.a;
    if (!prim.verts[from] || !prim.verts[to]) return null;
    cur.push(prim.verts[from]);
  }
  if (cur.length) loops.push(cur);
  return loops;
}

/** Newell's normal of a loop, for the plane a polygon with holes is triangulated in. */
function newell(loop: readonly Vec3[]): Vec3 {
  let N: Vec3 = [0, 0, 0];
  const n = loop.length;
  for (let i = 0; i < n; i++) {
    const a = loop[i], b = loop[(i + 1) % n];
    N = [N[0] + (a[1] - b[1]) * (a[2] + b[2]), N[1] + (a[2] - b[2]) * (a[0] + b[0]), N[2] + (a[0] - b[0]) * (a[1] + b[1])];
  }
  return N;
}

/** The triangles of a polygon with holes, in its own plane, counter-clockwise about its outline's normal. */
function faceTriangles(loops: Vec3[][]): Vec3[][] {
  const outline = loops[0];
  const N = newell(outline);
  const nl = Math.hypot(N[0], N[1], N[2]);
  if (nl < EPS) return [];
  const n: Vec3 = [N[0] / nl, N[1] / nl, N[2] / nl];
  // A basis of the plane: u with u × w = n.
  const pick: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const uc = [pick[1] * n[2] - pick[2] * n[1], pick[2] * n[0] - pick[0] * n[2], pick[0] * n[1] - pick[1] * n[0]];
  const ul = Math.hypot(uc[0], uc[1], uc[2]);
  const u: Vec3 = [uc[0] / ul, uc[1] / ul, uc[2] / ul];
  const w: Vec3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  const o = outline[0];
  const flatLoops = loops.map((l) => l.map((p): [number, number] => [(p[0] - o[0]) * u[0] + (p[1] - o[1]) * u[1] + (p[2] - o[2]) * u[2], (p[0] - o[0]) * w[0] + (p[1] - o[1]) * w[1] + (p[2] - o[2]) * w[2]]));
  const flat = loops.flat();
  return triangulate(flatLoops).map(([a, b, c]) => [flat[a], flat[b], flat[c]]);
}

/**
 * BODY: the faces of the lists since the last BASE or BODY, in the body's own frame, handed to the
 * model. A BODY is followed by an implicit BASE: the sample parts give the next body's corners and
 * edges counting from 1 again without a BASE between them.
 */
const body: Command = (rt) =>
  guarded(rt, "BODY", () => {
    const prim = primOf(rt);
    lists.delete(rt.model);
    // Each corner taken from where its VERT put it into the frame of the body now being made.
    const back = invert(rt.space.current);
    const local = prim.verts.map((p): Vec3 => apply(back, p));
    const made = brepFaces({ ...prim, verts: local }, rt.state.material);
    if (made.broken) rt.warn(`BODY: ${made.broken} polygons refer to missing edges or corners`);
    if (!made.faces.length) return;
    rt.model.body(made.faces, made.closed);
  });

/**
 * The faces of a B-rep: each polygon's loops (its outline, then its holes) triangulated in its plane,
 * closed when every edge is used by exactly two polygons, and then turned outward if its volume comes
 * out negative. `broken` counts the polygons that name a missing edge or corner. BODY and BINARY share it.
 */
export function brepFaces(prim: { readonly verts: readonly Vec3[]; readonly edges: readonly { a: number; b: number }[]; readonly pgons: readonly (readonly number[])[] }, material: number): { faces: { pts: Vec3[]; material: number }[]; closed: boolean; broken: number } {
  const useCount = new Map<number, number>();
  const faces: { pts: Vec3[]; material: number }[] = [];
  let broken = 0;
  for (const signed of prim.pgons) {
    for (const s of signed) if (s !== 0) useCount.set(Math.abs(s), (useCount.get(Math.abs(s)) ?? 0) + 1);
    const loops = loopsOf(prim, signed);
    if (!loops || !loops.length) {
      broken++;
      continue;
    }
    for (const tri of faceTriangles(loops)) faces.push({ pts: tri, material });
  }
  // A closed body is one in which every edge is used by exactly two polygons.
  let closed = useCount.size > 0;
  for (const c of useCount.values()) if (c !== 2) closed = false;
  if (closed && faces.length && signedVolume(faces) < 0) for (const f of faces) f.pts.reverse();
  return { faces, closed, broken };
}

/** A corner: its place in the frame the stack had when the statement was given. */
const vert: Command = (rt, args) =>
  guarded(rt, "VERT", () => {
    const v = rt.numbers(args);
    if (v.length < 3) {
      rt.warn("VERT: fewer than three coordinates");
      return;
    }
    primOf(rt).verts.push(apply(rt.space.current, [v[0], v[1], v[2]]));
  });

/** TEVE: a corner with texture coordinates, which are not kept; the corner counts like VERT's. */
const teve: Command = (rt, args) =>
  guarded(rt, "TEVE", () => {
    const v = rt.numbers(args);
    if (v.length < 3) {
      rt.warn("TEVE: fewer than three coordinates");
      return;
    }
    primOf(rt).verts.push(apply(rt.space.current, [v[0], v[1], v[2]]));
  });

/** EDGE vert1, vert2, pgon1, pgon2, status: the edge from the first corner to the second; the neighbouring polygons are left to the faces themselves. */
const edge: Command = (rt, args) =>
  guarded(rt, "EDGE", () => {
    const v = rt.numbers(args);
    if (v.length < 2) {
      rt.warn("EDGE: fewer than two corners");
      return;
    }
    primOf(rt).edges.push({ a: v[0] - 1, b: v[1] - 1 });
  });

/**
 * PGON n, vect, status, edge1, …, edgen: a polygon of signed edges (vect and status are not needed to
 * build the faces).
 */
const pgon: Command = (rt, args) =>
  guarded(rt, "PGON", () => {
    const v = rt.numbers(args);
    const n = v[0] ?? 0;
    if (n <= 0) return;
    const edges = v.slice(3, 3 + n);
    if (edges.length < n) rt.warn(`PGON: ${n} edges given, ${edges.length} present`);
    primOf(rt).pgons.push(edges.map((x) => Math.round(x)));
  });

/**
 * PGON{2} n, vect, status, wrap, [four X, Y, Z triplets of texture coordinates when wrap asks for
 * them], edge1, …, edgen. The texture block is not kept (the face is drawn with its material), but it
 * must be skipped: read as edges, its first value (the wrap, 6) names a missing edge and the polygon
 * is lost. Every PGON{2} in the sample corpus has a nonzero wrap (6, or 6+256 for screen size) and the
 * twelve values, so a zero wrap is the one case read as having no block.
 */
const pgon2: Command = (rt, args) =>
  guarded(rt, "PGON{2}", () => {
    const v = rt.numbers(args);
    const n = v[0] ?? 0;
    if (n <= 0) return;
    const wrap = v[3] ?? 0;
    const start = wrap !== 0 ? 4 + 12 : 4;
    const edges = v.slice(start, start + n);
    if (edges.length < n) rt.warn(`PGON{2}: ${n} edges given, ${edges.length} present`);
    primOf(rt).pgons.push(edges.map((x) => Math.round(x)));
  });

/**
 * The lists start again, so the next statements count from 1: BASE, and a group's start and end (the parts Archicad writes
 * from a selection end a group on the four corners of a COOR, and count the next group's corners from 1).
 */
export function startAgain(rt: Runtime): void {
  const p = primOf(rt);
  p.verts.length = 0;
  p.edges.length = 0;
  p.pgons.length = 0;
}

const base: Command = (rt) => guarded(rt, "BASE", () => startAgain(rt));

/** VECT and COOR: their values draw nothing here (the normal is computed from the corners; the wrapping is for textures). */
const nothing: Command = () => {};

registerCommands({
  VERT: vert,
  TEVE: teve,
  VECT: nothing,
  EDGE: edge,
  PGON: pgon,
  "PGON{2}": pgon2,
  BODY: body,
  BASE: base,
  COOR: nothing,
  PIPG: (rt) => rt.warn("PIPG is not drawn yet"),
});
