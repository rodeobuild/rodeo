// MicroStation V7 B-spline surfaces (no DOM, so it runs under Node in checks). A surface is a complex
// chain in the element stream, laid out by ISFF's "B-spline Surfaces" section: a surface header (type 24)
// that stores the U and V orders, pole counts, knot counts and rule lines; then, in this order, its
// knots (one type 26 element with the U knots and then the V knots, when non-uniform), its boundaries
// (type 25, the trims, when the surface is trimmed), and one type 21 element per row of poles (each row a
// line string: a count at byte 36, then the poles), each followed by a weight element (type 28, one weight
// per pole in the row) when the surface is rational. The chain's length is in the header: its descriptor
// counts the bytes after the descriptor word (byte 40), so the chain ends at 40 + 2 × descriptor bytes
// past the header. The layouts were read from the bytes of samp4.dgn (Apache-2.0, DGNLib's MicroStation
// samples): all 196 surfaces end their chain exactly there, every row has the header's pole count, and
// every surface's range block is its control net's bounds within 3 UOR (dgnSurfaces.check.ts). Knots,
// weights and boundary points are integers over 2^31 - 1, as a curve's are (dgnCurves.ts).

import earcut from "earcut";
import { u16, vax32, type Element, type Pt3 } from "./dgnViews.ts";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** Knots, weights and boundary points are stored over 2^31 - 1 (ISFF: the low bit is 1/(2^31 - 1)). */
const KNOT_SCALE = 2147483647;

/** The most refinements of a trimmed surface's triangles (each one splits every triangle into four). */
const MAX_REFINE_LEVELS = 6;

/** A trimmed surface's triangles stop being split once there would be more than this many. */
const MAX_TRIANGLES = 60000;

/** The byte just past a surface's chain: its descriptor counts from byte 40, after the descriptor word at 36. */
export function surfaceChainEnd(b: Uint8Array, header: Element): number {
  return header.at + 40 + 2 * (vax32(b, header.at + 36) >>> 0);
}

/** A UV point in the surface's parameter space, each coordinate 0 to 1. */
export type UV = [number, number];

/**
 * A surface's trims: its boundary loops in UV, each a closed ring with its first point not repeated. The
 * header's holeOrigin bit (the H bit of the display header, bit 15 of the word at 32) says which side of
 * the loops is kept: holes (bit set) removes the area inside them, otherwise the kept area is inside them.
 * ISFF's "Sense" paragraph states the reverse of the H-bit's own meaning (0 solid, 1 hole); the reading
 * here follows the H bit, and dgnSurfaces.check.ts shows what each reading gives on samp4.dgn.
 */
export interface SurfaceTrim {
  readonly loops: readonly (readonly UV[])[];
  readonly holes: boolean;
}

/** A B-spline surface ready to sample: poles and weights as a grid, one row per V pole row. */
export interface BsplineSurface {
  /** the poles in UORs, as [row][column] = [x, y, z] (rows are V, columns are U) */
  readonly poles: readonly (readonly number[][])[];
  /** one weight per pole, same grid, for a rational surface; null otherwise */
  readonly weights: readonly (readonly number[])[] | null;
  readonly knotsU: readonly number[];
  readonly knotsV: readonly number[];
  readonly degreeU: number;
  readonly degreeV: number;
  /** the trims, or null when the surface is not trimmed */
  readonly trim: SurfaceTrim | null;
}

/**
 * Reads a surface from its header and its chain (every element the descriptor covers, in order). Returns
 * the surface, or the reason it is not read: a closed direction with stored knots, a count that disagrees
 * with the header, a boundary that does not close, a row that is short or missing its weights, or knots
 * out of order or outside 0 to 1.
 */
export function readBsplineSurface(b: Uint8Array, header: Element, chain: readonly Element[], dimension: 2 | 3): BsplineSurface | string {
  const flags = u16(b, header.at + 40);
  const rational = (flags & 0x40) !== 0;
  const orderU = (flags & 0xf) + 2;
  const cols = u16(b, header.at + 42);
  const knotsUCount = u16(b, header.at + 44);
  const vword = u16(b, header.at + 48);
  const orderV = (vword & 0xf) + 2;
  const rows = u16(b, header.at + 50);
  const knotsVCount = u16(b, header.at + 52);
  const bounds = u16(b, header.at + 56);
  if ((flags & 0x80) !== 0 || (vword & 0x80) !== 0) return "closed surface (not read)";
  if (cols < orderU || rows < orderV) return "fewer poles than the order";
  if (knotsUCount > 0 && knotsUCount !== cols - orderU) return "U knot count disagrees with the header";
  if (knotsVCount > 0 && knotsVCount !== rows - orderV) return "V knot count disagrees with the header";
  let k = 0;
  const storedCount = knotsUCount + knotsVCount;
  let knotEl: Element | null = null;
  if (storedCount > 0) {
    if (k >= chain.length || chain[k].type !== 26) return "non-uniform surface without a knot element";
    knotEl = chain[k];
    k++;
    if (knotEl.end - knotEl.at < 36 + 4 * storedCount) return "knot element short";
  }
  // the boundaries come after the knots and before the first pole row (ISFF's order of elements)
  const boundaryEls: Element[] = [];
  while (k < chain.length && chain[k].type === 25) boundaryEls.push(chain[k++]);
  const trim = readTrim(b, boundaryEls, bounds, header);
  if (typeof trim === "string") return trim;
  // one knot element holds the U knots, then the V knots
  const knotValue = (i: number): number => (knotEl ? vax32(b, knotEl.at + 36 + 4 * i) / KNOT_SCALE : 0);
  const storedU = Array.from({ length: knotsUCount }, (_, i) => knotValue(i));
  const storedV = Array.from({ length: knotsVCount }, (_, i) => knotValue(knotsUCount + i));
  for (const kv of [storedU, storedV]) {
    for (let i = 0; i < kv.length; i++) {
      if (!Number.isFinite(kv[i]) || kv[i] < 0 || kv[i] > 1) return "knot outside 0 to 1";
      if (i > 0 && kv[i] < kv[i - 1]) return "knots out of order";
    }
  }
  const poles: number[][][] = [];
  const weights: number[][] | null = rational ? [] : null;
  for (let r = 0; r < rows; r++) {
    const row = chain[k];
    if (!row || row.type !== 21) return "pole row missing";
    if (u16(b, row.at + 36) !== cols) return "pole row count disagrees with the header";
    if (row.end - row.at < 38 + cols * dimension * 4) return "pole row short";
    const line: number[][] = [];
    for (let c = 0; c < cols; c++) {
      const o = row.at + 38 + c * dimension * 4;
      line.push(dimension === 3 ? [vax32(b, o), vax32(b, o + 4), vax32(b, o + 8)] : [vax32(b, o), vax32(b, o + 4), 0]);
    }
    poles.push(line);
    k++;
    if (rational) {
      const w = chain[k];
      if (!w || w.type !== 28) return "rational row without weights";
      if (w.end - w.at < 36 + 4 * cols) return "weight row short";
      const wr: number[] = [];
      for (let c = 0; c < cols; c++) {
        const v = vax32(b, w.at + 36 + 4 * c) / KNOT_SCALE;
        if (!(v > 0) || !Number.isFinite(v)) return "weight not positive";
        wr.push(v);
      }
      weights!.push(wr);
      k++;
    }
  }
  if (k !== chain.length) return "elements after the last pole row";
  return {
    poles,
    weights,
    knotsU: fullKnots(storedU, cols, orderU),
    knotsV: fullKnots(storedV, rows, orderV),
    degreeU: orderU - 1,
    degreeV: orderV - 1,
    trim,
  };
}

/**
 * The trims from the boundary elements (type 25). Each element holds a boundary number at byte 36, a point
 * count at 38 and the points from 40, each point two integers over 2^31 - 1 (U then V). Elements with the
 * same number make one loop, in order; the loop closes on its first point, which the last element may repeat
 * (a loop over two elements repeats the first element's first point at the join's end, as samp4 does). The
 * header's count is the number of distinct boundaries. Returns null for an untrimmed surface, or the reason.
 */
function readTrim(b: Uint8Array, els: readonly Element[], count: number, header: Element): SurfaceTrim | string | null {
  if (count === 0 && els.length === 0) return null;
  if (count === 0) return "boundary elements without a boundary count";
  if (els.length === 0) return "boundary count without boundary elements";
  const order: number[] = [];
  const groups = new Map<number, UV[]>();
  for (const el of els) {
    const n = u16(b, el.at + 38);
    if (el.end - el.at < 40 + 8 * n) return "boundary element short";
    const number = u16(b, el.at + 36);
    let pts = groups.get(number);
    if (!pts) {
      pts = [];
      groups.set(number, pts);
      order.push(number);
    }
    for (let p = 0; p < n; p++) {
      const u = vax32(b, el.at + 40 + 8 * p) / KNOT_SCALE;
      const v = vax32(b, el.at + 44 + 8 * p) / KNOT_SCALE;
      if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) return "boundary point outside 0 to 1";
      pts.push([u, v]);
    }
  }
  if (groups.size !== count) return "boundary count disagrees with the header";
  const loops: UV[][] = [];
  for (const number of order) {
    const loop = closedLoop(groups.get(number)!);
    if (!loop) return `boundary ${number} does not close on its first point`;
    loops.push(loop);
  }
  return { loops, holes: (u16(b, header.at + 32) & 0x8000) !== 0 };
}

const sameUV = (a: UV, b: UV): boolean => Math.abs(a[0] - b[0]) < 1e-12 && Math.abs(a[1] - b[1]) < 1e-12;

/** A loop's points with repeats of the point before dropped, and its closing repeat of the first point too; null when it does not close or is under three points. */
function closedLoop(pts: readonly UV[]): UV[] | null {
  const out: UV[] = [];
  for (const p of pts) if (out.length === 0 || !sameUV(out[out.length - 1], p)) out.push(p);
  if (out.length < 2 || !sameUV(out[0], out[out.length - 1])) return null;
  out.pop();
  return out.length >= 3 ? out : null;
}

/**
 * The full knot vector of an open direction: the order repeated at each end, around the stored interior
 * knots, or evenly spaced interior knots when none are stored (uniform, clamped, as dgnCurves.ts does).
 */
function fullKnots(stored: readonly number[], poleCount: number, order: number): number[] {
  if (stored.length > 0) {
    return [...Array(order).fill(0), ...stored, ...Array(order).fill(1)];
  }
  const spans = poleCount - order + 1;
  const interior = Array.from({ length: poleCount - order }, (_, i) => (i + 1) / spans);
  return [...Array(order).fill(0), ...interior, ...Array(order).fill(1)];
}

/**
 * The surface as a grid of UOR points, [row][column] = [x, y, z]: each knot span is cut into `steps`
 * pieces in each direction, and the rational surface is the weighted sum over the poles (the NURBS
 * book's surface point, with the basis functions of dgnCurves.ts).
 */
export function sampleSurface(s: BsplineSurface, steps: number): number[][][] {
  const r = wasm.call(62, { poles: s.poles, weights: s.weights, knotsU: s.knotsU, knotsV: s.knotsV, degreeU: s.degreeU, degreeV: s.degreeV, steps });
  return r === NO_WASM ? sampleSurfaceTs(s, steps) : (r as number[][][]);
}

/** sampleSurface in the TypeScript (what dgn.wasm's operation 62 gives, to the bit). */
export function sampleSurfaceTs(s: BsplineSurface, steps: number): number[][][] {
  const { us, vs } = gridParams(s, steps);
  return vs.map((v) => us.map((u) => pointAt(s, u, v)));
}

/** The point of a surface at (u, v) in its parameter space, in UORs. */
export function pointAt(s: BsplineSurface, u: number, v: number): number[] {
  const nu = s.poles[0].length;
  const nv = s.poles.length;
  const pu = s.degreeU;
  const pv = s.degreeV;
  const sv = findSpan(s.knotsV, pv, nv, v);
  const bv = basisFuns(s.knotsV, sv, v, pv);
  const su = findSpan(s.knotsU, pu, nu, u);
  const bu = basisFuns(s.knotsU, su, u, pu);
  const acc = [0, 0, 0];
  let wsum = 0;
  for (let j = 0; j <= pv; j++) {
    const pr = sv - pv + j;
    for (let i = 0; i <= pu; i++) {
      const col = su - pu + i;
      const w = s.weights ? s.weights[pr][col] : 1;
      const f = bu[i] * bv[j] * w;
      wsum += f;
      const p = s.poles[pr][col];
      acc[0] += f * p[0];
      acc[1] += f * p[1];
      acc[2] += f * p[2];
    }
  }
  return acc.map((x) => x / wsum);
}

/** The parameter values of a grid: each knot span cut into `steps` pieces, both ends included. */
function gridParams(s: BsplineSurface, steps: number): { us: number[]; vs: number[] } {
  return {
    us: spanPoints(s.knotsU, s.poles[0].length, s.degreeU, steps),
    vs: spanPoints(s.knotsV, s.poles.length, s.degreeV, steps),
  };
}

function spanPoints(k: readonly number[], n: number, p: number, steps: number): number[] {
  const lo = k[p];
  const hi = k[n];
  const spans = spanCount(k, n, p);
  const count = Math.max(1, spans * steps);
  const list: number[] = [];
  for (let i = 0; i <= count; i++) list.push(i === count ? hi : lo + ((hi - lo) * i) / count);
  return list;
}

/** The number of knot spans between the first and the last pole of a direction. */
function spanCount(k: readonly number[], n: number, p: number): number {
  let spans = 0;
  for (let i = p; i < n; i++) if (k[i] < k[i + 1]) spans++;
  return spans;
}

/** A surface's mesh: polygons of UOR corners, each with its corners' UV points in the surface's space. */
export interface SurfaceMesh {
  /** untrimmed: quads of the grid; trimmed: triangles cut to the loops. Each corner is [x, y, z] in UORs */
  readonly polygons: readonly (readonly Pt3[])[];
  /** the same corners in the surface's parameter space, in the same order */
  readonly uv: readonly (readonly UV[])[];
}

/**
 * The mesh of a surface, ready to draw. An untrimmed surface is a grid of quads, each knot span cut into
 * `steps` pieces. A trimmed one is triangulated inside its loops, in UV (earcut, the same helper the fills
 * use): the outer square with the loops as holes when they are holes, else each loop on its own. The
 * triangles are split into four, a level at a time, until none is longer than a grid cell, so the cut
 * edge follows its loop and the surface's curve shows inside it. Returns the reason it cannot be cut:
 * nested loops, or a trim that leaves no area.
 */
export function meshSurface(s: BsplineSurface, steps: number): SurfaceMesh | string {
  if (!s.trim) {
    const { us, vs } = gridParams(s, steps);
    const grid = vs.map((v) => us.map((u) => pointAt(s, u, v)));
    const uvGrid = vs.map((v) => us.map((u): UV => [u, v]));
    const polygons: Pt3[][] = [];
    const uv: UV[][] = [];
    for (let r = 0; r + 1 < grid.length; r++) {
      for (let c = 0; c + 1 < grid[r].length; c++) {
        const idx: [number, number][] = [[r, c], [r, c + 1], [r + 1, c + 1], [r + 1, c]];
        polygons.push(idx.map(([i, j]) => [grid[i][j][0], grid[i][j][1], grid[i][j][2]] as Pt3));
        uv.push(idx.map(([i, j]) => uvGrid[i][j]));
      }
    }
    return { polygons, uv };
  }
  return trimmedMesh(s, s.trim, steps);
}

/** The trimmed mesh: triangles in UV cut to the loops, refined toward the grid's cell size, then mapped. */
function trimmedMesh(s: BsplineSurface, trim: SurfaceTrim, steps: number): SurfaceMesh | string {
  const loops = trim.loops;
  if (loopsMeet(loops)) return "boundaries cross or touch (not cut)";
  for (let i = 0; i < loops.length; i++) {
    for (let j = 0; j < loops.length; j++) {
      if (i !== j && pointInRing(loops[i][0], loops[j])) return "nested boundaries (not read)";
    }
  }
  const verts: UV[] = [];
  let tris: number[][] = [];
  // the holes case: the square with every loop as a hole; the other case: each loop's inside on its own
  const rings: UV[][][] = trim.holes ? [[[[0, 0], [1, 0], [1, 1], [0, 1]], ...loops.map((l) => [...l])]] : loops.map((l) => [[...l]]);
  for (const group of rings) {
    const start = verts.length;
    const data: number[] = [];
    const holeIndex: number[] = [];
    group.forEach((ring, r) => {
      if (r > 0) holeIndex.push(data.length / 2);
      for (const p of ring) {
        data.push(p[0], p[1]);
        verts.push(p);
      }
    });
    const idx = earcut(data, holeIndex.length ? holeIndex : null, 2);
    for (let t = 0; t + 2 < idx.length; t += 3) tris.push([start + idx[t], start + idx[t + 1], start + idx[t + 2]]);
  }
  tris = tris.filter((t) => triangleArea(verts, t) > 0);
  const area = tris.reduce((sum, t) => sum + triangleArea(verts, t), 0);
  if (!(area > 1e-12)) return "the trim leaves no area";
  // the largest UV edge a triangle may keep: one grid cell of the untrimmed mesh (steps to a span)
  const cells = steps * Math.max(spanCount(s.knotsU, s.poles[0].length, s.degreeU), spanCount(s.knotsV, s.poles.length, s.degreeV), 1);
  const limit = 1 / cells;
  for (let level = 0; level < MAX_REFINE_LEVELS && tris.length * 4 <= MAX_TRIANGLES; level++) {
    let longest = 0;
    for (const t of tris) {
      for (let e = 0; e < 3; e++) longest = Math.max(longest, dist(verts[t[e]], verts[t[(e + 1) % 3]]));
    }
    if (longest <= limit) break;
    const mid = new Map<string, number>();
    const midpoint = (a: number, b: number): number => {
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      let m = mid.get(key);
      if (m === undefined) {
        const pa = verts[a], pb = verts[b];
        m = verts.length;
        verts.push([(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2]);
        mid.set(key, m);
      }
      return m;
    };
    const next: number[][] = [];
    for (const [a, b, c] of tris) {
      const ab = midpoint(a, b), bc = midpoint(b, c), ca = midpoint(c, a);
      next.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
    }
    tris = next;
  }
  const polygons: Pt3[][] = [];
  const uv: UV[][] = [];
  for (const t of tris) {
    const corners = t.map((i) => verts[i]);
    uv.push(corners);
    polygons.push(corners.map(([u, v]) => {
      const p = pointAt(s, u, v);
      return [p[0], p[1], p[2]] as Pt3;
    }));
  }
  return { polygons, uv };
}

const dist = (a: UV, b: UV): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * Whether any two segments of the loops cross or touch, other than neighbours in one loop (which share a
 * corner). Earcut cannot cut a ring that meets itself, so such a trim is refused rather than drawn wrong.
 */
function loopsMeet(loops: readonly (readonly UV[])[]): boolean {
  const segs: { loop: number; a: UV; b: UV; index: number }[] = [];
  loops.forEach((loop, li) => loop.forEach((p, i) => segs.push({ loop: li, a: p, b: loop[(i + 1) % loop.length], index: i })));
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const x = segs[i], y = segs[j];
      if (x.loop === y.loop) {
        const n = loops[x.loop].length;
        // neighbours (sharing a corner) are not a crossing
        if ((x.index + 1) % n === y.index || (y.index + 1) % n === x.index) continue;
      }
      if (segmentsMeet(x.a, x.b, y.a, y.b)) return true;
    }
  }
  return false;
}

/** Whether two closed segments meet: a proper crossing, or an end or a corner of one on the other. */
function segmentsMeet(p1: UV, p2: UV, p3: UV, p4: UV): boolean {
  const EPS = 1e-12;
  const orient = (a: UV, b: UV, c: UV): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const onSegment = (a: UV, b: UV, c: UV): boolean =>
    Math.min(a[0], b[0]) - EPS <= c[0] && c[0] <= Math.max(a[0], b[0]) + EPS && Math.min(a[1], b[1]) - EPS <= c[1] && c[1] <= Math.max(a[1], b[1]) + EPS;
  const d1 = orient(p3, p4, p1), d2 = orient(p3, p4, p2), d3 = orient(p1, p2, p3), d4 = orient(p1, p2, p4);
  if (((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS))) return true;
  if (Math.abs(d1) <= EPS && onSegment(p3, p4, p1)) return true;
  if (Math.abs(d2) <= EPS && onSegment(p3, p4, p2)) return true;
  if (Math.abs(d3) <= EPS && onSegment(p1, p2, p3)) return true;
  if (Math.abs(d4) <= EPS && onSegment(p1, p2, p4)) return true;
  return false;
}

function triangleArea(verts: readonly UV[], t: readonly number[]): number {
  const [a, b, c] = t.map((i) => verts[i]);
  return Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
}

/** Whether a point lies inside a closed ring (even-odd ray cast, as the fills use). */
export function pointInRing(p: UV, ring: readonly UV[]): boolean {
  let inside = false;
  for (let j = 0, m = ring.length - 1; j < ring.length; m = j++) {
    const [xj, yj] = ring[j], [xm, ym] = ring[m];
    if (yj > p[1] !== ym > p[1] && p[0] < ((xm - xj) * (p[1] - yj)) / (ym - yj) + xj) inside = !inside;
  }
  return inside;
}

/** The knot span that holds t (as dgnCurves.ts's findSpan). */
function findSpan(knots: readonly number[], degree: number, poleCount: number, t: number): number {
  if (t >= knots[poleCount]) return poleCount - 1;
  let lo = degree;
  let hi = poleCount;
  let mid = (lo + hi) >> 1;
  while (t < knots[mid] || t >= knots[mid + 1]) {
    if (t < knots[mid]) hi = mid;
    else lo = mid;
    mid = (lo + hi) >> 1;
  }
  return mid;
}

/** The non-zero basis functions at t for the span (the NURBS book's BasisFuns, as dgnCurves.ts). */
function basisFuns(knots: readonly number[], span: number, t: number, degree: number): number[] {
  const n = new Array<number>(degree + 1).fill(0);
  const left = new Array<number>(degree + 1).fill(0);
  const right = new Array<number>(degree + 1).fill(0);
  n[0] = 1;
  for (let j = 1; j <= degree; j++) {
    left[j] = t - knots[span + 1 - j];
    right[j] = knots[span + j] - t;
    let saved = 0;
    for (let r = 0; r < j; r++) {
      const denom = right[r + 1] + left[j - r];
      const temp = denom === 0 ? 0 : n[r] / denom;
      n[r] = saved + right[r + 1] * temp;
      saved = left[j - r] * temp;
    }
    n[j] = saved;
  }
  return n;
}
