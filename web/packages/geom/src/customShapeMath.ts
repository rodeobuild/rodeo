// The maths of the Custom Shape Tool, with no DOM: reading a shape's path commands into points,
// fitting a shape into a dragged box (Shift keeps its proportions, Option draws from the centre),
// and laying an anti-aliased fill of a shape over a picture's pixels. Checked by
// customShapeMath.check.ts.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** The pixels paintOver takes, as raster's own types give them (structurally the same, so geom needs no raster dependency). */
export interface Raster {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}
export interface Mask {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}
export interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/** An axis-aligned box: its left, top, right and bottom edges. */
export interface Box {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** One outline read from a path: its points in order, and whether a Z closed it. */
export interface Subpath {
  readonly points: Pt[];
  readonly closed: boolean;
}

/** Points per curve when a curve is turned into straight pieces: smooth at the sizes a drawing shows. */
const CURVE_STEPS = 24;

/** The tokens of a path: a command letter, or a number. */
const TOKEN = /[A-Za-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;

/**
 * Reads path commands (M, L, C, Q, Z, absolute) into outlines. Curves become straight pieces
 * (CURVE_STEPS each) so an outline draws as one polygon. Throws on a command it does not know, a
 * missing number, or a number with no command before it.
 * Runs in geom.wasm (op 1707) once the module is handed over; a path the TypeScript throws on is handed over too, so it throws here.
 */
export function parsePath(d: string): Subpath[] {
  const out = wasm.call(1707, [d]);
  if (out === NO_WASM) return parsePathTs(d);
  const r = out as number[];
  const subs: Subpath[] = [];
  let i = 1;
  for (let s = 0; s < r[0]; s++) {
    const closed = r[i] === 1;
    const n = r[i + 1];
    i += 2;
    const points: Pt[] = [];
    for (let k = 0; k < n; k++, i += 2) points.push({ x: r[i], y: r[i + 1] });
    subs.push({ points, closed });
  }
  return subs;
}
export function parsePathTs(d: string): Subpath[] {
  const tokens = d.match(TOKEN) ?? [];
  const subs: { points: Pt[]; closed: boolean }[] = [];
  let i = 0;
  let cmd = "";
  let pen: Pt | null = null;
  let start: Pt | null = null;

  const number = (): number => {
    const t = tokens[i++];
    if (t === undefined || !/^[-+.\d]/.test(t)) throw new Error(`path: a number expected at "${t ?? "end"}"`);
    return Number(t);
  };
  const point = (): Pt => ({ x: number(), y: number() });

  while (i < tokens.length) {
    const t = tokens[i];
    if (/^[A-Za-z]$/.test(t)) {
      i++;
      if (!"MLCQZ".includes(t)) throw new Error(`path: command "${t}" is not one of M L C Q Z`);
      cmd = t;
      if (cmd === "Z") {
        const sub = subs[subs.length - 1];
        if (!sub) throw new Error("path: Z before any M");
        // a curve that ends on its start point would make the first point twice: the close drops the repeat
        const first = sub.points[0];
        const lastPt = sub.points[sub.points.length - 1];
        if (sub.points.length > 1 && first && lastPt && Math.hypot(first.x - lastPt.x, first.y - lastPt.y) < 1e-9) sub.points.pop();
        sub.closed = true;
        pen = start;
        cmd = "";
        continue;
      }
      if (cmd === "M") {
        const p = point();
        subs.push({ points: [p], closed: false });
        pen = p;
        start = p;
        cmd = "L"; // numbers after an M are lines, as in SVG
        continue;
      }
    }
    if (!cmd) throw new Error(`path: a number at "${t}" has no command before it`);
    const sub = subs[subs.length - 1];
    if (!sub || !pen) throw new Error("path: a line or curve before any M");
    if (cmd === "L") {
      pen = point();
      sub.points.push(pen);
    } else if (cmd === "C") {
      const c1 = point();
      const c2 = point();
      const end = point();
      for (let k = 1; k <= CURVE_STEPS; k++) sub.points.push(cubicAt(pen, c1, c2, end, k / CURVE_STEPS));
      pen = end;
    } else if (cmd === "Q") {
      const c = point();
      const end = point();
      for (let k = 1; k <= CURVE_STEPS; k++) sub.points.push(quadAt(pen, c, end, k / CURVE_STEPS));
      pen = end;
    }
  }
  return subs;
}

/** The point a cubic curve from `a` reaches at fraction `u`. */
export function cubicAt(a: Pt, c1: Pt, c2: Pt, b: Pt, u: number): Pt {
  const v = 1 - u;
  const k0 = v * v * v;
  const k1 = 3 * v * v * u;
  const k2 = 3 * v * u * u;
  const k3 = u * u * u;
  return { x: k0 * a.x + k1 * c1.x + k2 * c2.x + k3 * b.x, y: k0 * a.y + k1 * c1.y + k2 * c2.y + k3 * b.y };
}

/** The point a quadratic curve from `a` reaches at fraction `u`. */
export function quadAt(a: Pt, c: Pt, b: Pt, u: number): Pt {
  const v = 1 - u;
  return { x: v * v * a.x + 2 * v * u * c.x + u * u * b.x, y: v * v * a.y + 2 * v * u * c.y + u * u * b.y };
}

/** The box round a set of points. Empty points give an empty box at the origin. */
// The fast lane's input and answer (2026-12-21): the x and y pairs written into one kept array (made again only when the
// point count changes), and the four numbers into a kept one, so a call makes no array.
let BOUNDS_IN = new Float64Array(0);
const BOUNDS_OUT = new Float64Array(4);
// An outline asked twice is held in the module (ops 1708 to 1710, custom_shape_math.rs), so each later box asks by key and
// sends nothing else. The outlines the editor asks about are cached per shape (one array each, replaced never), so the array
// is the key; a key is never reused, and a module that does not hold it answers -1 (held again, asked once more).
const BOUNDS_HOLD_OP = 1708;
const BOUNDS_HELD_OP = 1709;
const BOUNDS_DROP_OP = 1710;
let nextOutlineKey = 1;
const outlineKeyOf = new WeakMap<readonly Pt[], number>();
const outlineAskedOnce = new WeakSet<readonly Pt[]>();
const outlineRegistry = new FinalizationRegistry<number>((key) => {
  wasm.call(BOUNDS_DROP_OP, Float64Array.of(key));
});
const HELD_KEY_IN = new Float64Array(1);

/** boundsOf on the outline the module holds under `key`, or null where the module cannot answer. */
function heldBoundsOf(points: readonly Pt[], key: number): Box | null {
  HELD_KEY_IN[0] = key;
  let k = wasm.fastInto(BOUNDS_HELD_OP, HELD_KEY_IN, BOUNDS_OUT);
  if (k === 1) {
    // not held (yet): hold the outline from its own numbers, and ask once more
    const packed = new Float64Array(1 + 2 * points.length);
    packed[0] = key;
    for (let i = 0; i < points.length; i++) {
      packed[1 + 2 * i] = points[i]!.x;
      packed[2 + 2 * i] = points[i]!.y;
    }
    if (wasm.call(BOUNDS_HOLD_OP, packed) === NO_WASM) return null;
    k = wasm.fastInto(BOUNDS_HELD_OP, HELD_KEY_IN, BOUNDS_OUT);
  }
  return k === 4 ? { x0: BOUNDS_OUT[0]!, y0: BOUNDS_OUT[1]!, x1: BOUNDS_OUT[2]!, y1: BOUNDS_OUT[3]! } : null;
}

export function boundsOf(points: readonly Pt[]): Box {
  let key = outlineKeyOf.get(points);
  if (key === undefined && outlineAskedOnce.has(points)) {
    // the second ask of this outline: from now on the module keeps it
    key = nextOutlineKey++;
    outlineKeyOf.set(points, key);
    outlineRegistry.register(points, key);
  }
  if (key !== undefined) {
    const held = heldBoundsOf(points, key);
    if (held) return held;
  } else outlineAskedOnce.add(points);
  const n = points.length * 2;
  if (BOUNDS_IN.length !== n) BOUNDS_IN = new Float64Array(n);
  for (let i = 0; i < points.length; i++) {
    BOUNDS_IN[2 * i] = points[i]!.x;
    BOUNDS_IN[2 * i + 1] = points[i]!.y;
  }
  const k = wasm.fastInto(1703, BOUNDS_IN, BOUNDS_OUT);
  if (k < 0) return boundsOfTs(points);
  return { x0: BOUNDS_OUT[0]!, y0: BOUNDS_OUT[1]!, x1: BOUNDS_OUT[2]!, y1: BOUNDS_OUT[3]! };
}
export function boundsOfTs(points: readonly Pt[]): Box {
  if (points.length === 0) return { x0: 0, y0: 0, x1: 0, y1: 0 };
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of points) {
    if (p.x < x0) x0 = p.x;
    if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.y > y1) y1 = p.y;
  }
  return { x0, y0, x1, y1 };
}

/**
 * A box for a drag from `start` to `end`. Without `alt` the drag's corners are the box's corners.
 * With `alt` (Option) the start is the centre and the drag the distance to a corner. With `shift`
 * the box keeps `aspect` (width over height) by growing with the longer side of the drag.
 */
export function dragBox(start: Pt, end: Pt, opts: { readonly shift: boolean; readonly alt: boolean; readonly aspect: number }): Box {
  const out = wasm.call(1704, [Float64Array.of(start.x, start.y, end.x, end.y, opts.shift ? 1 : 0, opts.alt ? 1 : 0, opts.aspect)]);
  if (out === NO_WASM) return dragBoxTs(start, end, opts);
  const r = out as number[];
  return { x0: r[0], y0: r[1], x1: r[2], y1: r[3] };
}
export function dragBoxTs(start: Pt, end: Pt, opts: { readonly shift: boolean; readonly alt: boolean; readonly aspect: number }): Box {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  let w = Math.abs(dx);
  let h = Math.abs(dy);
  if (opts.shift && opts.aspect > 0) {
    if (w / opts.aspect >= h) h = w / opts.aspect;
    else w = h * opts.aspect;
  }
  if (opts.alt) return { x0: start.x - w, y0: start.y - h, x1: start.x + w, y1: start.y + h };
  const sx = dx < 0 ? -1 : 1;
  const sy = dy < 0 ? -1 : 1;
  const ax = start.x + sx * w;
  const ay = start.y + sy * h;
  return { x0: Math.min(start.x, ax), y0: Math.min(start.y, ay), x1: Math.max(start.x, ax), y1: Math.max(start.y, ay) };
}

/** Width over height of a box, or 1 when it has no height. */
export function aspectOf(box: Box): number {
  const h = box.y1 - box.y0;
  return h > 0 ? (box.x1 - box.x0) / h : 1;
}

/**
 * The shape's points fitted into `box`: the shape's own bounds stretched to the box. A box that
 * keeps the shape's proportions (see dragBox with shift) is scaled evenly. A shape with no width
 * or height collapses onto the box's near edge.
 */
export function fitPoints(points: readonly Pt[], box: Box): Pt[] {
  const out = wasm.call(1705, [Float64Array.from(points.flatMap((p) => [p.x, p.y])), Float64Array.of(box.x0, box.y0, box.x1, box.y1)]);
  if (out === NO_WASM) return fitPointsTs(points, box);
  const r = out as number[];
  const fitted: Pt[] = [];
  for (let i = 0; i < r.length; i += 2) fitted.push({ x: r[i], y: r[i + 1] });
  return fitted;
}
export function fitPointsTs(points: readonly Pt[], box: Box): Pt[] {
  const b = boundsOfTs(points);
  const bw = b.x1 - b.x0;
  const bh = b.y1 - b.y0;
  const sx = bw > 0 ? (box.x1 - box.x0) / bw : 0;
  const sy = bh > 0 ? (box.y1 - box.y0) / bh : 0;
  // the shapes are written y down (as SVG), and a drawing's y runs up: the shape's top is the box's top
  return points.map((p) => ({ x: box.x0 + (p.x - b.x0) * sx, y: box.y1 - (p.y - b.y0) * sy }));
}

/** The box of a shape of `width` by `height` placed with its top-left at `at`, or with its centre at `at`. */
export function placedBox(at: Pt, width: number, height: number, fromCentre: boolean): Box {
  const out = wasm.call(1706, [Float64Array.of(at.x, at.y, width, height, fromCentre ? 1 : 0)]);
  if (out === NO_WASM) return placedBoxTs(at, width, height, fromCentre);
  const r = out as number[];
  return { x0: r[0], y0: r[1], x1: r[2], y1: r[3] };
}
export function placedBoxTs(at: Pt, width: number, height: number, fromCentre: boolean): Box {
  const x0 = fromCentre ? at.x - width / 2 : at.x;
  const y0 = fromCentre ? at.y - height / 2 : at.y;
  return { x0, y0, x1: x0 + width, y1: y0 + height };
}

/**
 * Paints `colour` over `r` where `coverage` (0 to 255 per pixel) says the shape lies, and where
 * `mask` (a pixel selection) lets it: ordinary "over" compositing on straight alpha, so a shape
 * painted on a transparent pixel is coloured with its own alpha. Returns a new raster.
 */
export function paintOverTs(r: Raster, coverage: Uint8Array, colour: Rgb, mask: Mask | null): Raster {
  const data = new Uint8ClampedArray(r.data);
  for (let i = 0; i < r.width * r.height; i++) {
    const selected = mask ? mask.data[i] / 255 : 1;
    const t = (coverage[i] / 255) * selected;
    if (t <= 0) continue;
    const o = i * 4;
    const srcA = data[o + 3] / 255;
    const outA = t + srcA * (1 - t);
    if (outA <= 0) continue;
    data[o] = Math.round((colour.r * t + data[o] * srcA * (1 - t)) / outA);
    data[o + 1] = Math.round((colour.g * t + data[o + 1] * srcA * (1 - t)) / outA);
    data[o + 2] = Math.round((colour.b * t + data[o + 2] * srcA * (1 - t)) / outA);
    data[o + 3] = Math.round(outA * 255);
  }
  return { width: r.width, height: r.height, data };
}

/** Whether two segments cross at a point strictly inside both (touching at an end does not count). */
export function segmentsCrossTs(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const side = (p: Pt, q: Pt, s: Pt): number => (q.x - p.x) * (s.y - p.y) - (q.y - p.y) * (s.x - p.x);
  const d1 = side(c, d, a);
  const d2 = side(c, d, b);
  const d3 = side(a, b, c);
  const d4 = side(a, b, d);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Whether any two edges of a closed outline that do not share an end cross. */
export function selfCrossesTs(points: readonly Pt[]): boolean {
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsCrossTs(a, b, points[j], points[(j + 1) % n])) return true;
    }
  }
  return false;
}

// ---- the routed calls (rust/src/custom_shape_math.rs, module 17) --------------------------------------------

/**
 * paintOverTs, routed (op 1700): the picture's pixels with the colour laid over them. The raster's bytes cross as they are, and
 * the answer is read back as a Uint8ClampedArray over the module's bytes.
 */
export function paintOver(r: Raster, coverage: Uint8Array, colour: Rgb, mask: Mask | null): Raster {
  const head = new Float64Array([r.width, r.height, colour.r, colour.g, colour.b, mask ? 1 : 0]);
  const data = new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength);
  const out = wasm.call(1700, [head, data, coverage, mask ? mask.data : new Uint8Array(0)]);
  if (out === NO_WASM) return paintOverTs(r, coverage, colour, mask);
  const bytes = out as Uint8Array;
  return { width: r.width, height: r.height, data: new Uint8ClampedArray(bytes.buffer, bytes.byteOffset, bytes.byteLength) };
}

/** segmentsCrossTs, routed (op 1702). */
export function segmentsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const out = wasm.call(1702, [Float64Array.of(a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y)]);
  return out === NO_WASM ? segmentsCrossTs(a, b, c, d) : (out as boolean);
}

/** selfCrossesTs, routed (op 1701): the outline's points cross as x, y pairs, the whole O(n²) test in the module. */
export function selfCrosses(points: readonly Pt[]): boolean {
  const flat = new Float64Array(points.length * 2);
  points.forEach((p, i) => {
    flat[2 * i] = p.x;
    flat[2 * i + 1] = p.y;
  });
  const out = wasm.call(1701, [flat]);
  return out === NO_WASM ? selfCrossesTs(points) : (out as boolean);
}
