// Free Transform of a picture layer in canvas pixels, as Photoshop's Free Transform does it: flip,
// then scale and rotate about a pivot, then move or place; or fit the content's bounds (after flip
// and rotate) into a rectangle, keeping proportions (contain) or not (stretch). The result is a new
// raster at the canvas's own pixel density, covering the transformed content rounded outward to
// whole canvas pixels, so it lines up with the canvas. Pure maths on pixels: no DOM or session, so
// transform.check.ts runs it in node. The agent action (features/agents/picture/transform.ts) reads
// the layer and canvas, calls this and saves the result.

import { sampleRaster, type ResampleMethod } from "./resample.ts";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { allFinite, u8 } from "./adjust/color.ts";
import { newRaster, type PixelRect, type Raster } from "./types.ts";

/** A point in canvas pixels (x right, y down). */
export interface CanvasPt {
  readonly x: number;
  readonly y: number;
}

/** A rectangle in canvas pixels: x0, y0 its top-left, x1, y1 its bottom-right (exclusive). */
export interface CanvasRect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** What to do to a layer's content. Every part is optional; `fit` replaces scale, move and to. */
export interface TransformSpec {
  readonly flip?: "horizontal" | "vertical";
  /** scale as multipliers (1 keeps the size), x and y */
  readonly scale?: readonly [number, number];
  /** degrees, clockwise as seen on screen */
  readonly rotate?: number;
  /** the centre for flip, scale and rotate; the content's centre by default */
  readonly pivot?: CanvasPt;
  /** a shift applied after everything else */
  readonly move?: CanvasPt;
  /** instead of move: the content's top-left goes here */
  readonly to?: CanvasPt;
  /** instead of scale, move and to: the content's bounds (after flip and rotate) scaled to fit inside, centred */
  readonly fit?: CanvasRect;
  /**
   * with fit: the part of the layer (where it is now, canvas px) to fit into the rectangle instead of
   * the whole content, so a feature lines up (the face of a head-and-hat cut-out onto a mannequin's
   * face); the rest of the content goes with it
   */
  readonly fitFrom?: CanvasRect;
  /** with fit: fill the rectangle exactly instead of keeping proportions */
  readonly stretch?: boolean;
  /** resampling (resample.ts); bicubic by default */
  readonly method?: ResampleMethod;
}

/** The new raster, its top-left in canvas px, and the opaque content's bounds in canvas px (null when clear). */
export interface TransformResult {
  readonly raster: Raster;
  readonly x: number;
  readonly y: number;
  readonly content: CanvasRect | null;
}

/** The largest side of a result, in canvas px. */
export const MAX_SIDE = 10000;
/** The largest result, in canvas px. */
export const MAX_AREA = 50_000_000;

/** An affine map: x' = a·x + c·y + e, y' = b·x + d·y + f, as [a, b, c, d, e, f]. */
type Affine = readonly [number, number, number, number, number, number];

const IDENTITY: Affine = [1, 0, 0, 1, 0, 0];

/** The map that applies `q` first and then `p`. */
function then(p: Affine, q: Affine): Affine {
  return [
    p[0] * q[0] + p[2] * q[1],
    p[1] * q[0] + p[3] * q[1],
    p[0] * q[2] + p[2] * q[3],
    p[1] * q[2] + p[3] * q[3],
    p[0] * q[4] + p[2] * q[5] + p[4],
    p[1] * q[4] + p[3] * q[5] + p[5],
  ];
}

/** Where map `m` puts point `p`. */
function at(m: Affine, p: CanvasPt): CanvasPt {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

/** The map that undoes `m`. */
function invert(m: Affine): Affine {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!Number.isFinite(det) || Math.abs(det) < 1e-300) throw new Error("the transform cannot be undone (it squashes the picture flat)");
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}

/** A shift by (dx, dy). */
function shift(dx: number, dy: number): Affine {
  return [1, 0, 0, 1, dx, dy];
}

/** A scale by (sx, sy) about point `p`. */
function scaleAbout(sx: number, sy: number, p: CanvasPt): Affine {
  return [sx, 0, 0, sy, p.x - sx * p.x, p.y - sy * p.y];
}

/** A mirror about the vertical or horizontal line through `p`. */
function flipAbout(axis: "horizontal" | "vertical", p: CanvasPt): Affine {
  return axis === "horizontal" ? [-1, 0, 0, 1, 2 * p.x, 0] : [1, 0, 0, -1, 0, 2 * p.y];
}

/** A turn about `p` by `deg`, clockwise as seen on screen (y down). Quarter turns are exact. */
function turnAbout(deg: number, p: CanvasPt): Affine {
  const t = (deg * Math.PI) / 180;
  const snap = (v: number): number => (Math.abs(v) < 1e-12 ? 0 : v);
  const c = snap(Math.cos(t));
  const s = snap(Math.sin(t));
  return [c, s, -s, c, p.x - c * p.x + s * p.y, p.y - s * p.x - c * p.y];
}

/** The four corners of a rectangle, clockwise from its top-left. */
function corners(r: CanvasRect): CanvasPt[] {
  return [
    { x: r.x0, y: r.y0 },
    { x: r.x1, y: r.y0 },
    { x: r.x1, y: r.y1 },
    { x: r.x0, y: r.y1 },
  ];
}

/** The smallest rectangle round the points `pts` put through `m`. */
function boundsOf(m: Affine, pts: readonly CanvasPt[]): CanvasRect {
  const q = pts.map((p) => at(m, p));
  return {
    x0: Math.min(...q.map((p) => p.x)),
    y0: Math.min(...q.map((p) => p.y)),
    x1: Math.max(...q.map((p) => p.x)),
    y1: Math.max(...q.map((p) => p.y)),
  };
}

/** The smallest rectangle of pixels with alpha above 0, or null when the raster is clear. */
export function opaqueBounds(r: Raster): PixelRect | null {
  const { width: w, height: h } = r;
  // one call to the module for the whole picture (rust/src/picture_pass.rs, op 1902), for whole sizes
  if (Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 && r.data.length === w * h * 4) {
    const f = wasm.call(1902, [new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.length), w, h]);
    if (f !== NO_WASM) {
      const a = f as Float64Array;
      return a[0] === 0 ? null : { x: a[1], y: a[2], w: a[3], h: a[4] };
    }
  }
  return opaqueBoundsTs(r);
}

/** opaqueBounds' TypeScript body. */
export function opaqueBoundsTs(r: Raster): PixelRect | null {
  let x0 = r.width;
  let y0 = r.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < r.height; y++) {
    for (let x = 0; x < r.width; x++) {
      if (r.data[(y * r.width + x) * 4 + 3] === 0) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** The pixels of `src` inside `b`, as a raster of their own. */
function cropRaster(src: Raster, b: PixelRect): Raster {
  const out = newRaster(b.w, b.h);
  for (let y = 0; y < b.h; y++) {
    const from = ((b.y + y) * src.width + b.x) * 4;
    out.data.set(src.data.subarray(from, from + b.w * 4), y * b.w * 4);
  }
  return out;
}

/**
 * The opaque content of `src` (alpha above 0) in canvas px, exactly (not rounded). `layer` is the
 * canvas rectangle the whole raster covers. Null when the raster is clear.
 */
export function contentRect(src: Raster, layer: CanvasRect): CanvasRect | null {
  const b = opaqueBounds(src);
  if (!b) return null;
  const ux = (layer.x1 - layer.x0) / src.width;
  const uy = (layer.y1 - layer.y0) / src.height;
  return { x0: layer.x0 + b.x * ux, y0: layer.y0 + b.y * uy, x1: layer.x0 + (b.x + b.w) * ux, y1: layer.y0 + (b.y + b.h) * uy };
}

/** A canvas rectangle grown outward to whole canvas pixels (a sliver of float error is ignored). */
export function coverRect(r: CanvasRect): CanvasRect {
  const e = 1e-6;
  return { x0: Math.floor(r.x0 + e), y0: Math.floor(r.y0 + e), x1: Math.ceil(r.x1 - e), y1: Math.ceil(r.y1 - e) };
}

/** Throws when the spec asks for something that can't be done, or asks for two things at once. */
function checkSpec(spec: TransformSpec): void {
  if (spec.scale) {
    for (const s of spec.scale) if (!Number.isFinite(s) || s <= 0) throw new Error("scale is a percent above 0");
  }
  if (spec.rotate !== undefined && !Number.isFinite(spec.rotate)) throw new Error("rotate is a number of degrees");
  if (spec.fit) {
    if (spec.scale || spec.move || spec.to) throw new Error("fit replaces scale, move and move_to: give fit alone");
    if (!(spec.fit.x1 > spec.fit.x0 && spec.fit.y1 > spec.fit.y0)) throw new Error("fit is a rectangle with some size");
    if (spec.fitFrom && !(spec.fitFrom.x1 > spec.fitFrom.x0 && spec.fitFrom.y1 > spec.fitFrom.y0)) throw new Error("fit_from is a rectangle with some size");
  } else if (spec.stretch || spec.fitFrom) {
    throw new Error(spec.stretch ? "stretch goes with fit" : "fit_from goes with fit");
  }
  if (spec.move && spec.to) throw new Error("give move or move_to, not both");
}

/**
 * The layer `src` (covering the canvas rectangle `layer`) transformed by `spec`, as a new raster at
 * the canvas's pixel density. Only the opaque content is transformed; the result covers the content's
 * new bounds rounded outward to whole canvas pixels. Throws when the layer is clear, when the spec is
 * impossible, or when the result would be over MAX_SIDE a side or MAX_AREA pixels.
 */
export function transformRaster(src: Raster, layer: CanvasRect, spec: TransformSpec): TransformResult {
  checkSpec(spec);
  const b = opaqueBounds(src);
  if (!b) throw new Error("the layer is fully clear: it has no content to transform");
  const ux = (layer.x1 - layer.x0) / src.width;
  const uy = (layer.y1 - layer.y0) / src.height;
  const cut = cropRaster(src, b);
  // the cut-out content: its pixels cover `c` in canvas px, each one ux × uy
  const ox = layer.x0 + b.x * ux;
  const oy = layer.y0 + b.y * uy;
  const c: CanvasRect = { x0: ox, y0: oy, x1: ox + cut.width * ux, y1: oy + cut.height * uy };
  const centre: CanvasPt = { x: (c.x0 + c.x1) / 2, y: (c.y0 + c.y1) / 2 };
  const pivot = spec.pivot ?? centre;
  const flip = spec.flip ? flipAbout(spec.flip, pivot) : IDENTITY;
  const turn = turnAbout(spec.rotate ?? 0, pivot);

  let m: Affine;
  if (spec.fit) {
    // flip and rotate first, then the bounds of what is left are fitted into the rectangle
    const pre = then(turn, flip);
    const bb = boundsOf(pre, corners(spec.fitFrom ?? c));
    const bw = bb.x1 - bb.x0;
    const bh = bb.y1 - bb.y0;
    const fr = spec.fit;
    const kx = spec.stretch ? (fr.x1 - fr.x0) / bw : Math.min((fr.x1 - fr.x0) / bw, (fr.y1 - fr.y0) / bh);
    const ky = spec.stretch ? (fr.y1 - fr.y0) / bh : kx;
    const cb: CanvasPt = { x: (bb.x0 + bb.x1) / 2, y: (bb.y0 + bb.y1) / 2 };
    const cr: CanvasPt = { x: (fr.x0 + fr.x1) / 2, y: (fr.y0 + fr.y1) / 2 };
    m = then(then(shift(cr.x - cb.x, cr.y - cb.y), scaleAbout(kx, ky, cb)), pre);
  } else {
    const [sx, sy] = spec.scale ?? [1, 1];
    // flip, then scale, then rotate, all about the pivot
    m = then(turn, then(scaleAbout(sx, sy, pivot), flip));
    if (spec.to) {
      const bb = boundsOf(m, corners(c));
      m = then(shift(spec.to.x - bb.x0, spec.to.y - bb.y0), m);
    } else if (spec.move) {
      m = then(shift(spec.move.x, spec.move.y), m);
    }
  }

  const bb = boundsOf(m, corners(c));
  const r = coverRect(bb);
  const X0 = r.x0;
  const Y0 = r.y0;
  const w = Math.max(1, r.x1 - X0);
  const h = Math.max(1, r.y1 - Y0);
  if (w > MAX_SIDE || h > MAX_SIDE || w * h > MAX_AREA) {
    throw new Error(`the result would be ${w} × ${h} px: over the limit of ${MAX_SIDE} px a side or ${MAX_AREA / 1e6} million px; scale down or fit into a smaller rectangle`);
  }

  // every canvas pixel of the result takes the colour under its centre in the content
  const inv = invert(m);
  const out = newRaster(w, h);
  const method = spec.method ?? "bicubic";
  if (!sampleAffineRouted(out, cut, inv, X0, Y0, ox, oy, ux, uy, method)) sampleAffineTs(out, cut, inv, X0, Y0, ox, oy, ux, uy, method);

  const ob = opaqueBounds(out);
  const content = ob ? { x0: X0 + ob.x, y0: Y0 + ob.y, x1: X0 + ob.x + ob.w, y1: Y0 + ob.y + ob.h } : null;
  return { raster: out, x: X0, y: Y0, content };
}

/** The methods the module knows (rust/src/resample.rs); any other name goes to the TypeScript. */
const MODULE_METHODS: ReadonlySet<string> = new Set(["automatic", "preserve", "bicubic-smoother", "bicubic-sharper", "bicubic", "nearest", "bilinear"]);

/**
 * transformRaster's sampling loop, in one call to the module (rust/src/transform.rs, op 501): every pixel of `out` takes
 * the colour under its centre in `cut`. False when the TypeScript must run.
 */
function sampleAffineRouted(out: Raster, cut: Raster, inv: Affine, X0: number, Y0: number, ox: number, oy: number, ux: number, uy: number, method: ResampleMethod): boolean {
  const q = [X0, Y0, out.width, out.height, ox, oy, ux, uy];
  if (!MODULE_METHODS.has(method) || cut.data.length !== cut.width * cut.height * 4 || !allFinite(...inv, ...q)) return false;
  const bytes = wasm.call(501, [u8(cut.data), cut.width, cut.height, Float64Array.from(inv), Float64Array.from(q), method]);
  if (bytes === NO_WASM) return false;
  out.data.set(bytes as Uint8Array);
  return true;
}

/** transformRaster's sampling loop (TypeScript): every canvas pixel of `out` takes the colour under its centre in `cut`. */
function sampleAffineTs(out: Raster, cut: Raster, inv: Affine, X0: number, Y0: number, ox: number, oy: number, ux: number, uy: number, method: ResampleMethod): void {
  const w = out.width;
  const h = out.height;
  const buf = new Float64Array(4);
  for (let v = 0; v < h; v++) {
    for (let u = 0; u < w; u++) {
      const q = at(inv, { x: X0 + u + 0.5, y: Y0 + v + 0.5 });
      sampleRaster(cut, (q.x - ox) / ux - 0.5, (q.y - oy) / uy - 0.5, method, buf);
      const a = Math.min(255, Math.max(0, buf[3]));
      if (a <= 0) continue;
      // sampling gives premultiplied colour; divide the alpha back out so edges don't go dark
      const k = 255 / buf[3];
      const o = (v * w + u) * 4;
      out.data[o] = Math.min(255, Math.max(0, buf[0] * k));
      out.data[o + 1] = Math.min(255, Math.max(0, buf[1] * k));
      out.data[o + 2] = Math.min(255, Math.max(0, buf[2] * k));
      out.data[o + 3] = Math.round(a);
    }
  }
}
