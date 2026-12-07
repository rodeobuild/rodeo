// MicroStation V7 B-spline surfaces (no DOM, so it runs under Node in checks). A surface is a complex
// chain in the element stream, laid out by ISFF's "B-spline Surfaces" section: a surface header (type 24)
// that stores the U and V orders, pole counts, knot counts and rule lines; then, in this order, its
// boundaries (type 25, trims, which are not applied here), its knots (one type 26 element with the U knots
// and then the V knots), and one type 21 element per row of poles (each row a line string: a count at
// byte 36, then the poles), each followed by a weight element (type 28, one weight per pole in the row)
// when the surface is rational. The chain's length is in the header: its descriptor counts the bytes
// after the descriptor word (byte 40), so the chain ends at 40 + 2 × descriptor bytes past the header.
// The layouts were read from the bytes of samp4.dgn (Apache-2.0, DGNLib's MicroStation samples): all 196
// surfaces end their chain exactly there, every row has the header's pole count, and every surface's
// range block is its control net's bounds within 3 UOR (dgnSurfaces.check.ts). Knots and weights are
// integers over 2^31 - 1, as a curve's are (dgnCurves.ts).

import { u16, vax32, type Element } from "./dgnViews.ts";

/** Knots and weights are stored over 2^31 - 1 (ISFF: the low bit is 1/(2^31 - 1)). */
const KNOT_SCALE = 2147483647;

/** The byte just past a surface's chain: its descriptor counts from byte 40, after the descriptor word at 36. */
export function surfaceChainEnd(b: Uint8Array, header: Element): number {
  return header.at + 40 + 2 * (vax32(b, header.at + 36) >>> 0);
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
}

/**
 * Reads a surface from its header and its chain (every element the descriptor covers, in order). Returns
 * the surface, or the reason it is not read: trimmed (a type 25 boundary), a closed direction with stored
 * knots, a count that disagrees with the header, a row that is short or missing its weights, or knots out
 * of order or outside 0 to 1.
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
  if (bounds > 0) return "trimmed by boundaries (not applied)";
  if ((flags & 0x80) !== 0 || (vword & 0x80) !== 0) return "closed surface (not read)";
  if (cols < orderU || rows < orderV) return "fewer poles than the order";
  if (knotsUCount > 0 && knotsUCount !== cols - orderU) return "U knot count disagrees with the header";
  if (knotsVCount > 0 && knotsVCount !== rows - orderV) return "V knot count disagrees with the header";
  let k = 0;
  // the boundaries come first; a surface with any is refused above, so none is skipped here
  while (k < chain.length && chain[k].type === 25) k++;
  const storedCount = knotsUCount + knotsVCount;
  let knotEl: Element | null = null;
  if (storedCount > 0) {
    if (k >= chain.length || chain[k].type !== 26) return "non-uniform surface without a knot element";
    knotEl = chain[k];
    k++;
    if (knotEl.end - knotEl.at < 36 + 4 * storedCount) return "knot element short";
  }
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
  };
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
  const nu = s.poles[0].length;
  const nv = s.poles.length;
  const pu = s.degreeU;
  const pv = s.degreeV;
  const out: number[][][] = [];
  const spanPoints = (k: readonly number[], n: number, p: number) => {
    const lo = k[p];
    const hi = k[n];
    const list: number[] = [];
    let spans = 0;
    for (let i = p; i < n; i++) if (k[i] < k[i + 1]) spans++;
    const count = Math.max(1, spans * steps);
    for (let i = 0; i <= count; i++) list.push(i === count ? hi : lo + ((hi - lo) * i) / count);
    return list;
  };
  const us = spanPoints(s.knotsU, nu, pu);
  const vs = spanPoints(s.knotsV, nv, pv);
  for (const v of vs) {
    const row: number[][] = [];
    const sv = findSpan(s.knotsV, pv, nv, v);
    const bv = basisFuns(s.knotsV, sv, v, pv);
    for (const u of us) {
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
      row.push(acc.map((x) => x / wsum));
    }
    out.push(row);
  }
  return out;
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
