// Geometry for mesh shadings (types 4 to 7) painted as pieces of solid colour (pdf.ts draws them). Nothing here
// reads a PDF object: the decoded stream of a mesh is read into triangles or patches (type 4 and 5 are triangles,
// 6 and 7 are Coons or tensor patches), a triangle is cut into smaller ones where its colour changes, and a patch
// is evaluated as a grid of cells. Colours come in as the shading's components and go out through a `rgbOf`
// callback, which pdf.ts builds from the colour space and the shading's function, so this file stays free of them.
import type { Pt } from "@rodeo.build/vwx/types";
import { bandCount, totalVariation } from "./pdfShading.ts";

/** Most pieces one mesh shading is cut into: past this, its cells are coarser (see meshPatches). */
export const MESH_PIECE_CAP = 4096;

/** Most triangles or patches one mesh may have; past this the reader gives up, and the caller paints its mean colour. */
export const MESH_ELEMENT_CAP = 16384;

/** The deepest a triangle is cut in two. */
const MAX_TRIANGLE_DEPTH = 8;

/** Two of 255 a channel, the difference between neighbouring pieces a gradient is cut to. */
const STEP = 2 / 255;

/** A mesh's data layout, from its dictionary: the bit widths, the Decode array and the colour components per vertex. */
export interface MeshLayout {
  bpcoord: number;
  bpcomp: number;
  bpflag: number;
  decode: readonly number[];
  /** colour components a vertex carries: the colour space's, or 1 (the parameter) with a function */
  comps: number;
  /** type 5: the vertices in each row of the lattice */
  verticesPerRow: number;
}

/** A vertex: its position in the shading's space and its colour components. */
export interface MeshVertex {
  x: number;
  y: number;
  c: readonly number[];
}

/** A Coons or tensor patch: its 16 points p[i][j] (the spec's p_ij, i along u and j along v) and its corner colours c00, c03, c33, c30. */
export interface MeshPatch {
  p: Pt[][];
  c: (readonly number[])[];
}

/** A piece of solid colour: a convex outline in the shading's space and its colour as RGB (0 to 1). */
export interface MeshPiece {
  pts: Pt[];
  rgb: [number, number, number];
}

/** Converts a colour's components to RGB (0 to 1) through the shading's colour space and function; null when it has none. */
export type RgbOf = (c: readonly number[]) => [number, number, number] | null;

/** Reads a mesh's stream a bit at a time, most significant bit first, as the spec packs it. */
class BitReader {
  private pos = 0;

  constructor(private readonly data: Uint8Array) {}

  /** the bits not read yet */
  get left(): number {
    return this.data.length * 8 - this.pos;
  }

  /** the next `bits` bits as an unsigned number, or null when the data ends first */
  read(bits: number): number | null {
    if (this.pos + bits > this.data.length * 8) return null;
    let v = 0;
    for (let i = 0; i < bits; i++) {
      const p = this.pos + i;
      v = v * 2 + ((this.data[p >> 3] >> (7 - (p & 7))) & 1);
    }
    this.pos += bits;
    return v;
  }

  /** moves on to the next byte, where the spec starts each vertex and patch */
  align(): void {
    this.pos = Math.ceil(this.pos / 8) * 8;
  }
}

/** A raw sample of `bits` bits mapped through its Decode range, `lo` to `hi`. */
const decodeSample = (raw: number, bits: number, lo: number, hi: number): number => lo + (raw * (hi - lo)) / (2 ** bits - 1);

/** A vertex's position from its two coordinates (Decode entries 0 to 3). */
function readPoint(br: BitReader, L: MeshLayout): Pt | null {
  const xr = br.read(L.bpcoord);
  const yr = br.read(L.bpcoord);
  if (xr === null || yr === null) return null;
  const d = (i: number, dflt: number): number => L.decode[i] ?? dflt;
  return { x: decodeSample(xr, L.bpcoord, d(0, 0), d(1, 1)), y: decodeSample(yr, L.bpcoord, d(2, 0), d(3, 1)) };
}

/** A vertex's colour components (Decode entries from 4 on, two a component). */
function readColour(br: BitReader, L: MeshLayout): number[] | null {
  const out: number[] = [];
  for (let k = 0; k < L.comps; k++) {
    const raw = br.read(L.bpcomp);
    if (raw === null) return null;
    out.push(decodeSample(raw, L.bpcomp, L.decode[4 + 2 * k] ?? 0, L.decode[5 + 2 * k] ?? 1));
  }
  return out;
}

/** A vertex: its position, then its colour. */
function readVertex(br: BitReader, L: MeshLayout): MeshVertex | null {
  const p = readPoint(br, L);
  const c = p ? readColour(br, L) : null;
  return p && c ? { x: p.x, y: p.y, c } : null;
}

/**
 * The triangles of a free-form (type 4) or lattice (type 5) mesh, each as its three vertices. A free-form vertex
 * carries a flag: 0 starts a triangle with the next two vertices, 1 continues from the last two of the previous
 * triangle, 2 from its first and last. A lattice is rows of `verticesPerRow` vertices, each square of four
 * between two rows cut into two triangles. Null when the data holds no whole triangle or too many.
 */
export function readMeshTriangles(data: Uint8Array, type: 4 | 5, L: MeshLayout): [MeshVertex, MeshVertex, MeshVertex][] | null {
  const br = new BitReader(data);
  const out: [MeshVertex, MeshVertex, MeshVertex][] = [];
  if (type === 4) {
    // a flagged vertex, with the byte boundary after it that the spec puts at the end of each
    const flagged = (): { flag: number; v: MeshVertex } | null => {
      const flag = br.read(L.bpflag);
      if (flag === null) return null;
      const v = readVertex(br, L);
      if (!v) return null;
      br.align();
      return { flag, v };
    };
    let cur: [MeshVertex, MeshVertex, MeshVertex] | null = null;
    while (br.left > 0) {
      const first = flagged();
      if (!first) break;
      if (first.flag === 0 || cur === null) {
        const second = flagged();
        const third = second ? flagged() : null;
        if (!second || !third) break;
        cur = [first.v, second.v, third.v];
      } else if (first.flag === 1) {
        cur = [cur[1], cur[2], first.v];
      } else {
        cur = [cur[0], cur[2], first.v];
      }
      out.push(cur);
      if (out.length > MESH_ELEMENT_CAP) return null;
    }
  } else {
    const per = L.verticesPerRow;
    if (!(per >= 2)) return null;
    const verts: MeshVertex[] = [];
    for (;;) {
      const v = readVertex(br, L);
      if (!v) break;
      verts.push(v);
      if (verts.length > MESH_ELEMENT_CAP * 2) return null;
    }
    const rows = Math.floor(verts.length / per);
    for (let row = 0; row + 1 < rows; row++) {
      for (let col = 0; col + 1 < per; col++) {
        const a = verts[row * per + col];
        const b = verts[row * per + col + 1];
        const c = verts[(row + 1) * per + col];
        const d = verts[(row + 1) * per + col + 1];
        out.push([a, b, c], [b, d, c]);
        if (out.length > MESH_ELEMENT_CAP) return null;
      }
    }
  }
  return out.length > 0 ? out : null;
}

/**
 * The position in a patch's 4 by 4 points p[i][j] of each of the twelve boundary points in the order the data
 * gives them (p00, p01, p02, p03, p13, p23, p33, p32, p31, p30, p20, p10); the four inner points of a tensor
 * patch follow, in the order p11, p12, p22, p21.
 */
const BOUNDARY: readonly (readonly [number, number])[] = [[0, 0], [0, 1], [0, 2], [0, 3], [1, 3], [2, 3], [3, 3], [3, 2], [3, 1], [3, 0], [2, 0], [1, 0]];
const INNER: readonly (readonly [number, number])[] = [[1, 1], [1, 2], [2, 2], [2, 1]];

/**
 * The patches of a Coons (type 6) or tensor (type 7) mesh. A patch with flag 0 gives all its points and four corner
 * colours; flag 1, 2 or 3 takes the previous patch's edge (its points 3f to 3f+3 round the boundary, and its colours
 * f and f+1) and gives the other eight boundary points and two colours. A Coons patch's four inner points are worked
 * out from its boundary, as the spec's tensor form of a Coons patch. Null when no patch is whole or there are more
 * than MESH_PIECE_CAP.
 */
export function readMeshPatches(data: Uint8Array, type: 6 | 7, L: MeshLayout): MeshPatch[] | null {
  const br = new BitReader(data);
  const out: MeshPatch[] = [];
  let prev: MeshPatch | null = null;
  const prevBoundary = (pt: MeshPatch): Pt[] => BOUNDARY.map(([i, j]) => pt.p[i][j]);
  for (;;) {
    const flag = br.read(L.bpflag);
    if (flag === null) break;
    if (flag !== 0 && (flag > 3 || prev === null)) return out.length > 0 ? out : null;
    const boundary: (Pt | null)[] = new Array<Pt | null>(12).fill(null);
    const colours: (readonly number[] | null)[] = [null, null, null, null];
    let first = 0;
    if (flag !== 0 && prev) {
      // the shared edge: the previous patch's points 3f to 3f+3 (round the boundary) become this patch's first four
      const before = prevBoundary(prev);
      for (let k = 0; k < 4; k++) boundary[k] = before[(3 * flag + k) % 12];
      const cols = prev.c;
      colours[0] = cols[flag % 4];
      colours[1] = cols[(flag + 1) % 4];
      first = 4;
    }
    let ok = true;
    for (let k = first; k < 12 && ok; k++) {
      const p = readPoint(br, L);
      if (!p) ok = false;
      else boundary[k] = p;
    }
    const inner: Pt[] = [];
    if (ok && type === 7) {
      for (let k = 0; k < 4 && ok; k++) {
        const p = readPoint(br, L);
        if (!p) ok = false;
        else inner.push(p);
      }
    }
    for (let k = flag === 0 ? 0 : 2; k < 4 && ok; k++) {
      const c = readColour(br, L);
      if (!c) ok = false;
      else colours[k] = c;
    }
    if (!ok || boundary.some((p) => p === null) || colours.some((c) => c === null)) break;
    const p: Pt[][] = [0, 1, 2, 3].map(() => new Array<Pt>(4));
    BOUNDARY.forEach(([i, j], k) => (p[i][j] = boundary[k] as Pt));
    if (type === 7) INNER.forEach(([i, j], k) => (p[i][j] = inner[k]));
    else coonsInner(p);
    const patch: MeshPatch = { p, c: colours as number[][] };
    out.push(patch);
    // each patch is at least one piece, and each is sampled on a 17 by 17 grid, so a mesh with more patches than the cap is left to its mean colour
    if (out.length > MESH_PIECE_CAP) return null;
    prev = patch;
    br.align();
  }
  return out.length > 0 ? out : null;
}

/**
 * The four inner points of a Coons patch, from its twelve boundary points (the spec's formulas for the tensor
 * form of a Coons patch): each is (-4 corner + 6 two neighbours - 2 two far corners + 3 two edge points - the opposite corner) / 9.
 */
function coonsInner(p: Pt[][]): void {
  const comb = (terms: [number, Pt][]): Pt => {
    let x = 0;
    let y = 0;
    for (const [w, q] of terms) {
      x += w * q.x;
      y += w * q.y;
    }
    return { x: x / 9, y: y / 9 };
  };
  p[1][1] = comb([[-4, p[0][0]], [6, p[0][1]], [6, p[1][0]], [-2, p[0][3]], [-2, p[3][0]], [3, p[3][1]], [3, p[1][3]], [-1, p[3][3]]]);
  p[1][2] = comb([[-4, p[0][3]], [6, p[0][2]], [6, p[1][3]], [-2, p[0][0]], [-2, p[3][3]], [3, p[3][2]], [3, p[1][0]], [-1, p[3][0]]]);
  p[2][1] = comb([[-4, p[3][0]], [6, p[3][1]], [6, p[2][0]], [-2, p[3][3]], [-2, p[0][0]], [3, p[0][1]], [3, p[2][3]], [-1, p[0][3]]]);
  p[2][2] = comb([[-4, p[3][3]], [6, p[3][2]], [6, p[2][3]], [-2, p[3][0]], [-2, p[0][3]], [3, p[0][2]], [3, p[2][0]], [-1, p[0][0]]]);
}

/** A point of a patch's surface at (u, v), each 0 to 1: the tensor product of its 16 points with the cubic Bernstein polynomials. */
export function patchPoint(p: Pt[][], u: number, v: number): Pt {
  const bu = bernstein(u);
  const bv = bernstein(v);
  let x = 0;
  let y = 0;
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      const w = bu[i] * bv[j];
      x += w * p[i][j].x;
      y += w * p[i][j].y;
    }
  }
  return { x, y };
}

/** The four cubic Bernstein weights at t. */
function bernstein(t: number): [number, number, number, number] {
  const s = 1 - t;
  return [s * s * s, 3 * t * s * s, 3 * t * t * s, t * t * t];
}

/** A patch's colour components at (u, v): bilinear in its corners c00 (at 0, 0), c03, c33 and c30. */
function patchColour(c: readonly (readonly number[])[], u: number, v: number): number[] {
  const w = [(1 - u) * (1 - v), (1 - u) * v, u * v, u * (1 - v)];
  return c[0].map((_, k) => w[0] * c[0][k] + w[1] * c[1][k] + w[2] * c[2][k] + w[3] * c[3][k]);
}

/** Whether a polygon's corners turn one way all round (a quadrilateral that doesn't fold). */
function convex(pts: readonly Pt[]): boolean {
  let sign = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const c = pts[(i + 2) % pts.length];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-12) continue;
    if (sign === 0) sign = Math.sign(cross);
    else if (Math.sign(cross) !== sign) return false;
  }
  return true;
}

/** How far a point lies from the segment a to b. */
function offSegment(q: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / len2)) : 0;
  return Math.hypot(q.x - (a.x + t * dx), q.y - (a.y + t * dy));
}

/**
 * The cells along u and along v a patch needs for its curves to stay within 1/400 of its size: a cubic whose inner
 * control points lie d off its chord strays about 3d/4n² from n straight pieces, at most 16 a direction. The rows
 * p[i][0..3] are cubics in v and the columns p[0..3][j] cubics in u.
 */
function curveCells(p: Pt[][]): { nu: number; nv: number } {
  const all = p.flat();
  const xs = all.map((q) => q.x);
  const ys = all.map((q) => q.y);
  const tol = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 400;
  if (!(tol > 0)) return { nu: 1, nv: 1 };
  const pieces = (d: number): number => (d <= tol ? 1 : Math.min(16, Math.ceil(Math.sqrt((0.75 * d) / tol))));
  let dv = 0;
  let du = 0;
  for (let k = 0; k < 4; k++) {
    dv = Math.max(dv, offSegment(p[k][1], p[k][0], p[k][3]), offSegment(p[k][2], p[k][0], p[k][3]));
    du = Math.max(du, offSegment(p[1][k], p[0][k], p[3][k]), offSegment(p[2][k], p[0][k], p[3][k]));
  }
  return { nu: pieces(du), nv: pieces(dv) };
}

/** The midpoint of two colours' components. */
const mid3 = (a: readonly number[], b: readonly number[]): number[] => a.map((v, k) => (v + (b[k] ?? v)) / 2);

interface Corner extends Pt {
  c: readonly number[];
  rgb: readonly number[];
}

/**
 * The pieces of a triangle mesh: each triangle cut in two at the middle of its longest side while its corners'
 * colours differ by more than STEP a channel (down to MAX_TRIANGLE_DEPTH, and no further than the piece budget a
 * triangle has), each piece its colour at its centre. Gouraud shading: the colour components are interpolated
 * across a triangle, then converted, so a piece's colour is its components' average at its centre.
 */
export function meshTriangles(tris: readonly [MeshVertex, MeshVertex, MeshVertex][], rgbOf: RgbOf): MeshPiece[] {
  // every triangle gets an equal share of the cap, and at least one piece
  const budget = Math.max(1, Math.floor(MESH_PIECE_CAP / Math.max(1, tris.length)));
  const out: MeshPiece[] = [];
  const toCorner = (v: MeshVertex): Corner | null => {
    const rgb = rgbOf(v.c);
    return rgb ? { x: v.x, y: v.y, c: v.c, rgb } : null;
  };
  const cut = (a: Corner, b: Corner, c: Corner, room: number, depth: number): void => {
    const variation = Math.max(...[0, 1, 2].map((k) => Math.max(a.rgb[k], b.rgb[k], c.rgb[k]) - Math.min(a.rgb[k], b.rgb[k], c.rgb[k])));
    if (variation <= STEP || room < 2 || depth >= MAX_TRIANGLE_DEPTH) {
      const comps = a.c.map((_, k) => (a.c[k] + b.c[k] + c.c[k]) / 3);
      const rgb = rgbOf(comps);
      if (rgb) out.push({ pts: [a, b, c], rgb });
      return;
    }
    // split the longest side at its middle: the two halves each keep the opposite corner
    const sides: [Corner, Corner, Corner][] = [[a, b, c], [b, c, a], [c, a, b]];
    const len = (p: Pt, q: Pt): number => Math.hypot(p.x - q.x, p.y - q.y);
    const [p, q, r] = sides.reduce((best, s) => (len(s[0], s[1]) > len(best[0], best[1]) ? s : best));
    const m = toCorner({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, c: mid3(p.c, q.c) });
    if (!m) return;
    const half = Math.floor(room / 2);
    cut(p, m, r, half, depth + 1);
    cut(m, q, r, half, depth + 1);
  };
  for (const [va, vb, vc] of tris) {
    const a = toCorner(va);
    const b = toCorner(vb);
    const c = toCorner(vc);
    if (a && b && c) cut(a, b, c, budget, 0);
  }
  return out;
}

/**
 * The pieces of a Coons or tensor mesh: each patch a grid of cells, as many along each direction as the colour
 * run along its middle line needs (bandCount, at most 32), each cell its colour at its centre. The cells of all
 * patches are capped at MESH_PIECE_CAP: while there are more, every patch's grid is halved. A cell that isn't
 * convex (a folded patch) is cut into four triangles about its centre, so each piece is convex for the clip.
 */
export function meshPatches(patches: readonly MeshPatch[], rgbOf: RgbOf): MeshPiece[] {
  // the colour at a grid of 17 by 17 places over each patch (a colour is bilinear, so a middle line can be flat while
  // the patch isn't): the cells along each direction are as many as the colour changes along its steepest line
  const SAMPLES = 16;
  const grid = patches.map((pt) => {
    const at: number[][][] = [];
    for (let i = 0; i <= SAMPLES; i++) {
      at.push([]);
      for (let j = 0; j <= SAMPLES; j++) at[i].push(rgbOf(patchColour(pt.c, i / SAMPLES, j / SAMPLES)) ?? [0, 0, 0]);
    }
    let alongU = 0;
    let alongV = 0;
    for (let j = 0; j <= SAMPLES; j++) alongU = Math.max(alongU, totalVariation(at.map((row) => row[j])));
    for (let i = 0; i <= SAMPLES; i++) alongV = Math.max(alongV, totalVariation(at[i]));
    // and as many as its curves need to keep their shape, so a patch of one colour still has its curved edges
    const curve = curveCells(pt.p);
    return { nx: Math.min(32, Math.max(bandCount(alongU), curve.nu)), ny: Math.min(32, Math.max(bandCount(alongV), curve.nv)) };
  });
  // halve every grid until the cells fit the cap
  let total = grid.reduce((s, g) => s + g.nx * g.ny, 0);
  while (total > MESH_PIECE_CAP && grid.some((g) => g.nx > 1 || g.ny > 1)) {
    for (const g of grid) {
      g.nx = Math.ceil(g.nx / 2);
      g.ny = Math.ceil(g.ny / 2);
    }
    total = grid.reduce((s, g) => s + g.nx * g.ny, 0);
  }
  const out: MeshPiece[] = [];
  patches.forEach((pt, n) => {
    const { nx, ny } = grid[n];
    // where a patch folds over itself, the spec paints the part with the larger v on top, and of equal v the larger
    // u: so the cells are painted v outermost, each row of u in turn
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const u0 = i / nx;
        const u1 = (i + 1) / nx;
        const v0 = j / ny;
        const v1 = (j + 1) / ny;
        const rgb = rgbOf(patchColour(pt.c, (u0 + u1) / 2, (v0 + v1) / 2));
        if (!rgb) continue;
        const quad = [patchPoint(pt.p, u0, v0), patchPoint(pt.p, u1, v0), patchPoint(pt.p, u1, v1), patchPoint(pt.p, u0, v1)];
        if (convex(quad)) {
          out.push({ pts: quad, rgb });
          continue;
        }
        const centre = { x: (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4, y: (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4 };
        for (let k = 0; k < 4; k++) out.push({ pts: [quad[k], quad[(k + 1) % 4], centre], rgb });
      }
    }
  });
  return out;
}
