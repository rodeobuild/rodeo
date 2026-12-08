// Geometry for shadings painted as bands of solid colour (pdf.ts draws them). Nothing here reads a
// PDF: a polygon cut to a convex region, how many bands a colour run needs, and the shapes the bands
// are made of (a strip between two lines across an axial shading, a disc for a radial one, a cell of
// a function-based one). Every shape is in the shading's own space; pdf.ts maps it onto the page.
import type { BBox, Pt } from "@rodeo.build/vwx/types";

/** Most bands one shading is cut into: a colour run of total variation 2 is still 256 bands, one a level apart. */
export const MAX_BANDS = 256;

/** Corner points of a strip reaches this many axis lengths past its ends and sides, so it covers any region. */
export const STRIP_REACH = 1e4;

/** Sides of the polygon a radial shading's disc is drawn as. */
export const DISC_SIDES = 96;

/**
 * How many bands a colour run needs so that neighbouring bands differ by about 2 of 255 in each channel:
 * `variation` is the run's total variation in one channel (its colour changes, summed, on 0 to 1 scale).
 */
export function bandCount(variation: number): number {
  if (!(variation > 0)) return 1;
  return Math.max(1, Math.min(MAX_BANDS, Math.ceil((variation * 255) / 2)));
}

/**
 * The largest total variation of any channel over a run of colours sampled in order (0 to 1 each), so
 * that a run of sampled colours gives the band count with `bandCount`.
 */
export function totalVariation(samples: readonly (readonly number[])[]): number {
  const channels = samples[0]?.length ?? 0;
  let most = 0;
  for (let c = 0; c < channels; c++) {
    let sum = 0;
    for (let i = 1; i < samples.length; i++) sum += Math.abs(samples[i][c] - samples[i - 1][c]);
    most = Math.max(most, sum);
  }
  return most;
}

/** Twice the signed area of a polygon: positive when its corners run anticlockwise. */
function doubleArea(pts: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a;
}

/** The point where the segment p to q crosses a cutting line, given the signed side of each end (opposite signs). */
function crossing(p: Pt, q: Pt, sp: number, sq: number): Pt {
  const t = sp / (sp - sq);
  return { x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y) };
}

/**
 * A polygon of any shape cut to a convex polygon (Sutherland and Hodgman, one edge of the convex one at a
 * time). The convex polygon may run either way round. Empty when nothing is left, or fewer than 3 corners.
 * A concave subject can leave a sliver along the cut, which fills to nothing.
 */
export function clipToConvex(subject: readonly Pt[], convex: readonly Pt[]): Pt[] {
  if (subject.length < 3 || convex.length < 3) return [];
  const edges = doubleArea(convex) >= 0 ? convex : [...convex].reverse();
  let out: Pt[] = [...subject];
  for (let i = 0; i < edges.length && out.length > 0; i++) {
    const a = edges[i];
    const b = edges[(i + 1) % edges.length];
    // the side of the edge a to b a point is on: 0 or more is inside
    const side = (p: Pt): number => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    const next: Pt[] = [];
    for (let j = 0; j < out.length; j++) {
      const cur = out[j];
      const prev = out[(j + out.length - 1) % out.length];
      const sc = side(cur);
      const sp = side(prev);
      if (sc >= 0) {
        if (sp < 0) next.push(crossing(prev, cur, sp, sc));
        next.push(cur);
      } else if (sp >= 0) {
        next.push(crossing(prev, cur, sp, sc));
      }
    }
    out = next;
  }
  return out.length >= 3 ? out : [];
}

/** The box round a set of points, or null for none. */
export function boxOfPoints(pts: readonly Pt[]): BBox | null {
  if (pts.length === 0) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  return { x0, y0, x1, y1 };
}

/** Whether two boxes share any area. */
export function boxesMeet(a: BBox, b: BBox): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

/**
 * The strip of an axial shading between the axis positions `sa` and `sb` (0 at the first point of the
 * axis, 1 at the second, and beyond them for the extended ends): a quadrilateral across the axis, reaching
 * STRIP_REACH axis lengths either side, so a strip at an extended end covers everything past it.
 */
export function axialStrip(x0: number, y0: number, x1: number, y1: number, sa: number, sb: number): Pt[] {
  const dx = x1 - x0;
  const dy = y1 - y0;
  // the normal of the axis, STRIP_REACH axis lengths long
  const nx = -dy * STRIP_REACH;
  const ny = dx * STRIP_REACH;
  const at = (s: number, side: number): Pt => ({ x: x0 + s * dx + side * nx, y: y0 + s * dy + side * ny });
  return [at(sa, -1), at(sb, -1), at(sb, 1), at(sa, 1)];
}

/** A circle of radius `r` about (cx, cy) as a polygon of DISC_SIDES corners, anticlockwise. */
export function discPolygon(cx: number, cy: number, r: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < DISC_SIDES; i++) {
    const a = (2 * Math.PI * i) / DISC_SIDES;
    out.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  return out;
}

/** A corner-by-corner map of a polygon (an affine map of a convex shape is still convex). */
export function mapPoints(pts: readonly Pt[], f: (x: number, y: number) => Pt): Pt[] {
  return pts.map((p) => f(p.x, p.y));
}

// ---- gradient stops ---------------------------------------------------------------------------

/** Most colour stops a gradient fill takes (Rodeo's gradient record holds 2 to 255). */
export const MAX_STOPS = 255;

/** The error, in 8-bit levels per channel, that a straight blend between two stops may have from the run it stands for. */
export const STOP_TOLERANCE = 1;

/** Evenly spaced samples of a colour run the stops are fitted to (the run's ends included). */
export const FIT_SAMPLES = 1024;

/** A colour stop: where it lies along the gradient (0 to 1) and its colour (0 to 1 each channel). */
export interface FittedStop {
  at: number;
  rgb: number[];
}

/**
 * Colour stops for a colour run, from `samples`: the run's colour at evenly spaced places from its first end to
 * its last (0 to 1 each channel, FIT_SAMPLES + 1 of them, or any count of two or more). A straight blend between
 * two stops is Rodeo's gradient between them. Stops are added where that blend strays furthest from the run, until
 * every stretch between stops is within STOP_TOLERANCE levels in each channel. The stops' colours are taken in 8 bits,
 * as Rodeo keeps them. Null when that takes more than MAX_STOPS stops.
 */
export function fitStops(samples: readonly (readonly number[])[]): FittedStop[] | null {
  const n = samples.length - 1;
  if (n < 1) return null;
  const channels = samples[0].length;
  // the stop colours in levels, 0 to 255, as the gradient will hold them
  const levels = samples.map((s) => s.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255)));
  /** the largest error in levels, and where it is, of the blend between samples i and j */
  const worstBetween = (i: number, j: number): { at: number; err: number } => {
    let at = -1;
    let err = 0;
    for (let k = i + 1; k < j; k++) {
      const t = (k - i) / (j - i);
      for (let c = 0; c < channels; c++) {
        const blend = levels[i][c] + t * (levels[j][c] - levels[i][c]);
        const e = Math.abs(blend - samples[k][c] * 255);
        if (e > err) {
          err = e;
          at = k;
        }
      }
    }
    return { at, err };
  };
  let stops = [0, n];
  for (let pass = 0; pass < 64; pass++) {
    const next: number[] = [stops[0]];
    let added = false;
    for (let p = 0; p + 1 < stops.length; p++) {
      const w = worstBetween(stops[p], stops[p + 1]);
      if (w.at >= 0 && w.err >= STOP_TOLERANCE) {
        next.push(w.at);
        added = true;
      }
      next.push(stops[p + 1]);
    }
    if (!added) break;
    if (next.length > MAX_STOPS) return null;
    stops = next;
  }
  return stops.map((k) => ({ at: k / n, rgb: [...samples[k]] }));
}
