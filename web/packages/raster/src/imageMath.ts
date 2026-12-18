// The pixel maths behind Modify › Bitmap's image and layer commands: a canvas grown, cut or
// anchored, a picture placed on a new grid, flipped, turned about a point, trimmed, cut to a box
// and merged. Everything is in pixels and drawing units (y up, a picture's row 0 along its box's
// top), with no session or DOM, so the node checks (imageMath.check.ts) cover it. The Rodeo side
// (imageOps.ts, layerOps.ts) turns the results into object edits.

import type { BBox } from "@rodeo.build/vwx";
import { compositeRaster, compositeStack, type BlendMode, type StackLayer } from "./blend.ts";
import { resampleRaster, sampleRaster, type ResampleMethod } from "./resample.ts";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { allFinite, u8 } from "./adjust/color.ts";
import { newRaster, type Mask, type PixelRect, type Raster, type Rgb } from "./types.ts";

/** A colour with alpha, each part 0–255. */
export interface Rgba extends Rgb {
  readonly a: number;
}

/** Canvas Size's "Canvas extension color" choices. */
export type Extension = "background" | "foreground" | "white" | "black" | "gray" | "transparent";

/** What a grid of pixels covers: its drawing box and pixel size. */
export interface Grid {
  readonly box: BBox;
  readonly w: number;
  readonly h: number;
}

/** A grid re-laid to a new box: its pixel size, its box (aligned to the old grid) and where the old top-left pixel lands in it. */
export interface Laid {
  readonly w: number;
  readonly h: number;
  readonly box: BBox;
  /** pixels from the new left edge to the old left edge (negative: the old picture starts off the new one) */
  readonly ox: number;
  /** pixels from the new top edge down to the old top edge */
  readonly oy: number;
}

/** A canvas extension's colour, the fill of an area the picture does not cover (null: clear). */
export function extensionColour(kind: Extension, fg: Rgb, bg: Rgb): Rgba | null {
  switch (kind) {
    case "background":
      return { ...bg, a: 255 };
    case "foreground":
      return { ...fg, a: 255 };
    case "white":
      return { r: 255, g: 255, b: 255, a: 255 };
    case "black":
      return { r: 0, g: 0, b: 0, a: 255 };
    case "gray":
      return { r: 128, g: 128, b: 128, a: 255 };
    case "transparent":
      return null;
  }
}

/** Pixels per drawing unit across and down a grid. */
function densities(g: Grid): { dx: number; dy: number } {
  return { dx: g.w / (g.box.x1 - g.box.x0), dy: g.h / (g.box.y1 - g.box.y0) };
}

/**
 * The grid `old` re-laid so that it covers `target` at its own pixel density: the new size is
 * `target`'s size in old pixels (rounded), and the new box lies on the old grid, so no pixel moves.
 */
export function layGrid(old: Grid, target: BBox): Laid {
  const { dx, dy } = densities(old);
  const w = Math.max(1, Math.round((target.x1 - target.x0) * dx));
  const h = Math.max(1, Math.round((target.y1 - target.y0) * dy));
  const ox = Math.round((old.box.x0 - target.x0) * dx);
  const oy = Math.round((target.y1 - old.box.y1) * dy);
  const x0 = old.box.x0 - ox / dx;
  const y1 = old.box.y1 + oy / dy;
  return { w, h, ox, oy, box: { x0, x1: x0 + w / dx, y1, y0: y1 - h / dy } };
}

/**
 * The box a canvas of `w` × `h` pixels takes when it is sized from `old` by an anchor: `col` 0 is
 * left, 1 middle, 2 right; `row` 0 top, 1 middle, 2 bottom. The anchored point stays where it was.
 */
export function anchoredBox(old: Grid, w: number, h: number, col: number, row: number): BBox {
  const { dx, dy } = densities(old);
  const tw = w / dx;
  const th = h / dy;
  const ow = old.box.x1 - old.box.x0;
  const oh = old.box.y1 - old.box.y0;
  const x0 = old.box.x0 + ((ow - tw) * col) / 2;
  const y1 = old.box.y1 - ((oh - th) * row) / 2;
  return { x0, x1: x0 + tw, y1, y0: y1 - th };
}

/**
 * `src` placed on a new `w` × `h` raster at offset (ox, oy) (its top-left pixel there), the rest
 * filled with `fill` (clear when null). The parts of `src` off the new raster are cut away.
 */
export function placeRaster(src: Raster, w: number, h: number, ox: number, oy: number, fill: Rgba | null): Raster {
  return placeScaled(src, w, h, ox, oy, fill, 1);
}

/**
 * placeRaster, then every byte multiplied by `alpha` and rounded when alpha is below 1 (mergeLayers scales a lower
 * picture's opacity this way). One call to the module (rust/src/image_math.rs, op 603) unless the numbers are not
 * whole; placeRasterTs is the TypeScript body.
 */
export function placeScaled(src: Raster, w: number, h: number, ox: number, oy: number, fill: Rgba | null, alpha: number): Raster {
  return placeRouted(src, w, h, ox, oy, fill, alpha) ?? placeRasterTs(src, w, h, ox, oy, fill, alpha);
}

function placeRouted(src: Raster, w: number, h: number, ox: number, oy: number, fill: Rgba | null, alpha: number): Raster | null {
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 0 || h < 0 || !Number.isInteger(ox) || !Number.isInteger(oy) || !Number.isFinite(alpha)) return null;
  if (fill && !allFinite(fill.r, fill.g, fill.b, fill.a)) return null;
  if (src.data.length !== src.width * src.height * 4) return null;
  const colour = fill ? u8(Uint8ClampedArray.of(fill.r, fill.g, fill.b, fill.a)) : null;
  const bytes = wasm.call(603, [u8(src.data), src.width, src.height, w, h, ox, oy, colour, alpha]);
  if (bytes === NO_WASM) return null;
  return { width: w, height: h, data: new Uint8ClampedArray(bytes as Uint8Array) };
}

/** placeRaster's TypeScript body. */
export function placeRasterTs(src: Raster, w: number, h: number, ox: number, oy: number, fill: Rgba | null, alpha: number): Raster {
  const out = fill ? solidRasterTs(w, h, fill) : newRaster(w, h);
  const x0 = Math.max(0, ox);
  const y0 = Math.max(0, oy);
  const x1 = Math.min(w, ox + src.width);
  const y1 = Math.min(h, oy + src.height);
  // a picture wholly off the new raster leaves nothing to copy (it used to throw a RangeError here)
  for (let y = y0; y < y1 && x1 > x0; y++) {
    const from = ((y - oy) * src.width + (x0 - ox)) * 4;
    out.data.set(src.data.subarray(from, from + (x1 - x0) * 4), (y * w + x0) * 4);
  }
  if (alpha < 1) for (let i = 3; i < out.data.length; i += 4) out.data[i] = Math.round(out.data[i] * alpha);
  return out;
}

/** A raster `w` × `h` all of one colour. One call to the module (op 604) unless the numbers are not whole. */
export function solidRaster(w: number, h: number, c: Rgba): Raster {
  if (Number.isInteger(w) && Number.isInteger(h) && w >= 0 && h >= 0 && allFinite(c.r, c.g, c.b, c.a)) {
    const bytes = wasm.call(604, [w, h, u8(Uint8ClampedArray.of(c.r, c.g, c.b, c.a))]);
    if (bytes !== NO_WASM) return { width: w, height: h, data: new Uint8ClampedArray(bytes as Uint8Array) };
  }
  return solidRasterTs(w, h, c);
}

/** solidRaster's TypeScript body. */
export function solidRasterTs(w: number, h: number, c: Rgba): Raster {
  const out = newRaster(w, h);
  for (let i = 0; i < out.data.length; i += 4) out.data.set([c.r, c.g, c.b, c.a], i);
  return out;
}

/** `r` mirrored left to right, or top to bottom. One call to the module (op 605). */
export function flipRaster(r: Raster, axis: "horizontal" | "vertical"): Raster {
  if (r.data.length === r.width * r.height * 4) {
    const bytes = wasm.call(605, [u8(r.data), r.width, r.height, axis === "vertical" ? 1 : 0]);
    if (bytes !== NO_WASM) return { width: r.width, height: r.height, data: new Uint8ClampedArray(bytes as Uint8Array) };
  }
  return flipRasterTs(r, axis);
}

/** flipRaster's TypeScript body. */
export function flipRasterTs(r: Raster, axis: "horizontal" | "vertical"): Raster {
  const out = newRaster(r.width, r.height);
  for (let y = 0; y < r.height; y++) {
    for (let x = 0; x < r.width; x++) {
      const sx = axis === "horizontal" ? r.width - 1 - x : x;
      const sy = axis === "vertical" ? r.height - 1 - y : y;
      out.data.set(r.data.subarray((sy * r.width + sx) * 4, (sy * r.width + sx) * 4 + 4), (y * r.width + x) * 4);
    }
  }
  return out;
}

/** A point turned about `c` by `deg` (counter-clockwise on a y-up drawing). */
export function turnPoint(p: { x: number; y: number }, c: { x: number; y: number }, deg: number): { x: number; y: number } {
  const t = (deg * Math.PI) / 180;
  const cos = Math.cos(t);
  const sin = Math.sin(t);
  const x = p.x - c.x;
  const y = p.y - c.y;
  return { x: c.x + x * cos - y * sin, y: c.y + x * sin + y * cos };
}

/** The smallest box round a box's four corners turned about `c` by `deg`. */
export function turnBox(box: BBox, c: { x: number; y: number }, deg: number): BBox {
  const pts = [
    turnPoint({ x: box.x0, y: box.y0 }, c, deg),
    turnPoint({ x: box.x1, y: box.y0 }, c, deg),
    turnPoint({ x: box.x1, y: box.y1 }, c, deg),
    turnPoint({ x: box.x0, y: box.y1 }, c, deg),
  ];
  return {
    x0: Math.min(...pts.map((p) => p.x)),
    x1: Math.max(...pts.map((p) => p.x)),
    y0: Math.min(...pts.map((p) => p.y)),
    y1: Math.max(...pts.map((p) => p.y)),
  };
}

/** A box as a grid of `w` × `h` pixels, centred on the same point. */
export function gridOf(box: BBox, w: number, h: number): Grid {
  return { box, w, h };
}

/**
 * `src` (laid on `old`) turned about `c` by `deg`, as a `w` × `h` raster laid on `box`: each new
 * pixel takes the colour under it in the old picture, by `method` (nearest for quarter turns, which
 * then come out exact).
 */
export function turnRaster(src: Raster, old: Grid, c: { x: number; y: number }, deg: number, to: Grid, method: ResampleMethod): Raster {
  const quarter = Math.abs(((deg % 90) + 90) % 90) < 1e-9;
  const m = quarter ? "nearest" : method;
  const out = newRaster(to.w, to.h);
  const od = densities(old);
  const nd = densities(to);
  if (!turnSampleRouted(out, src, old, c, deg, to, od, nd, m)) turnSampleTs(out, src, old, c, deg, to, od, nd, m);
  return out;
}

/** turnRaster's sampling loop (TypeScript): each pixel of `out` on the grid `to` takes the colour turned back into `src`. */
function turnSampleTs(out: Raster, src: Raster, old: Grid, c: { x: number; y: number }, deg: number, to: Grid, od: { dx: number; dy: number }, nd: { dx: number; dy: number }, m: ResampleMethod): void {
  const buf = new Float64Array(4);
  for (let j = 0; j < to.h; j++) {
    for (let i = 0; i < to.w; i++) {
      const p = { x: to.box.x0 + (i + 0.5) / nd.dx, y: to.box.y1 - (j + 0.5) / nd.dy };
      const q = turnPoint(p, c, -deg);
      const sx = (q.x - old.box.x0) * od.dx - 0.5;
      const sy = (old.box.y1 - q.y) * od.dy - 0.5;
      sampleRaster(src, sx, sy, m, buf);
      const a = Math.min(255, Math.max(0, buf[3]));
      const o = (j * to.w + i) * 4;
      if (a <= 0) continue;
      const k = 255 / buf[3];
      out.data[o] = Math.min(255, Math.max(0, buf[0] * k));
      out.data[o + 1] = Math.min(255, Math.max(0, buf[1] * k));
      out.data[o + 2] = Math.min(255, Math.max(0, buf[2] * k));
      out.data[o + 3] = Math.round(a);
    }
  }
}

/** The module's turn loop (rust/src/transform.rs, op 502): the same grid map and sampling, one call. False for the TypeScript. */
function turnSampleRouted(out: Raster, src: Raster, old: Grid, c: { x: number; y: number }, deg: number, to: Grid, od: { dx: number; dy: number }, nd: { dx: number; dy: number }, m: ResampleMethod): boolean {
  // turnPoint's cosine and sine, as the TypeScript computes them for -deg
  const t = (-deg * Math.PI) / 180;
  const p = [Math.cos(t), Math.sin(t), c.x, c.y, to.box.x0, to.box.y1, nd.dx, nd.dy, old.box.x0, old.box.y1, od.dx, od.dy];
  if (!MODULE_METHODS.has(m) || src.data.length !== src.width * src.height * 4 || !allFinite(...p)) return false;
  const bytes = wasm.call(502, [u8(src.data), src.width, src.height, Float64Array.from(p), out.width, out.height, m]);
  if (bytes === NO_WASM) return false;
  out.data.set(bytes as Uint8Array);
  return true;
}

/** The methods the module knows (rust/src/resample.rs). */
const MODULE_METHODS: ReadonlySet<string> = new Set(["automatic", "preserve", "bicubic-smoother", "bicubic-sharper", "bicubic", "nearest", "bilinear"]);

/** `src` resampled onto a grid `to` (same box, its own pixel count) by `method`. */
export function resampleTo(src: Raster, to: { w: number; h: number }, method: ResampleMethod): Raster {
  return resampleRaster(src, to.w, to.h, method);
}

/** Which way a trim looks for the background: clear pixels, or the colour of the top-left or bottom-right pixel. */
export type TrimBased = "transparent" | "topLeft" | "bottomRight";

/** Which sides a trim removes. */
export interface TrimSides {
  readonly top: boolean;
  readonly bottom: boolean;
  readonly left: boolean;
  readonly right: boolean;
}

/**
 * The rectangle of `r` left after trimming the background (rows and columns that are all background
 * on a side that is asked for); null when everything is background.
 */
export function trimRect(r: Raster, based: TrimBased, sides: TrimSides): PixelRect | null {
  if (sizeOkRaster(r)) {
    const code = based === "transparent" ? 0 : based === "topLeft" ? 1 : based === "bottomRight" ? 2 : -1;
    if (code >= 0) {
      const out = wasm.call(908, [u8(r.data), r.width, r.height, code, sides.top, sides.bottom, sides.left, sides.right]);
      if (out !== NO_WASM) {
        const v = out as Float64Array;
        return v[0] === 1 ? { x: v[1], y: v[2], w: v[3], h: v[4] } : null;
      }
    }
  }
  return trimRectTs(r, based, sides);
}

/** A picture whose sides the module takes: whole positive size and RGBA bytes of that size. */
function sizeOkRaster(r: Raster): boolean {
  return Number.isInteger(r.width) && r.width > 0 && Number.isInteger(r.height) && r.height > 0 && r.data.length === r.width * r.height * 4;
}

/** trimRect's TypeScript body. */
export function trimRectTs(r: Raster, based: TrimBased, sides: TrimSides): PixelRect | null {
  const at = (x: number, y: number): number => (y * r.width + x) * 4;
  const ref = based === "topLeft" ? at(0, 0) : based === "bottomRight" ? at(r.width - 1, r.height - 1) : -1;
  const isBg = (x: number, y: number): boolean => {
    const o = at(x, y);
    if (ref < 0) return r.data[o + 3] === 0;
    return r.data[o] === r.data[ref] && r.data[o + 1] === r.data[ref + 1] && r.data[o + 2] === r.data[ref + 2] && r.data[o + 3] === r.data[ref + 3];
  };
  const rowBg = (y: number): boolean => {
    for (let x = 0; x < r.width; x++) if (!isBg(x, y)) return false;
    return true;
  };
  const colBg = (x: number): boolean => {
    for (let y = 0; y < r.height; y++) if (!isBg(x, y)) return false;
    return true;
  };
  let top = 0;
  let bottom = 0;
  let left = 0;
  let right = 0;
  if (sides.top) while (top < r.height && rowBg(top)) top++;
  if (sides.bottom) while (bottom < r.height - top && rowBg(r.height - 1 - bottom)) bottom++;
  if (sides.left) while (left < r.width && colBg(left)) left++;
  if (sides.right) while (right < r.width - left && colBg(r.width - 1 - right)) right++;
  const w = r.width - left - right;
  const h = r.height - top - bottom;
  if (w <= 0 || h <= 0) return null;
  return { x: left, y: top, w, h };
}

/** The drawing box of a pixel rectangle `rect` on a grid. */
export function rectBox(grid: Grid, rect: PixelRect): BBox {
  const { dx, dy } = densities(grid);
  return {
    x0: grid.box.x0 + rect.x / dx,
    x1: grid.box.x0 + (rect.x + rect.w) / dx,
    y1: grid.box.y1 - rect.y / dy,
    y0: grid.box.y1 - (rect.y + rect.h) / dy,
  };
}

/**
 * Copies of `src` with only the selected pixels kept: `picked` has them, `rest` has the others
 * (Layer via Cut clears the picked ones from the source, which is `rest`). A null mask picks all.
 */
export function pickPixels(src: Raster, mask: Mask | null): { picked: Raster; rest: Raster } {
  const n = src.width * src.height;
  if (src.data.length === n * 4 && (!mask || mask.data.length === n)) {
    const bytes = wasm.call(606, [u8(src.data), src.width, src.height, mask ? u8(mask.data) : null]);
    if (bytes !== NO_WASM) {
      const b = bytes as Uint8Array;
      return {
        picked: { width: src.width, height: src.height, data: new Uint8ClampedArray(b.subarray(0, n * 4)) },
        rest: { width: src.width, height: src.height, data: new Uint8ClampedArray(b.subarray(n * 4)) },
      };
    }
  }
  return pickPixelsTs(src, mask);
}

/** pickPixels' TypeScript body. */
export function pickPixelsTs(src: Raster, mask: Mask | null): { picked: Raster; rest: Raster } {
  const picked = newRaster(src.width, src.height);
  const rest = newRaster(src.width, src.height);
  for (let i = 0; i < src.width * src.height; i++) {
    const s = mask ? mask.data[i] / 255 : 1;
    const o = i * 4;
    const a = src.data[o + 3];
    picked.data.set(src.data.subarray(o, o + 3), o);
    picked.data[o + 3] = Math.round(a * s);
    rest.data.set(src.data.subarray(o, o + 3), o);
    rest.data[o + 3] = Math.round(a * (1 - s));
  }
  return { picked, rest };
}

/** A layer's effective opacity from its Opacity and Fill percentages, 0–1. */
export function effectiveOpacity(opacity: number, fill: number): number {
  return Math.min(1, Math.max(0, (opacity / 100) * (fill / 100)));
}

/** One picture on its grid, with how it lays over what is below it. */
export interface Layer {
  readonly box: BBox;
  readonly raster: Raster;
  readonly blend: BlendMode;
  /** 0–1: its opacity and fill together */
  readonly opacity: number;
}

/**
 * `upper` composited onto `lower` (Merge Down, Merge Visible): the lower picture first has its own
 * opacity baked into its colour, then the upper lays over it in its blend mode. The result grows
 * to hold both pictures, keeping the lower's grid, and is returned on that grid.
 */
export function mergeLayers(lower: Layer, upper: Layer): { box: BBox; raster: Raster } {
  const laid = layGrid(gridOf(lower.box, lower.raster.width, lower.raster.height), unionBox(lower.box, upper.box));
  const base = placeScaled(lower.raster, laid.w, laid.h, laid.ox, laid.oy, null, lower.opacity < 1 ? lower.opacity : 1);
  const od = { dx: laid.w / (laid.box.x1 - laid.box.x0), dy: laid.h / (laid.box.y1 - laid.box.y0) };
  const uw = Math.max(1, Math.round((upper.box.x1 - upper.box.x0) * od.dx));
  const uh = Math.max(1, Math.round((upper.box.y1 - upper.box.y0) * od.dy));
  const up = resampleRaster(upper.raster, uw, uh, "automatic");
  const ux = Math.round((upper.box.x0 - laid.box.x0) * od.dx);
  const uy = Math.round((laid.box.y1 - upper.box.y1) * od.dy);
  compositeRaster(base, up, upper.blend, upper.opacity, ux, uy);
  return { box: laid.box, raster: base };
}

/**
 * Flatten Image: `layers` (bottom first, visible only) composited onto a white canvas on `canvas`'s
 * grid, each resampled to that grid's pixel size first.
 */
export function flattenLayers(canvas: Grid, layers: readonly Layer[]): Raster {
  const dst = solidRaster(canvas.w, canvas.h, { r: 255, g: 255, b: 255, a: 255 });
  const { dx, dy } = densities(canvas);
  const stack: StackLayer[] = [];
  for (const l of layers) {
    const w = Math.max(1, Math.round((l.box.x1 - l.box.x0) * dx));
    const h = Math.max(1, Math.round((l.box.y1 - l.box.y0) * dy));
    const src = resampleRaster(l.raster, w, h, "automatic");
    const ox = Math.round((l.box.x0 - canvas.box.x0) * dx);
    const oy = Math.round((canvas.box.y1 - l.box.y1) * dy);
    stack.push({ src, mode: l.blend, opacity: l.opacity, dx: ox, dy: oy });
  }
  // the layers go to the module in one call (compositeStack); each lays over the last, bottom first
  compositeStack(dst, stack);
  return dst;
}

/** The smallest box holding both boxes. */
export function unionBox(a: BBox, b: BBox): BBox {
  return { x0: Math.min(a.x0, b.x0), x1: Math.max(a.x1, b.x1), y0: Math.min(a.y0, b.y0), y1: Math.max(a.y1, b.y1) };
}

/** The part of box `a` that box `b` also covers, or null when they do not overlap. */
export function intersectBox(a: BBox, b: BBox): BBox | null {
  const x0 = Math.max(a.x0, b.x0);
  const x1 = Math.min(a.x1, b.x1);
  const y0 = Math.max(a.y0, b.y0);
  const y1 = Math.min(a.y1, b.y1);
  return x1 - x0 > 1e-9 && y1 - y0 > 1e-9 ? { x0, x1, y0, y1 } : null;
}
