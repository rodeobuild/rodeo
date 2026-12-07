// MicroStation V7 B-spline curves (no DOM, so it runs under Node in checks). A curve is a complex chain in
// the element stream: a curve header (type 27) that stores the order, the flags and the counts, then an
// optional knot element (type 26, the interior knots of a non-uniform curve), the pole element (type 21,
// laid out as a line string: a count at byte 36, then the poles), and an optional weight element (type 28,
// one weight per pole for a rational curve). The layouts are the ISFF spec's "B-spline curve header",
// "B-spline Knot element", "B-spline Weight Factor element" and "Line String (Type 4) ... B-spline Pole
// Element (Type 21)" (ISFF is public; facts only). Knots and weights are integers whose low bit is
// 1/(2^31 - 1), so a value is the stored integer over 2^31 - 1.

import { vax32, u16, type Element } from "./dgnViews.ts";

/** The element chain of one curve, after its header: the pole element always, the others when present. */
export interface BsplineKids {
  readonly pole: Element;
  readonly knot: Element | null;
  readonly weight: Element | null;
}

/** A curve ready to sample: its poles and weights in UORs, and its knot vector over its domain. */
export interface BsplineCurve {
  /** the poles in UORs, each of dimension numbers */
  readonly poles: readonly number[][];
  /** one weight per pole for a rational curve, null otherwise */
  readonly weights: readonly number[] | null;
  /** the knot vector: its length is poles + order */
  readonly knots: readonly number[];
  /** the polynomial degree, order - 1 */
  readonly degree: number;
  /** true when the curve is closed (periodic over its poles) */
  readonly closed: boolean;
}

/** Knots and weights are stored over 2^31 - 1 (ISFF: the low bit is 1/(2^31 - 1)). */
const KNOT_SCALE = 2147483647;

/**
 * Reads a curve from its header and chain. Returns the curve, or the reason it is not read (a closed
 * curve with stored knots, a count that disagrees with the header, a knot that falls out of order, a
 * weight of zero over the whole curve). The reason is text for the import summary.
 */
export function readBsplineCurve(
  b: Uint8Array,
  header: Element,
  kids: BsplineKids,
  dimension: 2 | 3,
): BsplineCurve | string {
  // header: flags at byte 40 (bits 0 to 3 are the order less two, bit 6 rational, bit 7 closed),
  // the pole count at 42 and the knot count at 44
  const flags = u16(b, header.at + 40);
  const order = (flags & 0xf) + 2;
  const rational = (flags & 0x40) !== 0;
  const closed = (flags & 0x80) !== 0;
  const poleCount = u16(b, header.at + 42);
  const knotCount = u16(b, header.at + 44);
  if (poleCount < order) return "fewer poles than the order";
  if (u16(b, kids.pole.at + 36) !== poleCount) return "pole count disagrees with the header";
  const size = dimension * 4;
  if (kids.pole.end - kids.pole.at < 38 + poleCount * size) return "pole element short";
  const poles: number[][] = [];
  for (let i = 0; i < poleCount; i++) {
    const o = kids.pole.at + 38 + i * size;
    poles.push(dimension === 3 ? [vax32(b, o), vax32(b, o + 4), vax32(b, o + 8)] : [vax32(b, o), vax32(b, o + 4)]);
  }
  let weights: number[] | null = null;
  if (rational) {
    if (!kids.weight) return "rational without weights";
    if (kids.weight.end - kids.weight.at < 36 + poleCount * 4) return "weight element short";
    weights = [];
    for (let i = 0; i < poleCount; i++) {
      const w = vax32(b, kids.weight.at + 36 + i * 4) / KNOT_SCALE;
      if (!(w > 0) || !Number.isFinite(w)) return "weight not positive";
      weights.push(w);
    }
  }
  const p = order - 1;
  if (knotCount === 0) {
    // uniform: no stored knots. An open uniform curve is clamped (the order repeated at each end, the
    // interior knots evenly spaced), so it starts and ends on its end poles, as a curve with stored knots
    // does: 442 of the 460 four-pole curves of a public-corpus file end exactly on the next one's first
    // pole, a chain that an unclamped reading would break. A closed one repeats its poles, so it is
    // periodic over one loop of n.
    if (closed) {
      const n = poleCount;
      const ext = (src: readonly number[][]) => Array.from({ length: n + p }, (_, i) => src[i % n]);
      return {
        poles: ext(poles),
        weights: weights ? Array.from({ length: n + p }, (_, i) => weights![i % n]) : null,
        knots: Array.from({ length: n + p + order }, (_, i) => i),
        degree: p,
        closed: true,
      };
    }
    const spans = poleCount - p;
    return {
      poles,
      weights,
      knots: [...Array(order).fill(0), ...Array.from({ length: poleCount - order }, (_, i) => (i + 1) / spans), ...Array(order).fill(1)],
      degree: p,
      closed: false,
    };
  }
  if (closed) return "closed non-uniform curve (not read)";
  // non-uniform, open: the stored knots are the interior ones (ISFF: poles minus order of them), with
  // the order repeated at each end, so the curve starts and ends on its first and last poles
  if (knotCount !== poleCount - order) return "knot count disagrees with the header";
  if (kids.knot === null || kids.knot.end - kids.knot.at < 36 + knotCount * 4) return "knot element short";
  const interior: number[] = [];
  for (let i = 0; i < knotCount; i++) {
    const k = vax32(b, kids.knot.at + 36 + i * 4) / KNOT_SCALE;
    if (!Number.isFinite(k) || k < 0 || k > 1) return "knot outside 0 to 1";
    if (interior.length && k < interior[interior.length - 1]) return "knots out of order";
    interior.push(k);
  }
  return {
    poles,
    weights,
    knots: [...Array(order).fill(0), ...interior, ...Array(order).fill(1)],
    degree: p,
    closed: false,
  };
}

/** The index of the knot span that holds t, as the NURBS book's FindSpan (t at the end takes the last span). */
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

/** The non-zero basis functions at t for the span (the NURBS book's BasisFuns). */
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

/**
 * The curve as a polyline of UOR points: each knot span is cut into a few steps, and the rational
 * curve is the weighted sum over the poles. The last point is the curve's end (for a closed curve,
 * the start is not repeated). Points are of the poles' dimension.
 */
export function sampleBspline(c: BsplineCurve): number[][] {
  const n = c.poles.length;
  const p = c.degree;
  const k = c.knots;
  const dim = c.poles[0].length;
  const lo = k[p];
  const hi = k[n];
  const perSpan = 12;
  const out: number[][] = [];
  let spans = 0;
  for (let s = p; s < n; s++) if (k[s] < k[s + 1]) spans++;
  const cap = Math.min(4000, Math.max(16, spans * perSpan));
  // the domain is [knots[p], knots[n]]; a closed curve's domain is one loop, so its end is its start
  const end = hi;
  for (let s = 0; s <= cap; s++) {
    const t = s === cap ? end : lo + ((end - lo) * s) / cap;
    const span = findSpan(k, p, n, t);
    const bf = basisFuns(k, span, t, p);
    const acc = new Array<number>(dim).fill(0);
    let wsum = 0;
    for (let j = 0; j <= p; j++) {
      const i = span - p + j;
      const w = c.weights ? c.weights[i] : 1;
      const f = bf[j] * w;
      wsum += f;
      for (let d = 0; d < dim; d++) acc[d] += f * c.poles[i][d];
    }
    out.push(acc.map((v) => v / wsum));
  }
  if (c.closed && out.length > 1) out.pop();
  return out;
}
