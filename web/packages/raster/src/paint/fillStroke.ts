// The fill passes (the editor's paint/basicFill.ts): Paint Bucket (a click fills the region like the clicked pixel) and
// Gradient Tool (a drag over the whole picture, in five shapes, with colours from the foreground, background, transparency,
// black and white, or a spectrum). The module side is rust/src/paint_fill.rs (module 41, ops 4101 and 4102); the ...Ts bodies
// are the fallback and the check's reference. Dissolve is random, so it always runs in TypeScript.

import { BLEND_MODES, blendPixel, type BlendMode } from "../blend.ts";
import { floodMask } from "../flood.ts";
import type { Rgb } from "../types.ts";
import { blendIndexOf, dabsFinite, markDirtyRect, putBatch, runBatch, type PaintStroke } from "./paintBatch.ts";

/** Paint Bucket's settings. */
export interface BucketOpts {
  readonly tolerance: number;
  readonly antiAlias: boolean;
  readonly contiguous: boolean;
  readonly opacity: number;
  readonly mode: BlendMode;
  readonly fg: Rgb;
}

/** The gradient's shapes, in the order rust/src/paint_fill.rs reads them. */
export type GradientShape = "linear" | "radial" | "angle" | "reflected" | "diamond";
/** The gradient's colours, in the order rust/src/paint_fill.rs reads them. */
export type GradientColours = "fgbg" | "fgclear" | "bw" | "spectrum";

/** Gradient Tool's settings. */
export interface GradientOpts {
  readonly shape: GradientShape;
  readonly colours: GradientColours;
  readonly reverse: boolean;
  readonly dither: boolean;
  readonly opacity: number;
  readonly mode: BlendMode;
  readonly fg: Rgb;
  readonly bg: Rgb;
}

const SHAPES: readonly GradientShape[] = ["linear", "radial", "angle", "reflected", "diamond"];
const COLOURS: readonly GradientColours[] = ["fgbg", "fgclear", "bw", "spectrum"];

/** The window of a whole picture. */
function wholePicture(s: PaintStroke): { x: number; y: number; w: number; h: number } {
  return { x: 0, y: 0, w: s.raster.width, h: s.raster.height };
}

/** Lays colour over pixel `i` from the before picture (laySet in basicCommon.ts). */
function laySetTs(s: PaintStroke, i: number, c: Rgb, a: number, mode: BlendMode): void {
  const d = s.raster.data;
  const b = s.before.data;
  d[i] = b[i];
  d[i + 1] = b[i + 1];
  d[i + 2] = b[i + 2];
  d[i + 3] = b[i + 3];
  blendPixel(d, i, c.r, c.g, c.b, a, mode);
}

/** Paint Bucket: one click fills the region like the clicked pixel with the foreground colour. */
export function bucketClick(s: PaintStroke, x: number, y: number, o: BucketOpts): void {
  if (o.mode !== "dissolve" && dabsFinite([x, y])) {
    const win = wholePicture(s);
    const out = runBatch(4101, s, win, Float64Array.from([x, y]), null, new Float64Array(0), [
      o.tolerance,
      o.antiAlias ? 1 : 0,
      o.contiguous ? 1 : 0,
      o.opacity,
      blendIndexOf(BLEND_MODES, o.mode),
      o.fg.r,
      o.fg.g,
      o.fg.b,
    ]);
    if (out) {
      putBatch(s, win, out, null);
      return;
    }
  }
  bucketClickTs(s, x, y, o);
}

/** bucketClick's TypeScript body. */
export function bucketClickTs(s: PaintStroke, x: number, y: number, o: BucketOpts): void {
  const r = s.before;
  const m = floodMask(r, x, y, o.tolerance, o.contiguous, o.antiAlias);
  const a = o.opacity / 100;
  let x0 = r.width;
  let y0 = r.height;
  let x1 = -1;
  let y1 = -1;
  for (let p = 0; p < m.data.length; p++) {
    if (!m.data[p]) continue;
    let e = (m.data[p] / 255) * a;
    if (s.mask) e *= s.mask.data[p] / 255;
    if (e <= 0) continue;
    laySetTs(s, p * 4, o.fg, e, o.mode);
    const px = p % r.width;
    const py = (p - px) / r.width;
    x0 = Math.min(x0, px);
    y0 = Math.min(y0, py);
    x1 = Math.max(x1, px);
    y1 = Math.max(y1, py);
  }
  if (x1 >= 0) markDirtyRect(s, { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
}

/** A fixed-looking hash of a pixel, 0 to 1, for Dither (the same picture dithers the same way each time). */
function hash01(x: number, y: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/** The spectrum colour at t (0 to 1): a full-saturation hue wheel. */
function spectrum(t: number): Rgb {
  const hp = (t * 360) / 60;
  const x = 1 - Math.abs((hp % 2) - 1);
  const sector = Math.floor(hp) % 6;
  const [r, g, b] = [
    [1, x, 0],
    [x, 1, 0],
    [0, 1, x],
    [0, x, 1],
    [x, 0, 1],
    [1, 0, x],
  ][sector];
  return { r: r * 255, g: g * 255, b: b * 255 };
}

/** The gradient's shape at pixel centre (px, py) from the start (0, 0), for the drag vector (dx, dy) of length `len`: t from 0 to 1. */
function shapeT(shape: GradientShape, px: number, py: number, dx: number, dy: number, len: number): number {
  const along = (px * dx + py * dy) / (len * len);
  switch (shape) {
    case "radial":
      return Math.hypot(px, py) / len;
    case "angle": {
      const delta = Math.atan2(py, px) - Math.atan2(dy, dx);
      return Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta))) / Math.PI;
    }
    case "reflected":
      return 1 - Math.abs(2 * Math.min(1, Math.max(0, along)) - 1);
    case "diamond": {
      const proj = (px * dx + py * dy) / len;
      const perp = (-px * dy + py * dx) / len;
      return (Math.abs(proj) + Math.abs(perp)) / len;
    }
    default:
      return along;
  }
}

/** The colour and its opacity (0 to 1) at t of the gradient `colours` names. */
function stop(colours: GradientColours, t: number, fg: Rgb, bg: Rgb): { c: Rgb; a: number } {
  const lerp = (p: Rgb, q: Rgb): Rgb => ({ r: p.r + (q.r - p.r) * t, g: p.g + (q.g - p.g) * t, b: p.b + (q.b - p.b) * t });
  switch (colours) {
    case "fgclear":
      return { c: fg, a: 1 - t };
    case "bw":
      return { c: lerp({ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 }), a: 1 };
    case "spectrum":
      return { c: spectrum(t), a: 1 };
    default:
      return { c: lerp(fg, bg), a: 1 };
  }
}

/** Gradient Tool: a drag from (x0, y0) to (x1, y1) lays the gradient over the whole picture. */
export function gradientDrag(s: PaintStroke, x0: number, y0: number, x1: number, y1: number, o: GradientOpts): void {
  if (o.mode !== "dissolve" && dabsFinite([x0, y0, x1, y1])) {
    const win = wholePicture(s);
    const out = runBatch(4102, s, win, Float64Array.from([x0, y0, x1, y1]), null, new Float64Array(0), [
      SHAPES.indexOf(o.shape),
      COLOURS.indexOf(o.colours),
      o.reverse ? 1 : 0,
      o.dither ? 1 : 0,
      o.opacity,
      blendIndexOf(BLEND_MODES, o.mode),
      o.fg.r,
      o.fg.g,
      o.fg.b,
      o.bg.r,
      o.bg.g,
      o.bg.b,
    ]);
    if (out) {
      putBatch(s, win, out, null);
      return;
    }
  }
  gradientDragTs(s, x0, y0, x1, y1, o);
}

/** gradientDrag's TypeScript body. */
export function gradientDragTs(s: PaintStroke, x0: number, y0: number, x1: number, y1: number, o: GradientOpts): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (len <= 0) return;
  const a = o.opacity / 100;
  const { width: W, height: H } = s.raster;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = y * W + x;
      const mw = s.mask ? s.mask.data[p] / 255 : 1;
      if (mw <= 0) continue;
      // pixel centres, measured from the drag's start
      let t = Math.min(1, Math.max(0, shapeT(o.shape, x + 0.5 - x0, y + 0.5 - y0, dx, dy, len)));
      if (o.reverse) t = 1 - t;
      const st = stop(o.colours, t, o.fg, o.bg);
      const n = o.dither ? hash01(x, y) - 0.5 : 0;
      const c = { r: st.c.r + n, g: st.c.g + n, b: st.c.b + n };
      laySetTs(s, p * 4, c, st.a * a * mw, o.mode);
    }
  }
  markDirtyRect(s, { x: 0, y: 0, w: W, h: H });
}
