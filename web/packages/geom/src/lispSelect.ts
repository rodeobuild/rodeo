// The CAD plug-in LISP selection tests: which objects' bounds boxes a selection window, crossing window, polygon or fence
// picks (ssget's W, C, WP, CP and F modes in features/cadplugins/lisp/builtins/selection.ts). Each mode is one batch call
// over every object's box: boxes is a flat list of x0 y0 x1 y1 per object, with NaN where an object has no box (never a
// hit). The answer is one flag per box, 1 or 0. Each export runs in the geom module (rust/src/lisp_select.rs, module 61,
// ops 6101 to 6105) and falls back to its ...Ts body until the module is handed over; the values are the same.
// The editor keeps the filters and the object list; the box flags are these.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** the tolerance on box and polygon edges (selection.ts EPS) */
const EPS = 1e-9;

type Pt = readonly [number, number];
/** a box as x0, y0, x1, y1 */
export type Box = readonly [number, number, number, number];

const finiteBox = (b: Box): boolean => Number.isFinite(b[0]) && Number.isFinite(b[1]) && Number.isFinite(b[2]) && Number.isFinite(b[3]);

// The box list crosses in one array kept from call to call (made again only when the box count changes): a selection
// batch makes no 640 KB array per pick (2026-12-21).
let BOXES_FLAT = new Float64Array(0);
function flat(boxes: readonly (Box | null)[]): Float64Array {
  const n = boxes.length;
  if (BOXES_FLAT.length !== n * 4) BOXES_FLAT = new Float64Array(n * 4);
  const f = BOXES_FLAT;
  // four numbers a box, with no inner loop (the loop over k cost about as much again as the copy, 2026-12-21)
  for (let i = 0, at = 0; i < n; i++, at += 4) {
    const b = boxes[i];
    if (b) {
      f[at] = b[0]!;
      f[at + 1] = b[1]!;
      f[at + 2] = b[2]!;
      f[at + 3] = b[3]!;
    } else {
      f[at] = Number.NaN;
      f[at + 1] = Number.NaN;
      f[at + 2] = Number.NaN;
      f[at + 3] = Number.NaN;
    }
  }
  return f;
}

function flatPts(poly: readonly Pt[]): Float64Array {
  const f = new Float64Array(poly.length * 2);
  poly.forEach((p, i) => {
    f[2 * i] = p[0];
    f[2 * i + 1] = p[1];
  });
  return f;
}

// the flags as booleans, by a loop (Array.from with a function per element cost about 0.4 ms for 20,000 boxes, 2026-12-21)
function fromFlags(out: Uint8Array | ArrayLike<number>): boolean[] {
  const r: boolean[] = new Array<boolean>(out.length);
  for (let i = 0; i < out.length; i++) r[i] = out[i] !== 0;
  return r;
}

// ---- the window modes -----------------------------------------------------------------------------

function inside(b: Box, w: Box): boolean {
  return b[0] >= w[0] - EPS && b[1] >= w[1] - EPS && b[2] <= w[2] + EPS && b[3] <= w[3] + EPS;
}

function touches(b: Box, w: Box): boolean {
  return b[0] <= w[2] + EPS && b[2] >= w[0] - EPS && b[1] <= w[3] + EPS && b[3] >= w[1] - EPS;
}

/** Which boxes lie wholly in the window (W). `win` is x0 y0 x1 y1 (min and max already). */
export function boxesInWindow(boxes: readonly (Box | null)[], win: Box): boolean[] {
  const out = wasm.call(6101, [flat(boxes), Float64Array.of(win[0], win[1], win[2], win[3])]);
  return out === NO_WASM ? boxesInWindowTs(boxes, win) : fromFlags(out as Uint8Array);
}

/** Which boxes share a part with the window (C). */
export function boxesTouchWindow(boxes: readonly (Box | null)[], win: Box): boolean[] {
  const out = wasm.call(6102, [flat(boxes), Float64Array.of(win[0], win[1], win[2], win[3])]);
  return out === NO_WASM ? boxesTouchWindowTs(boxes, win) : fromFlags(out as Uint8Array);
}

export function boxesInWindowTs(boxes: readonly (Box | null)[], win: Box): boolean[] {
  return boxes.map((b) => b !== null && finiteBox(b) && inside(b, win));
}

export function boxesTouchWindowTs(boxes: readonly (Box | null)[], win: Box): boolean[] {
  return boxes.map((b) => b !== null && finiteBox(b) && touches(b, win));
}

// ---- the polygon and fence modes --------------------------------------------------------------------

/** even-odd rule: whether (x, y) is inside a polygon */
export function inPolygon(x: number, y: number, poly: readonly Pt[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i] as Pt;
    const b = poly[j] as Pt;
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}

function orient(a: Pt, b: Pt, c: Pt): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function onSegment(a: Pt, b: Pt, c: Pt): boolean {
  return Math.min(a[0], b[0]) - EPS <= c[0] && c[0] <= Math.max(a[0], b[0]) + EPS && Math.min(a[1], b[1]) - EPS <= c[1] && c[1] <= Math.max(a[1], b[1]) + EPS;
}

/** whether segment ab and segment cd meet (touching counts) */
export function segmentsMeet(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const d1 = orient(c, d, a);
  const d2 = orient(c, d, b);
  const d3 = orient(a, b, c);
  const d4 = orient(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  if (Math.abs(d1) <= EPS && onSegment(c, d, a)) return true;
  if (Math.abs(d2) <= EPS && onSegment(c, d, b)) return true;
  if (Math.abs(d3) <= EPS && onSegment(a, b, c)) return true;
  if (Math.abs(d4) <= EPS && onSegment(a, b, d)) return true;
  return false;
}

function corners(b: Box): Pt[] {
  return [
    [b[0], b[1]],
    [b[2], b[1]],
    [b[2], b[3]],
    [b[0], b[3]],
  ];
}

function boxEdges(b: Box): [Pt, Pt][] {
  const c = corners(b);
  return c.map((p, i) => [p, c[(i + 1) % 4] as Pt] as [Pt, Pt]);
}

/** whether a segment meets a box: an end inside it, or it crosses an edge */
export function segmentHitsBox(a: Pt, b: Pt, box: Box): boolean {
  if (inside([Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])], box)) return true;
  if (a[0] >= box[0] && a[0] <= box[2] && a[1] >= box[1] && a[1] <= box[3]) return true;
  if (b[0] >= box[0] && b[0] <= box[2] && b[1] >= box[1] && b[1] <= box[3]) return true;
  return boxEdges(box).some(([p, q]) => segmentsMeet(a, b, p, q));
}

/** whether a box meets a polygon (its edges, its corners or the polygon's) */
export function boxMeetsPolygon(box: Box, poly: readonly Pt[]): boolean {
  if (corners(box).some((p) => inPolygon(p[0], p[1], poly))) return true;
  if (poly.some((p) => p[0] >= box[0] && p[0] <= box[2] && p[1] >= box[1] && p[1] <= box[3])) return true;
  const edges = poly.map((p, i) => [p, poly[(i + 1) % poly.length] as Pt] as [Pt, Pt]);
  return edges.some(([a, b]) => boxEdges(box).some(([c, d]) => segmentsMeet(a, b, c, d)));
}

/** Which boxes lie wholly inside the polygon (WP): every corner inside. */
export function boxesInPolygon(boxes: readonly (Box | null)[], poly: readonly Pt[]): boolean[] {
  const out = wasm.call(6103, [flat(boxes), flatPts(poly)]);
  return out === NO_WASM ? boxesInPolygonTs(boxes, poly) : fromFlags(out as Uint8Array);
}

/** Which boxes meet the polygon (CP). */
export function boxesCrossPolygon(boxes: readonly (Box | null)[], poly: readonly Pt[]): boolean[] {
  const out = wasm.call(6104, [flat(boxes), flatPts(poly)]);
  return out === NO_WASM ? boxesCrossPolygonTs(boxes, poly) : fromFlags(out as Uint8Array);
}

/** Which boxes a fence (a polyline of points) crosses (F). */
export function boxesFenced(boxes: readonly (Box | null)[], fence: readonly Pt[]): boolean[] {
  const out = wasm.call(6105, [flat(boxes), flatPts(fence)]);
  return out === NO_WASM ? boxesFencedTs(boxes, fence) : fromFlags(out as Uint8Array);
}

export function boxesInPolygonTs(boxes: readonly (Box | null)[], poly: readonly Pt[]): boolean[] {
  return boxes.map((b) => b !== null && finiteBox(b) && corners(b).every((p) => inPolygon(p[0], p[1], poly)));
}

export function boxesCrossPolygonTs(boxes: readonly (Box | null)[], poly: readonly Pt[]): boolean[] {
  return boxes.map((b) => b !== null && finiteBox(b) && boxMeetsPolygon(b, poly));
}

export function boxesFencedTs(boxes: readonly (Box | null)[], fence: readonly Pt[]): boolean[] {
  return boxes.map((b) => {
    if (b === null || !finiteBox(b)) return false;
    for (let k = 0; k + 1 < fence.length; k++) if (segmentHitsBox(fence[k] as Pt, fence[k + 1] as Pt, b)) return true;
    return false;
  });
}
