// The pixel selection's maths, with no DOM: how a new shape or a click's result combines with the
// selection (Add, Subtract, Intersect), the Select › Modify changes (Border, Smooth, Expand,
// Contract, Feather), Grow, Similar and Color Range, the object finder behind Object Selection and
// Select Subject, the shapes (rectangles, ellipses, polygons, anti-aliased), the Quick Selection and
// brush dabs, the Fill and Stroke commands' pixels, and Content-Aware fill. Masks are 0–255 per
// pixel on an image's grid, top row first. select/tool.ts and select/menu.ts call these;
// ops.check.ts checks them.

import { NO_WASM } from "@rodeo.build/format";
import type { BBox } from "@rodeo.build/vwx";
import { BLEND_MODES, blendPixel, type BlendMode } from "../blend.ts";
import { allFinite, u8 } from "../adjust/color.ts";
import { softenEdge } from "../flood.ts";
import { sampleGrid, type PixelSelection } from "../selection.ts";
import { wasm } from "../wasm.ts";
import { cloneRaster, luma, newMask, type Mask, type Raster, type Rgb } from "../types.ts";

/** A mask the module takes: a Uint8Array of exactly width × height bytes, both whole and positive. */
function maskOk(m: Mask): boolean {
  return m.data instanceof Uint8Array && Number.isInteger(m.width) && m.width > 0 && Number.isInteger(m.height) && m.height > 0 && m.data.length === m.width * m.height;
}

/** A mask from the module's bytes. */
function maskOf(w: number, h: number, data: unknown): Mask {
  return { width: w, height: h, data: data as Uint8Array };
}

/** A point in pixel or drawing units. */
export interface Xy {
  readonly x: number;
  readonly y: number;
}

/** How a new selection meets the existing one: Photoshop's four selection buttons. */
export type SelOp = "new" | "add" | "subtract" | "intersect";

const BIG = 1e20;
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const to255 = (v: number): number => clamp(Math.round(v), 0, 255);

/** The selection's mask on an image `w` × `h` pixels over `box`: nearest pixel of the selection's own grid, nothing where it does not reach. */
export function sampleOnGrid(sel: PixelSelection, box: BBox, w: number, h: number): Mask {
  return sampleGrid(sel.mask, sel.box, box, w, h);
}

/** sampleOnGrid's loop, the TypeScript body that sampleGrid (selection.ts) keeps. */
export function sampleOnGridTs(sel: PixelSelection, box: BBox, w: number, h: number): Mask {
  const out = newMask(w, h);
  const s = sel.box;
  const m = sel.mask;
  const sx = (s.x1 - s.x0) / m.width;
  const sy = (s.y1 - s.y0) / m.height;
  for (let y = 0; y < h; y++) {
    const wy = box.y1 - ((y + 0.5) / h) * (box.y1 - box.y0);
    const my = Math.floor((s.y1 - wy) / sy);
    if (my < 0 || my >= m.height) continue;
    for (let x = 0; x < w; x++) {
      const wx = box.x0 + ((x + 0.5) / w) * (box.x1 - box.x0);
      const mx = Math.floor((wx - s.x0) / sx);
      if (mx >= 0 && mx < m.width) out.data[y * w + x] = m.data[my * m.width + mx];
    }
  }
  return out;
}

/**
 * `shape` combined with `existing` (null: no selection) by `op`. New gives the shape; Add is the
 * union, Subtract takes the shape away, Intersect keeps what both have. With no selection, Subtract
 * gives nothing and the others give the shape.
 */
export function combine(op: SelOp, existing: Mask | null, shape: Mask): Mask {
  if (maskOk(shape) && (existing === null || (maskOk(existing) && existing.width === shape.width && existing.height === shape.height))) {
    const out = wasm.call(108, [op, existing ? existing.data : null, shape.data, shape.width, shape.height]);
    if (out !== NO_WASM) return maskOf(shape.width, shape.height, out);
  }
  return combineTs(op, existing, shape);
}

/** The TypeScript combine (combine's body, kept for the module's fallback and its check). */
export function combineTs(op: SelOp, existing: Mask | null, shape: Mask): Mask {
  const copy = (): Mask => ({ width: shape.width, height: shape.height, data: new Uint8Array(shape.data) });
  if (op === "new") return copy();
  if (!existing) return op === "subtract" ? newMask(shape.width, shape.height) : copy();
  const out = newMask(shape.width, shape.height);
  const n = out.data.length;
  for (let p = 0; p < n; p++) {
    const a = existing.data[p];
    const b = shape.data[p];
    const v = op === "add" ? a + b - (a * b) / 255 : op === "subtract" ? (a * (255 - b)) / 255 : (a * b) / 255;
    out.data[p] = to255(v);
  }
  return out;
}

/** Select › Inverse: each pixel's selection turned round. */
export function invert(m: Mask): Mask {
  const { width: w, height: h } = m;
  // one call to the module for the whole mask (rust/src/picture_pass.rs, op 1905)
  if (Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 && m.data.length === w * h) {
    const bytes = wasm.call(1905, [m.data]);
    if (bytes !== NO_WASM) {
      const out = newMask(w, h);
      out.data.set(bytes as Uint8Array);
      return out;
    }
  }
  return invertTs(m);
}

/** invert's TypeScript body. */
export function invertTs(m: Mask): Mask {
  const out = newMask(m.width, m.height);
  for (let p = 0; p < out.data.length; p++) out.data[p] = 255 - m.data[p];
  return out;
}

/** Each pixel's distance (in pixels) to the nearest pixel with `seed` set (exact, Felzenszwalb's transform); 1e10 when there is none. */
export function distanceTo(w: number, h: number, seed: Uint8Array): Float64Array {
  if (seed instanceof Uint8Array && Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0 && seed.length === w * h) {
    const out = wasm.call(101, [seed, w, h]);
    if (out !== NO_WASM) return out as Float64Array;
  }
  return distanceToTs(w, h, seed);
}

/** The TypeScript distance transform (distanceTo's body, kept for the module's fallback and its check). */
export function distanceToTs(w: number, h: number, seed: Uint8Array): Float64Array {
  const n = Math.max(w, h);
  const g = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = seed[i] ? 0 : BIG;
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = g[y * w + x];
    edt1d(f, h, d, v, z);
    for (let y = 0; y < h; y++) g[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = g[y * w + x];
    edt1d(f, w, d, v, z);
    for (let x = 0; x < w; x++) g[y * w + x] = d[x];
  }
  for (let i = 0; i < g.length; i++) g[i] = Math.sqrt(g[i]);
  return g;
}

/** One line of the squared distance transform: `d` from `f` (the seeds' squared distances). */
function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = -BIG;
  z[1] = BIG;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = BIG;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dq = q - v[k];
    d[q] = dq * dq + f[v[k]];
  }
}

/** The selected pixels (1) and the rest, with each pixel's distance to the other kind. */
function sides(m: Mask): { readonly inside: Uint8Array; readonly toOut: Float64Array; readonly toIn: Float64Array } {
  const n = m.width * m.height;
  const inside = new Uint8Array(n);
  const outside = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    const on = m.data[p] >= 128;
    inside[p] = on ? 1 : 0;
    outside[p] = on ? 0 : 1;
  }
  return { inside, toOut: distanceToTs(m.width, m.height, outside), toIn: distanceToTs(m.width, m.height, inside) };
}

/** Select › Modify › Expand: the selection grown by `r` pixels. */
export function expand(m: Mask, r: number): Mask {
  if (maskOk(m)) {
    const out = wasm.call(102, [m.data, m.width, m.height, r]);
    if (out !== NO_WASM) return maskOf(m.width, m.height, out);
  }
  return expandTs(m, r);
}

/** The TypeScript expand (expand's body, kept for the module's fallback and its check). */
export function expandTs(m: Mask, r: number): Mask {
  const s = sides(m);
  const out = newMask(m.width, m.height);
  for (let p = 0; p < out.data.length; p++) out.data[p] = s.inside[p] || s.toIn[p] <= r ? 255 : 0;
  return out;
}

/** Select › Modify › Contract: the selection shrunk by `r` pixels. */
export function contract(m: Mask, r: number): Mask {
  if (maskOk(m)) {
    const out = wasm.call(103, [m.data, m.width, m.height, r]);
    if (out !== NO_WASM) return maskOf(m.width, m.height, out);
  }
  return contractTs(m, r);
}

/** The TypeScript contract (contract's body, kept for the module's fallback and its check). */
export function contractTs(m: Mask, r: number): Mask {
  const s = sides(m);
  const out = newMask(m.width, m.height);
  for (let p = 0; p < out.data.length; p++) out.data[p] = s.inside[p] && s.toOut[p] > r ? 255 : 0;
  return out;
}

/**
 * The band a stroke of `width` pixels makes along the selection's edge: `inside` (the selected side),
 * `outside` (the other), or `center` (half each side). 255 in the band, 0 elsewhere.
 */
export function band(m: Mask, width: number, location: "inside" | "center" | "outside"): Mask {
  if (maskOk(m)) {
    const out = wasm.call(104, [m.data, m.width, m.height, width, location]);
    if (out !== NO_WASM) return maskOf(m.width, m.height, out);
  }
  return bandTs(m, width, location);
}

/** The TypeScript band (band's body, kept for the module's fallback and its check). */
export function bandTs(m: Mask, width: number, location: "inside" | "center" | "outside"): Mask {
  const s = sides(m);
  const out = newMask(m.width, m.height);
  const w = Math.max(1, width);
  for (let p = 0; p < out.data.length; p++) {
    const on = s.inside[p] === 1;
    let hit: boolean;
    if (location === "inside") hit = on && s.toOut[p] <= w;
    else if (location === "outside") hit = !on && s.toIn[p] <= w;
    else hit = on ? s.toOut[p] <= Math.max(1, w / 2) : s.toIn[p] <= w / 2;
    out.data[p] = hit ? 255 : 0;
  }
  return out;
}

/** Select › Modify › Border: the band `width` pixels wide centred on the selection's edge. */
export function border(m: Mask, width: number): Mask {
  return band(m, width, "center");
}

/** The TypeScript border (border's body, kept for the module's fallback and its check). */
export function borderTs(m: Mask, width: number): Mask {
  return bandTs(m, width, "center");
}

/** One pass of a box blur of radius `b` along rows (horizontal) or columns, with the edges repeated. */
function boxPass(src: Float64Array, w: number, h: number, b: number, horizontal: boolean): Float64Array<ArrayBuffer> {
  const out = new Float64Array(w * h);
  const len = horizontal ? w : h;
  const lines = horizontal ? h : w;
  const inv = 1 / (2 * b + 1);
  const at = (line: number, i: number): number => (horizontal ? line * w + i : i * w + line);
  for (let line = 0; line < lines; line++) {
    const last = len - 1;
    let sum = 0;
    for (let k = -b; k <= b; k++) sum += src[at(line, clamp(k, 0, last))];
    for (let i = 0; i < len; i++) {
      out[at(line, i)] = sum * inv;
      sum += src[at(line, clamp(i + b + 1, 0, last))] - src[at(line, clamp(i - b, 0, last))];
    }
  }
  return out;
}

/** Select › Modify › Smooth: corners rounded and bays filled by a box average of radius `r` (majority of the neighbourhood). */
export function smooth(m: Mask, r: number): Mask {
  if (maskOk(m)) {
    const out = wasm.call(106, [m.data, m.width, m.height, r]);
    if (out !== NO_WASM) return maskOf(m.width, m.height, out);
  }
  return smoothTs(m, r);
}

/** The TypeScript smooth (smooth's body, kept for the module's fallback and its check). */
export function smoothTs(m: Mask, r: number): Mask {
  const { width: w, height: h } = m;
  const b = Math.max(1, Math.round(r));
  let f = new Float64Array(w * h);
  for (let p = 0; p < f.length; p++) f[p] = m.data[p] >= 128 ? 1 : 0;
  f = boxPass(boxPass(f, w, h, b, true), w, h, b, false);
  const out = newMask(w, h);
  for (let p = 0; p < f.length; p++) out.data[p] = f[p] >= 0.5 ? 255 : 0;
  return out;
}

/** Select › Modify › Feather: the edge softened over about `r` pixels (three box passes make a Gaussian of sigma r/2). */
export function feather(m: Mask, r: number): Mask {
  if (maskOk(m)) {
    const out = wasm.call(107, [m.data, m.width, m.height, r]);
    if (out !== NO_WASM) return maskOf(m.width, m.height, out);
  }
  return featherTs(m, r);
}

/** The TypeScript feather (feather's body, kept for the module's fallback and its check). */
export function featherTs(m: Mask, r: number): Mask {
  const out = newMask(m.width, m.height);
  if (r <= 0) {
    out.data.set(m.data);
    return out;
  }
  const { width: w, height: h } = m;
  let f = new Float64Array(w * h);
  for (let p = 0; p < f.length; p++) f[p] = m.data[p] / 255;
  const b = Math.max(1, Math.round((Math.sqrt(r * r + 1) - 1) / 2));
  for (let pass = 0; pass < 3; pass++) f = boxPass(boxPass(f, w, h, b, true), w, h, b, false);
  for (let p = 0; p < f.length; p++) out.data[p] = to255(f[p] * 255);
  return out;
}

/** Up to `max` colours that the selected pixels of `mask` are mostly near: the middle of each 8-level colour bin, most common first. Flat [r, g, b, …]. */
export function referenceColours(src: Raster, mask: Mask, max = 24): number[] {
  if (src.data.length === src.width * src.height * 4 && mask.data.length * 4 <= src.data.length) {
    const bytes = wasm.call(705, [u8(src.data), src.width, src.height, u8(mask.data), max]);
    if (bytes !== NO_WASM) return Array.from(bytes as ArrayLike<number>);
  }
  return referenceColoursTs(src, mask, max);
}

/** referenceColours' TypeScript body. */
export function referenceColoursTs(src: Raster, mask: Mask, max = 24): number[] {
  const counts = new Uint32Array(32768);
  const { data } = src;
  for (let p = 0; p < mask.data.length; p++) {
    if (mask.data[p] < 128) continue;
    const i = p * 4;
    counts[((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3)]++;
  }
  const bins: number[] = [];
  for (let k = 0; k < counts.length; k++) if (counts[k] > 0) bins.push(k);
  bins.sort((a, b) => counts[b] - counts[a]);
  const out: number[] = [];
  for (const k of bins.slice(0, max)) out.push(((k >> 10) << 3) + 4, (((k >> 5) & 31) << 3) + 4, ((k & 31) << 3) + 4);
  return out;
}

/** True when pixel `p` of `src` is within `tol` of one of the reference colours in every channel. */
function nearAny(src: Raster, p: number, refs: readonly number[], tol: number): boolean {
  const i = p * 4;
  const r = src.data[i];
  const g = src.data[i + 1];
  const b = src.data[i + 2];
  for (let k = 0; k < refs.length; k += 3) {
    if (Math.abs(r - refs[k]) <= tol && Math.abs(g - refs[k + 1]) <= tol && Math.abs(b - refs[k + 2]) <= tol) return true;
  }
  return false;
}

/** Select › Similar: the selection plus every pixel of the picture near its colours (not only joined ones). */
export function similar(src: Raster, mask: Mask, tol: number): Mask {
  if (mask.data.length * 4 === src.data.length && allFinite(tol)) {
    const bytes = wasm.call(706, [u8(src.data), src.width, src.height, u8(mask.data), tol]);
    if (bytes !== NO_WASM) return { width: mask.width, height: mask.height, data: new Uint8Array(bytes as Uint8Array) };
  }
  return similarTs(src, mask, tol);
}

/** similar's TypeScript body. */
export function similarTs(src: Raster, mask: Mask, tol: number): Mask {
  const refs = referenceColours(src, mask);
  const out: Mask = { width: mask.width, height: mask.height, data: new Uint8Array(mask.data) };
  for (let p = 0; p < out.data.length; p++) if (out.data[p] === 0 && nearAny(src, p, refs, tol)) out.data[p] = 255;
  return out;
}

/** Select › Grow: the selection plus the pixels joined to it, colour near its colours, spreading outward. */
export function grow(src: Raster, mask: Mask, tol: number): Mask {
  const { width: w, height: h } = src;
  if (src.data.length === w * h * 4 && mask.data.length === w * h && allFinite(tol)) {
    const bytes = wasm.call(707, [u8(src.data), w, h, u8(mask.data), tol]);
    if (bytes !== NO_WASM) return { width: mask.width, height: mask.height, data: new Uint8Array(bytes as Uint8Array) };
  }
  return growTs(src, mask, tol);
}

/** grow's TypeScript body. */
export function growTs(src: Raster, mask: Mask, tol: number): Mask {
  const { width: w, height: h } = src;
  const refs = referenceColours(src, mask);
  const out: Mask = { width: mask.width, height: mask.height, data: new Uint8Array(mask.data) };
  const checked = new Uint8Array(w * h);
  const queue: number[] = [];
  for (let p = 0; p < out.data.length; p++) if (out.data[p] >= 128) queue.push(p);
  for (let head = 0; head < queue.length; head++) {
    const p = queue[head];
    const x = p % w;
    const y = (p - x) / w;
    const around = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
    for (const q of around) {
      if (q < 0 || checked[q] || out.data[q] >= 128) continue;
      checked[q] = 1;
      if (nearAny(src, q, refs, tol)) {
        out.data[q] = 255;
        queue.push(q);
      }
    }
  }
  return out;
}

/** The colour ranges Select › Color Range… offers, as Photoshop names them. */
export const RANGE_KINDS: readonly { readonly id: string; readonly label: string }[] = [
  { id: "sampled", label: "Sampled Colors" },
  { id: "reds", label: "Reds" },
  { id: "yellows", label: "Yellows" },
  { id: "greens", label: "Greens" },
  { id: "cyans", label: "Cyans" },
  { id: "blues", label: "Blues" },
  { id: "magentas", label: "Magentas" },
  { id: "highlights", label: "Highlights" },
  { id: "midtones", label: "Midtones" },
  { id: "shadows", label: "Shadows" },
  { id: "skin", label: "Skin Tones" },
];

/** Hue (degrees), saturation and lightness (0–1) of a colour. */
function hsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const rr = r / 255;
  const gg = g / 255;
  const bb = b / 255;
  let h: number;
  if (max === rr) h = ((gg - bb) / d) % 6;
  else if (max === gg) h = (bb - rr) / d + 2;
  else h = (rr - gg) / d + 4;
  return { h: (h * 60 + 360) % 360, s, l };
}

/** Distance between two hues in degrees (0–180). */
function hueDistance(a: number, c: number): number {
  return Math.abs(((a - c + 540) % 360) - 180);
}

/**
 * Color Range…: how much of each pixel is in the range `kind` (255 all the way in, 0 outside), with
 * `fuzz` (0–200, Fuzziness) widening the band. Sampled Colors measures from `sample`. Transparent
 * pixels are never in it. The caller inverts it for Invert.
 */
export function colorRange(src: Raster, kind: string, fuzz: number, sample: Rgb = { r: 0, g: 0, b: 0 }): Mask {
  const { width: w, height: h, data } = src;
  const kindIndex = RANGE_KINDS.findIndex((k) => k.id === kind);
  if (sizeOk(w, h) && data.length === w * h * 4 && kindIndex >= 0 && Number.isFinite(fuzz) && [sample.r, sample.g, sample.b].every(coordOk)) {
    const out = wasm.call(804, [u8(data), w, h, kindIndex, fuzz, sample.r, sample.g, sample.b]);
    if (out !== NO_WASM) return maskOf(w, h, out);
  }
  return colorRangeTs(src, kind, fuzz, sample);
}

/** colorRange's TypeScript body. */
export function colorRangeTs(src: Raster, kind: string, fuzz: number, sample: Rgb = { r: 0, g: 0, b: 0 }): Mask {
  const { width: w, height: h, data } = src;
  const out = newMask(w, h);
  const f = clamp(fuzz, 0, 200);
  const hueBand = (c: number, width: number, hue: number, s: number): number => clamp(1 - hueDistance(hue, c) / width, 0, 1) * clamp(s / 0.1, 0, 1);
  for (let p = 0; p < w * h; p++) {
    const i = p * 4;
    if (data[i + 3] < 128) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const { h: hue, s, l } = hsl(r, g, b);
    let m: number;
    switch (kind) {
      case "sampled": {
        const d = Math.hypot(r - sample.r, g - sample.g, b - sample.b);
        m = clamp(1 - d / (12 + f * 1.2), 0, 1);
        break;
      }
      case "reds":
        m = hueBand(0, 30 + f * 0.35, hue, s);
        break;
      case "yellows":
        m = hueBand(60, 30 + f * 0.35, hue, s);
        break;
      case "greens":
        m = hueBand(120, 30 + f * 0.35, hue, s);
        break;
      case "cyans":
        m = hueBand(180, 30 + f * 0.35, hue, s);
        break;
      case "blues":
        m = hueBand(240, 30 + f * 0.35, hue, s);
        break;
      case "magentas":
        m = hueBand(300, 30 + f * 0.35, hue, s);
        break;
      case "highlights":
        m = clamp((l - (0.6 - f / 500)) / 0.25, 0, 1);
        break;
      case "shadows":
        m = clamp(((0.4 + f / 500) - l) / 0.25, 0, 1);
        break;
      case "midtones":
        m = clamp(1 - Math.abs(l - 0.5) / (0.25 + f / 400), 0, 1);
        break;
      case "skin":
        m = clamp(1 - hueDistance(hue, 25) / (18 + f * 0.2), 0, 1) * clamp((s - 0.1) / 0.1, 0, 1) * clamp((0.7 - s) / 0.15, 0, 1) * clamp((l - 0.15) / 0.1, 0, 1) * clamp((0.9 - l) / 0.1, 0, 1);
        break;
      default:
        m = 0;
    }
    out.data[p] = to255(m * 255);
  }
  return out;
}

/** The colours of the border pixels `border` (a sample of them, at most about 3000): three numbers each. */
function pickBorder(src: Raster, border: readonly number[]): Float64Array {
  const step = Math.max(1, Math.floor(border.length / 3000));
  const n = Math.ceil(border.length / step);
  const pts = new Float64Array(n * 3);
  for (let k = 0; k < n; k++) {
    const i = border[k * step] * 4;
    pts[k * 3] = src.data[i];
    pts[k * 3 + 1] = src.data[i + 1];
    pts[k * 3 + 2] = src.data[i + 2];
  }
  return pts;
}

/** Up to three background colours from the border's colours (k-means, the clusters that hold few pixels dropped), and each point's cluster. */
function backgroundClusters(pts: Float64Array): { centres: number[][]; spread: number } {
  const n = pts.length / 3;
  const at = (k: number): number[] => [pts[k * 3], pts[k * 3 + 1], pts[k * 3 + 2]];
  const dist2 = (a: readonly number[], k: number): number => {
    const dr = a[0] - pts[k * 3];
    const dg = a[1] - pts[k * 3 + 1];
    const db = a[2] - pts[k * 3 + 2];
    return dr * dr + dg * dg + db * db;
  };
  const centres: number[][] = [at(0)];
  while (centres.length < 3) {
    let best = -1;
    let far = -1;
    for (let k = 0; k < n; k++) {
      let dmin = Infinity;
      for (const c of centres) dmin = Math.min(dmin, dist2(c, k));
      if (dmin > far) {
        far = dmin;
        best = k;
      }
    }
    if (far <= 0) break;
    centres.push(at(best));
  }
  const label = new Int32Array(n);
  for (let round = 0; round < 10; round++) {
    for (let k = 0; k < n; k++) {
      let bi = 0;
      let bd = Infinity;
      for (let j = 0; j < centres.length; j++) {
        const d = dist2(centres[j], k);
        if (d < bd) {
          bd = d;
          bi = j;
        }
      }
      label[k] = bi;
    }
    for (let j = 0; j < centres.length; j++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let c = 0;
      for (let k = 0; k < n; k++) {
        if (label[k] !== j) continue;
        sr += pts[k * 3];
        sg += pts[k * 3 + 1];
        sb += pts[k * 3 + 2];
        c++;
      }
      if (c > 0) centres[j] = [sr / c, sg / c, sb / c];
    }
  }
  const counts = centres.map((_, j) => label.reduce((a, l) => a + (l === j ? 1 : 0), 0));
  const kept = centres.filter((_, j) => counts[j] >= Math.max(1, n * 0.05));
  let spread = 0;
  const dists: number[] = [];
  for (let k = 0; k < n; k++) {
    let d = Infinity;
    for (const c of kept.length ? kept : centres) d = Math.min(d, Math.sqrt(dist2(c, k)));
    dists.push(d);
  }
  dists.sort((a, b) => a - b);
  if (dists.length) spread = dists[Math.floor(dists.length * 0.9)];
  return { centres: kept.length ? kept : centres, spread };
}

/**
 * The object in the region (null: the whole picture): the pixels far from the background colours,
 * which are taken from the region's border (2–3 clusters). The largest joined parts are kept (and
 * parts at least a fifth of the largest), holes filled, and the edge softened. Transparent pixels are
 * background. Object Selection and Select Subject use it.
 */
export function objectMask(src: Raster, region: Mask | null): Mask {
  const { width: w, height: h, data } = src;
  if (sizeOk(w, h) && data.length === w * h * 4 && (region === null || region.data.length === w * h)) {
    const out = wasm.call(805, [u8(data), w, h, region ? region.data : null]);
    if (out !== NO_WASM) return maskOf(w, h, out);
  }
  return objectMaskTs(src, region);
}

/** objectMask's TypeScript body. */
export function objectMaskTs(src: Raster, region: Mask | null): Mask {
  const { width: w, height: h, data } = src;
  const n = w * h;
  const inR = new Uint8Array(n);
  for (let p = 0; p < n; p++) inR[p] = region ? (region.data[p] >= 128 ? 1 : 0) : 1;
  const edge: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (!inR[p]) continue;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || !inR[p - 1] || !inR[p + 1] || !inR[p - w] || !inR[p + w]) edge.push(p);
    }
  }
  const out = newMask(w, h);
  if (edge.length === 0) return out;
  const { centres, spread } = backgroundClusters(pickBorder(src, edge));
  const limit = Math.max(30, 2 * spread);
  const fg = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    if (!inR[p] || data[p * 4 + 3] < 128) continue;
    const i = p * 4;
    let dmin = Infinity;
    for (const c of centres) dmin = Math.min(dmin, Math.hypot(data[i] - c[0], data[i + 1] - c[1], data[i + 2] - c[2]));
    if (dmin > limit) fg[p] = 1;
  }
  // joined parts (four ways)
  const comp = new Int32Array(n).fill(-1);
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let p0 = 0; p0 < n; p0++) {
    if (!fg[p0] || comp[p0] >= 0) continue;
    const id = sizes.length;
    let size = 0;
    comp[p0] = id;
    stack.push(p0);
    while (stack.length) {
      const p = stack.pop()!;
      size++;
      const x = p % w;
      const y = (p - x) / w;
      const around = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
      for (const q of around) {
        if (q >= 0 && fg[q] && comp[q] < 0) {
          comp[q] = id;
          stack.push(q);
        }
      }
    }
    sizes.push(size);
  }
  const largest = Math.max(0, ...sizes);
  const kept = new Uint8Array(n);
  for (let p = 0; p < n; p++) if (fg[p] && sizes[comp[p]] >= Math.max(1, largest * 0.2)) kept[p] = 1;
  // holes: what the region's edge can't reach past the object
  const reach = new Uint8Array(n);
  for (const p of edge) {
    if (kept[p] || reach[p]) continue;
    reach[p] = 1;
    stack.push(p);
  }
  while (stack.length) {
    const p = stack.pop()!;
    const x = p % w;
    const y = (p - x) / w;
    const around = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
    for (const q of around) {
      if (q >= 0 && inR[q] && !kept[q] && !reach[q]) {
        reach[q] = 1;
        stack.push(q);
      }
    }
  }
  for (let p = 0; p < n; p++) if (inR[p] && !kept[p] && !reach[p]) kept[p] = 1;
  const solid: Mask = { width: w, height: h, data: Uint8Array.from(kept, (v) => v * 255) };
  const soft = smooth(solid, 1);
  for (let p = 0; p < n; p++) out.data[p] = inR[p] ? soft.data[p] : 0;
  softenEdge(out);
  return out;
}

/** A whole positive size, as the mask builders' module takes it. */
const sizeOk = (w: number, h: number): boolean => Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0;
/** A finite coordinate of at most 1e12, so the module's sort and arithmetic never overflow (anything else is TypeScript's). */
const coordOk = (v: number): boolean => Number.isFinite(v) && Math.abs(v) <= 1e12;

/** The pixel rectangle x0…x1 × y0…y1 (pixel edges, fractional allowed), covered by each pixel's share. */
export function rectMask(w: number, h: number, x0: number, y0: number, x1: number, y1: number): Mask {
  if (sizeOk(w, h) && coordOk(x0) && coordOk(y0) && coordOk(x1) && coordOk(y1)) {
    const out = wasm.call(801, [w, h, x0, y0, x1, y1]);
    if (out !== NO_WASM) return maskOf(w, h, out);
  }
  return rectMaskTs(w, h, x0, y0, x1, y1);
}

/** rectMask's TypeScript body. */
export function rectMaskTs(w: number, h: number, x0: number, y0: number, x1: number, y1: number): Mask {
  const out = newMask(w, h);
  const ov = (a0: number, a1: number, b0: number, b1: number): number => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
  for (let y = 0; y < h; y++) {
    const oy = ov(y, y + 1, y0, y1);
    if (oy <= 0) continue;
    for (let x = 0; x < w; x++) {
      const ox = ov(x, x + 1, x0, x1);
      if (ox > 0) out.data[y * w + x] = to255(ox * oy * 255);
    }
  }
  return out;
}

/**
 * An ellipse inside the box x0…x1 × y0…y1 (pixel units). Anti-aliased, each pixel gets its covered
 * share; otherwise a pixel is in when its middle is.
 */
export function ellipseMask(w: number, h: number, x0: number, y0: number, x1: number, y1: number, antiAlias: boolean): Mask {
  if (sizeOk(w, h) && coordOk(x0) && coordOk(y0) && coordOk(x1) && coordOk(y1)) {
    const out = wasm.call(802, [w, h, x0, y0, x1, y1, antiAlias]);
    if (out !== NO_WASM) return maskOf(w, h, out);
  }
  return ellipseMaskTs(w, h, x0, y0, x1, y1, antiAlias);
}

/** ellipseMask's TypeScript body: the ellipse's points, then polygonMaskTs. */
export function ellipseMaskTs(w: number, h: number, x0: number, y0: number, x1: number, y1: number, antiAlias: boolean): Mask {
  const rx = Math.abs(x1 - x0) / 2;
  const ry = Math.abs(y1 - y0) / 2;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const n = clamp(Math.ceil(2 * Math.PI * Math.max(rx, ry)), 96, 4096);
  const pts: Xy[] = [];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * 2 * Math.PI;
    pts.push({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) });
  }
  return polygonMaskTs(w, h, pts, antiAlias);
}

/**
 * The area inside a closed polygon of pixel points (even-odd, so a crossing hole stays out). Anti-
 * aliased, each pixel's covered share is taken from four sub-rows; otherwise a pixel is in when its
 * middle is.
 */
export function polygonMask(w: number, h: number, pts: readonly Xy[], antiAlias: boolean): Mask {
  if (sizeOk(w, h) && pts.every((p) => coordOk(p.x) && coordOk(p.y))) {
    const flat = new Float64Array(pts.length * 2);
    pts.forEach((p, k) => {
      flat[2 * k] = p.x;
      flat[2 * k + 1] = p.y;
    });
    const out = wasm.call(803, [w, h, flat, antiAlias]);
    if (out !== NO_WASM) return maskOf(w, h, out);
  }
  return polygonMaskTs(w, h, pts, antiAlias);
}

/** polygonMask's TypeScript body. */
export function polygonMaskTs(w: number, h: number, pts: readonly Xy[], antiAlias: boolean): Mask {
  const out = newMask(w, h);
  if (pts.length < 3) return out;
  const sub = antiAlias ? 4 : 1;
  const acc = new Float64Array(w * h);
  const xs: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let s = 0; s < sub; s++) {
      const yy = y + (s + 0.5) / sub;
      xs.length = 0;
      for (let k = 0; k < pts.length; k++) {
        const a = pts[k];
        const b = pts[(k + 1) % pts.length];
        if ((a.y <= yy && b.y > yy) || (b.y <= yy && a.y > yy)) xs.push(a.x + ((yy - a.y) * (b.x - a.x)) / (b.y - a.y));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const xa = xs[k];
        const xb = xs[k + 1];
        if (!antiAlias) {
          for (let x = Math.max(0, Math.ceil(xa - 0.5)); x < w && x + 0.5 < xb; x++) acc[y * w + x] += 1;
        } else {
          for (let x = Math.max(0, Math.floor(xa)); x < w && x < xb; x++) {
            const cover = Math.min(xb, x + 1) - Math.max(xa, x);
            if (cover > 0) acc[y * w + x] += cover;
          }
        }
      }
    }
  }
  for (let p = 0; p < out.data.length; p++) out.data[p] = to255((acc[p] / sub) * 255);
  return out;
}

/** The mask of the box of pixel units x0…x1 × y0…y1 as a rectangle with whole-pixel edges (the marquee's rounding). */
export function wholeRect(w: number, h: number, x0: number, y0: number, x1: number, y1: number): Mask {
  return rectMask(w, h, Math.round(Math.min(x0, x1)), Math.round(Math.min(y0, y1)), Math.round(Math.max(x0, x1)), Math.round(Math.max(y0, y1)));
}

/** Gradient strength of each pixel of `r`: the luma's change across it (central differences). */
export function gradientOf(r: Raster): Float32Array {
  const { width: w, height: h, data } = r;
  if (sizeOk(w, h) && data.length === w * h * 4) {
    const out = wasm.call(810, [u8(data), w, h]);
    if (out !== NO_WASM) return new Float32Array(out as Float32Array);
  }
  return gradientOfTs(r);
}

/** gradientOf's TypeScript body. */
export function gradientOfTs(r: Raster): Float32Array {
  const { width: w, height: h, data } = r;
  const L = new Float32Array(w * h);
  for (let p = 0; p < w * h; p++) L[p] = luma(data[p * 4], data[p * 4 + 1], data[p * 4 + 2]);
  const g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = L[y * w + clamp(x + 1, 0, w - 1)] - L[y * w + clamp(x - 1, 0, w - 1)];
      const gy = L[clamp(y + 1, 0, h - 1) * w + x] - L[clamp(y - 1, 0, h - 1) * w + x];
      g[y * w + x] = Math.hypot(gx, gy);
    }
  }
  return g;
}

/**
 * The pixel within `radius` of (x, y) with the strongest gradient, and that strength; the magnetic
 * lasso snaps its points to it. Pixel centres are returned (x + 0.5).
 */
export function strongestEdge(g: Float32Array, w: number, h: number, x: number, y: number, radius: number): { readonly x: number; readonly y: number; readonly strength: number } {
  const r = Math.max(1, Math.round(radius));
  let best = { x, y, strength: -1 };
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  for (let yy = Math.max(0, cy - r); yy <= Math.min(h - 1, cy + r); yy++) {
    for (let xx = Math.max(0, cx - r); xx <= Math.min(w - 1, cx + r); xx++) {
      if (Math.hypot(xx + 0.5 - x, yy + 0.5 - y) > r) continue;
      const v = g[yy * w + xx];
      if (v > best.strength) best = { x: xx + 0.5, y: yy + 0.5, strength: v };
    }
  }
  return best;
}

/**
 * Quick Selection's dab: the pixels joined to the brush's disc (of `radius` at (cx, cy)) whose colour
 * is near the disc's mean colour, the tolerance from the disc's spread, are added to `mask` (or
 * taken away). Joined pixels stop where the colour changes past the tolerance, so strong edges hold.
 */
export function quickDab(src: Raster, mask: Mask, cx: number, cy: number, radius: number, add: boolean): void {
  const { width: w, height: h, data } = src;
  if (sizeOk(w, h) && data.length === w * h * 4 && mask.data.length === w * h && [cx, cy, radius].every(coordOk)) {
    const out = wasm.call(806, [u8(data), w, h, mask.data, cx, cy, radius, add]);
    if (out !== NO_WASM) {
      mask.data.set(out as Uint8Array);
      return;
    }
  }
  quickDabTs(src, mask, cx, cy, radius, add);
}

/** quickDab's TypeScript body. */
export function quickDabTs(src: Raster, mask: Mask, cx: number, cy: number, radius: number, add: boolean): void {
  const { width: w, height: h, data } = src;
  const r = Math.max(0.5, radius);
  const reach = r * 2.5;
  const x0 = Math.max(0, Math.floor(cx - reach));
  const x1 = Math.min(w - 1, Math.ceil(cx + reach));
  const y0 = Math.max(0, Math.floor(cy - reach));
  const y1 = Math.min(h - 1, Math.ceil(cy + reach));
  if (x1 < x0 || y1 < y0) return;
  let n = 0;
  let sr = 0;
  let sg = 0;
  let sb = 0;
  for (let y = Math.max(y0, Math.floor(cy - r)); y <= Math.min(y1, Math.ceil(cy + r)); y++) {
    for (let x = Math.max(x0, Math.floor(cx - r)); x <= Math.min(x1, Math.ceil(cx + r)); x++) {
      if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > r) continue;
      const i = (y * w + x) * 4;
      sr += data[i];
      sg += data[i + 1];
      sb += data[i + 2];
      n++;
    }
  }
  if (n === 0) return;
  const mr = sr / n;
  const mg = sg / n;
  const mb = sb / n;
  let spread = 0;
  for (let y = Math.max(y0, Math.floor(cy - r)); y <= Math.min(y1, Math.ceil(cy + r)); y++) {
    for (let x = Math.max(x0, Math.floor(cx - r)); x <= Math.min(x1, Math.ceil(cx + r)); x++) {
      if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > r) continue;
      const i = (y * w + x) * 4;
      spread += Math.hypot(data[i] - mr, data[i + 1] - mg, data[i + 2] - mb);
    }
  }
  const tol = clamp(14 + 2 * (spread / n), 14, 70);
  const bw = x1 - x0 + 1;
  const seen = new Uint8Array(bw * (y1 - y0 + 1));
  const like = (p: number): boolean => {
    const i = p * 4;
    return Math.abs(data[i] - mr) <= tol && Math.abs(data[i + 1] - mg) <= tol && Math.abs(data[i + 2] - mb) <= tol;
  };
  const local = (x: number, y: number): number => (y - y0) * bw + (x - x0);
  const stack: number[] = [];
  for (let y = Math.max(y0, Math.floor(cy - r)); y <= Math.min(y1, Math.ceil(cy + r)); y++) {
    for (let x = Math.max(x0, Math.floor(cx - r)); x <= Math.min(x1, Math.ceil(cx + r)); x++) {
      if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > r) continue;
      const p = y * w + x;
      if (like(p) && !seen[local(x, y)]) {
        seen[local(x, y)] = 1;
        stack.push(p);
      }
    }
  }
  if (stack.length === 0) {
    const x = clamp(Math.round(cx), x0, x1);
    const y = clamp(Math.round(cy), y0, y1);
    seen[local(x, y)] = 1;
    stack.push(y * w + x);
  }
  while (stack.length) {
    const p = stack.pop()!;
    mask.data[p] = add ? 255 : 0;
    const x = p % w;
    const y = (p - x) / w;
    const around: [number, number][] = [
      [x - 1, y],
      [x + 1, y],
      [x, y - 1],
      [x, y + 1],
    ];
    for (const [qx, qy] of around) {
      if (qx < x0 || qx > x1 || qy < y0 || qy > y1 || seen[local(qx, qy)]) continue;
      const q = qy * w + qx;
      if (!like(q)) continue;
      seen[local(qx, qy)] = 1;
      stack.push(q);
    }
  }
}

/**
 * One dab of the Selection Brush: a soft round tip of `radius` at (cx, cy) moves each pixel of
 * `mask` toward `value` (255 paints, 0 erases) by the tip's strength there. `hardness` 0–1 is the
 * share of the radius that is full strength.
 */
export function brushDab(mask: Mask, cx: number, cy: number, radius: number, value: number, hardness = 0.6): void {
  const { width: w, height: h } = mask;
  if (sizeOk(w, h) && mask.data.length === w * h && [cx, cy, radius, value].every(coordOk) && Number.isFinite(hardness)) {
    const out = wasm.call(807, [mask.data, w, h, cx, cy, radius, value, hardness]);
    if (out !== NO_WASM) {
      mask.data.set(out as Uint8Array);
      return;
    }
  }
  brushDabTs(mask, cx, cy, radius, value, hardness);
}

/** brushDab's TypeScript body. */
export function brushDabTs(mask: Mask, cx: number, cy: number, radius: number, value: number, hardness = 0.6): void {
  const r = Math.max(0.5, radius);
  const solid = r * clamp(hardness, 0, 1);
  const fall = Math.max(1e-6, r - solid);
  const { width: w, height: h } = mask;
  for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(h - 1, Math.ceil(cy + r)); y++) {
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(w - 1, Math.ceil(cx + r)); x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (d > r) continue;
      const a = d <= solid ? 1 : 1 - (d - solid) / fall;
      const p = y * w + x;
      mask.data[p] = to255(mask.data[p] + (value - mask.data[p]) * a);
    }
  }
}

/** Drops a stroke's held mask when the stroke is collected without end() (BrushStroke's owner is the stroke itself). */
const strokeRegistry = new FinalizationRegistry<number>((key) => {
  wasm.call(816, [key]);
});

/**
 * A brush stroke's mask, held in the module between its dabs (mask.rs, ops 813 to 816): each dab then sends its centre,
 * radius and value, not the whole mask, and mask() reads the held copy back (a copy) for the picture's selection. When
 * no module is in use, or it stops answering mid-stroke, the stroke runs on a TypeScript copy instead: the starting mask
 * and every dab so far are replayed there (brushDabTs), so the answer is the same. end() drops the held mask; so does
 * collecting the stroke without it.
 */
export class BrushStroke {
  private static keys = 0;
  private readonly key: number;
  private readonly start: Mask;
  private readonly dabs: [number, number, number, number, number][] = [];
  private held: boolean;
  private work: Mask | null = null;

  constructor(mask: Mask) {
    this.key = ++BrushStroke.keys;
    this.start = { width: mask.width, height: mask.height, data: mask.data.slice() };
    this.held = wasm.call(813, [this.key, mask.width, mask.height, mask.data]) !== NO_WASM;
    if (this.held) strokeRegistry.register(this, this.key, this);
    else this.work = { width: mask.width, height: mask.height, data: mask.data.slice() };
  }

  /** One dab, as brushDab takes it. */
  dab(cx: number, cy: number, radius: number, value: number, hardness = 0.6): void {
    if (!this.held) {
      brushDabTs(this.work!, cx, cy, radius, value, hardness);
      return;
    }
    this.dabs.push([cx, cy, radius, value, hardness]);
    if (![cx, cy, radius, value].every(coordOk) || !Number.isFinite(hardness)) {
      this.replay();
      return;
    }
    if (wasm.call(814, [this.key, cx, cy, radius, value, hardness]) === NO_WASM) this.replay();
  }

  /** The stroke's mask so far: a copy the caller may keep. */
  mask(): Mask {
    if (this.held) {
      const out = wasm.call(815, [this.key]);
      if (out !== NO_WASM) return { width: this.start.width, height: this.start.height, data: (out as Uint8Array).slice() };
      this.replay();
    }
    const w = this.work!;
    return { width: w.width, height: w.height, data: w.data.slice() };
  }

  /** Ends the stroke: its held mask is dropped. */
  end(): void {
    if (this.held) {
      this.held = false;
      strokeRegistry.unregister(this);
      wasm.call(816, [this.key]);
    }
    this.work = null;
    this.dabs.length = 0;
  }

  /** Moves the stroke to a TypeScript copy: its starting mask with every dab so far, brushDabTs' arithmetic. */
  private replay(): void {
    if (this.held) {
      this.held = false;
      strokeRegistry.unregister(this);
      wasm.call(816, [this.key]);
    }
    const w: Mask = { width: this.start.width, height: this.start.height, data: this.start.data.slice() };
    for (const [cx, cy, r, v, h] of this.dabs) brushDabTs(w, cx, cy, r, v, h);
    this.dabs.length = 0;
    this.work = w;
  }
}

/**
 * Paints `rgb` over `dst` where `coverage` (null: everywhere) says, at `opacity` (0–1) in `mode`.
 * With `preserve`, pixels that are clear in `src` stay clear. In place on `dst`.
 */
export function solidFill(src: Raster, dst: Raster, coverage: Mask | null, rgb: Rgb, opacity: number, mode: BlendMode, preserve: boolean): void {
  const n = dst.width * dst.height;
  const modeIndex = BLEND_MODES.findIndex((m) => m.id === mode);
  if (
    sizeOk(dst.width, dst.height) &&
    dst.data.length === n * 4 &&
    (coverage === null || (coverage.data.length === n && coverage.data instanceof Uint8Array)) &&
    (!preserve || src.data.length === n * 4) &&
    modeIndex >= 0 &&
    mode !== "dissolve" &&
    Number.isFinite(opacity) &&
    [rgb.r, rgb.g, rgb.b].every(Number.isFinite)
  ) {
    const out = wasm.call(808, [preserve ? u8(src.data) : null, u8(dst.data), dst.width, dst.height, coverage ? coverage.data : null, rgb.r, rgb.g, rgb.b, opacity, modeIndex, preserve]);
    if (out !== NO_WASM) {
      dst.data.set(out as Uint8Array);
      return;
    }
  }
  solidFillTs(src, dst, coverage, rgb, opacity, mode, preserve);
}

/** solidFill's TypeScript body. */
export function solidFillTs(src: Raster, dst: Raster, coverage: Mask | null, rgb: Rgb, opacity: number, mode: BlendMode, preserve: boolean): void {
  const n = dst.width * dst.height;
  for (let p = 0; p < n; p++) {
    const cov = coverage ? coverage.data[p] / 255 : 1;
    if (cov <= 0) continue;
    if (preserve && src.data[p * 4 + 3] === 0) continue;
    blendPixel(dst.data, p * 4, rgb.r, rgb.g, rgb.b, cov * clamp(opacity, 0, 1), mode);
  }
}

/**
 * Content-Aware fill of the selection: each selected pixel takes the average of the nearest filled
 * pixels round it, working inward from the edge, plus a little of the texture just outside. With no
 * selection, `src` as it is. A new raster.
 */
export function contentAware(src: Raster, mask: Mask | null): Raster {
  const { width: w, height: h, data } = src;
  if (mask && sizeOk(w, h) && data.length === w * h * 4 && mask.data.length === w * h) {
    const out = wasm.call(809, [u8(data), w, h, mask.data]);
    if (out !== NO_WASM) {
      const dst = cloneRaster(src);
      dst.data.set(out as Uint8Array);
      return dst;
    }
  }
  return contentAwareTs(src, mask);
}

/** contentAware's TypeScript body. */
export function contentAwareTs(src: Raster, mask: Mask | null): Raster {
  const dst = cloneRaster(src);
  if (!mask) return dst;
  const { width: w, height: h } = src;
  const n = w * h;
  const hole = new Uint8Array(n);
  for (let p = 0; p < n; p++) hole[p] = mask.data[p] >= 128 ? 1 : 0;
  const known = new Uint8Array(n);
  for (let p = 0; p < n; p++) known[p] = hole[p] ? 0 : 1;
  const around = (p: number): number[] => {
    const x = p % w;
    const y = (p - x) / w;
    const out: number[] = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if ((dx || dy) && x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h) out.push((y + dy) * w + x + dx);
      }
    }
    return out;
  };
  const queued = new Uint8Array(n);
  const order: number[] = [];
  for (let p = 0; p < n; p++) {
    if (!hole[p]) continue;
    if (around(p).some((q) => known[q])) {
      queued[p] = 1;
      order.push(p);
    }
  }
  for (let head = 0; head < order.length; head++) {
    const p = order[head];
    let r = 0;
    let g = 0;
    let b = 0;
    let c = 0;
    for (const q of around(p)) {
      if (!known[q]) continue;
      r += dst.data[q * 4];
      g += dst.data[q * 4 + 1];
      b += dst.data[q * 4 + 2];
      c++;
    }
    if (c > 0) {
      dst.data[p * 4] = r / c;
      dst.data[p * 4 + 1] = g / c;
      dst.data[p * 4 + 2] = b / c;
    }
    dst.data[p * 4 + 3] = 255;
    known[p] = 1;
    for (const q of around(p)) {
      if (hole[q] && !queued[q] && !known[q]) {
        queued[q] = 1;
        order.push(q);
      }
    }
  }
  // a little texture: each filled pixel takes the detail of a clear pixel a few steps away
  const detail = (q: number, ch: number): number => {
    const x = q % w;
    const y = (q - x) / w;
    let s = 0;
    let c = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        s += src.data[(clamp(y + dy, 0, h - 1) * w + clamp(x + dx, 0, w - 1)) * 4 + ch];
        c++;
      }
    }
    return src.data[q * 4 + ch] - s / c;
  };
  for (const p of order) {
    const hsh = ((Math.imul(p, 2654435761) >>> 0) ^ (p >>> 7)) >>> 0;
    const x = p % w;
    const y = (p - x) / w;
    const qx = clamp(x + (hsh % 13) - 6, 0, w - 1);
    const qy = clamp(y + (((hsh >>> 8) % 13) - 6), 0, h - 1);
    const q = qy * w + qx;
    if (hole[q]) continue;
    for (let ch = 0; ch < 3; ch++) dst.data[p * 4 + ch] = to255(dst.data[p * 4 + ch] + 0.6 * detail(q, ch));
  }
  return dst;
}
