// Shared maths for the Adjustments (adjust/): lookup tables over straight RGBA rasters, colour
// conversions, the soft colour ranges Photoshop's Hue/Saturation, Selective Color and Black & White
// use, and a box blur for the local commands. Pure: no DOM, so adjust.check.ts runs it in node.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "../wasm.ts";
import type { Raster } from "../types.ts";

/** A 256-entry table: a channel value 0–255 in, the value it becomes out. */
export type Lut = Uint8ClampedArray;

/** The bytes of a picture or table as the module takes them (a Uint8Array over the same bytes). */
export function u8(a: Uint8Array | Uint8ClampedArray): Uint8Array {
  return new Uint8Array(a.buffer, a.byteOffset, a.length);
}

/** Holds `v` between `lo` and `hi`. */
export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** A channel value rounded and held in 0–255. */
export function byte(v: number): number {
  return clamp(Math.round(v), 0, 255);
}

/** A table of 256 entries, each made by `f` from its index. */
export function makeLut(f: (x: number) => number): Lut {
  const lut: Lut = new Uint8ClampedArray(256);
  for (let x = 0; x < 256; x++) lut[x] = byte(f(x));
  return lut;
}

/** The identity table. */
export function identityLut(): Lut {
  return makeLut((x) => x);
}

/** `src` into `dst` through one table for every channel (alpha stays as `dst` has it, a copy of `src`). */
export function lutAll(src: Raster, dst: Raster, lut: Lut): void {
  lutRgb(src, dst, lut, lut, lut);
}

/** `src` into `dst` through a table each for red, green and blue. */
export function lutRgb(src: Raster, dst: Raster, r: Lut, g: Lut, b: Lut): void {
  const { width: w, height: h } = src;
  if (
    src.data instanceof Uint8ClampedArray && dst.data instanceof Uint8ClampedArray && r.length === 256 && g.length === 256 && b.length === 256 &&
    Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0 && src.data.length === w * h * 4 && dst.data.length === src.data.length
  ) {
    const out = wasm.call(401, [u8(src.data), u8(dst.data), w, h, u8(r), u8(g), u8(b)]);
    if (out !== NO_WASM) {
      dst.data.set(out as Uint8Array);
      return;
    }
  }
  lutRgbTs(src, dst, r, g, b);
}

/** The TypeScript lutRgb (lutRgb's body, kept for the module's fallback and its check). */
export function lutRgbTs(src: Raster, dst: Raster, r: Lut, g: Lut, b: Lut): void {
  const s = src.data;
  const d = dst.data;
  for (let i = 0; i < s.length; i += 4) {
    d[i] = r[s[i]];
    d[i + 1] = g[s[i + 1]];
    d[i + 2] = b[s[i + 2]];
  }
}

/**
 * Each pixel's red, green and blue through `f`, which gets them (0–255) and writes the three new
 * values into `out`. Alpha stays as `dst` has it.
 */
export function mapRgb(src: Raster, dst: Raster, f: (r: number, g: number, b: number, out: number[]) => void): void {
  const s = src.data;
  const d = dst.data;
  const o = [0, 0, 0];
  for (let i = 0; i < s.length; i += 4) {
    f(s[i], s[i + 1], s[i + 2], o);
    d[i] = byte(o[0]);
    d[i + 1] = byte(o[1]);
    d[i + 2] = byte(o[2]);
  }
}

/** Photoshop's luminosity of a pixel, 0–255 (Rec. 601 weights). */
export function lumaOf(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/** The histogram of one channel of `r`: 0 red, 1 green, 2 blue, 3 luminosity. One call to the module (op 704). */
export function histogramOf(r: Raster, channel: 0 | 1 | 2 | 3): Uint32Array {
  if (r.data.length === r.width * r.height * 4) {
    const bytes = wasm.call(704, [u8(r.data), r.width, r.height, channel]);
    if (bytes !== NO_WASM) return Uint32Array.from(bytes as ArrayLike<number>);
  }
  return histogramOfTs(r, channel);
}

/** histogramOf's TypeScript body. */
export function histogramOfTs(r: Raster, channel: 0 | 1 | 2 | 3): Uint32Array {
  const hist = new Uint32Array(256);
  const s = r.data;
  for (let i = 0; i < s.length; i += 4) {
    const v = channel === 3 ? Math.round(lumaOf(s[i], s[i + 1], s[i + 2])) : s[i + channel];
    hist[clamp(v, 0, 255)]++;
  }
  return hist;
}

/**
 * The value below which `share` of the pixels fall, from a histogram: the lowest level whose
 * count reaches share × total. `fromTop` counts from the bright end instead.
 */
export function percentile(hist: Uint32Array, share: number, fromTop = false): number {
  let total = 0;
  for (let x = 0; x < 256; x++) total += hist[x];
  if (total === 0) return fromTop ? 255 : 0;
  const want = total * share;
  let acc = 0;
  for (let k = 0; k < 256; k++) {
    const x = fromTop ? 255 - k : k;
    acc += hist[x];
    if (acc > want) return x;
  }
  return fromTop ? 0 : 255;
}

/** Hue 0–360 degrees, saturation and lightness 0–1 of a colour. */
export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
    const out = wasm.call(901, [r, g, b]);
    if (out !== NO_WASM) {
      const v = out as Float64Array;
      return [v[0], v[1], v[2]];
    }
  }
  return rgbToHslTs(r, g, b);
}

/** rgbToHsl's TypeScript body. */
export function rgbToHslTs(r: number, g: number, b: number): [number, number, number] {
  const R = r / 255;
  const G = g / 255;
  const B = b / 255;
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === R) h = (G - B) / d + (G < B ? 6 : 0);
  else if (max === G) h = (B - R) / d + 2;
  else h = (R - G) / d + 4;
  return [h * 60, s, l];
}

/** A colour (0–255 each) of hue 0–360 degrees, saturation and lightness 0–1. */
export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (Number.isFinite(h) && Number.isFinite(s) && Number.isFinite(l)) {
    const out = wasm.call(902, [h, s, l]);
    if (out !== NO_WASM) {
      const v = out as Float64Array;
      return [v[0], v[1], v[2]];
    }
  }
  return hslToRgbTs(h, s, l);
}

/** hslToRgb's TypeScript body. */
export function hslToRgbTs(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hk = (((h % 360) + 360) % 360) / 360;
  const part = (t0: number): number => {
    let t = t0;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [part(hk + 1 / 3) * 255, part(hk) * 255, part(hk - 1 / 3) * 255];
}

/** The six colour ranges' names in Photoshop's order: reds, yellows, greens, cyans, blues, magentas. */
export const RANGE_NAMES = ["reds", "yellows", "greens", "cyans", "blues", "magentas"] as const;

/** The hue each range is centred on, in degrees. */
const RANGE_CENTRES = [0, 60, 120, 180, 240, 300];

/**
 * How much of each of the six colour ranges a hue lies in, written into `out` (six numbers). Each
 * range is full within 15° of its centre and fades to nothing at 45°, so the six add up to 1 at
 * every hue, as Photoshop's soft range edges do.
 */
export function rangeWeights(hue: number, out: number[]): void {
  if (Number.isFinite(hue)) {
    const v = wasm.call(903, [hue]);
    if (v !== NO_WASM) {
      const w = v as Float64Array;
      for (let i = 0; i < 6; i++) out[i] = w[i];
      return;
    }
  }
  rangeWeightsTs(hue, out);
}

/** rangeWeights' TypeScript body. */
export function rangeWeightsTs(hue: number, out: number[]): void {
  for (let i = 0; i < 6; i++) {
    let d = Math.abs(hue - RANGE_CENTRES[i]) % 360;
    if (d > 180) d = 360 - d;
    out[i] = d <= 15 ? 1 : d >= 45 ? 0 : (45 - d) / 30;
  }
}

/** How saturated a colour is (HSV, 0–1): how much of the range weights a colour takes. */
export function chromaOf(r: number, g: number, b: number): number {
  if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
    const out = wasm.call(904, [r, g, b]);
    if (out !== NO_WASM) return out as number;
  }
  return chromaOfTs(r, g, b);
}

/** chromaOf's TypeScript body. */
export function chromaOfTs(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return max === 0 ? 0 : (max - min) / max;
}

/** Smooth 0 to 1 between `a` and `b` (Hermite). */
export function smoothstep(a: number, b: number, x: number): number {
  if (Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(x)) {
    const out = wasm.call(905, [a, b, x]);
    if (out !== NO_WASM) return out as number;
  }
  return smoothstepTs(a, b, x);
}

/** smoothstep's TypeScript body. */
export function smoothstepTs(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Blurs `a` (width × height values, row 0 on top) by a box `radius` pixels wide, across and down
 * twice: a close stand-in for a Gaussian blur, in time that doesn't grow with the radius.
 */
export function boxBlur(a: Float32Array, width: number, height: number, radius: number): Float32Array {
  if (Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0 && a.length === width * height && Number.isFinite(radius) && Math.abs(radius) <= 1e6) {
    const out = wasm.call(907, [a, width, height, radius]);
    if (out !== NO_WASM) return new Float32Array(out as Float32Array);
  }
  return boxBlurTs(a, width, height, radius);
}

/** boxBlur's TypeScript body. */
export function boxBlurTs(a: Float32Array, width: number, height: number, radius: number): Float32Array {
  const r = Math.max(0, Math.round(radius));
  const out = new Float32Array(a);
  if (r === 0) return out;
  const tmp = new Float32Array(a.length);
  let cur = out;
  let next = tmp;
  for (let pass = 0; pass < 2; pass++) {
    blurLines(cur, next, width, height, r, true);
    blurLines(next, cur, width, height, r, false);
  }
  return cur;
}

/** One box blur along the rows (`across`) or the columns, edges held at their last value. */
function blurLines(src: Float32Array, dst: Float32Array, width: number, height: number, r: number, across: boolean): void {
  const n = across ? width : height;
  const lines = across ? height : width;
  const step = across ? 1 : width;
  const span = 2 * r + 1;
  for (let line = 0; line < lines; line++) {
    const base = across ? line * width : line;
    const at = (k: number): number => src[base + clamp(k, 0, n - 1) * step];
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += at(k);
    for (let x = 0; x < n; x++) {
      dst[base + x * step] = sum / span;
      sum += at(x + r + 1) - at(x - r);
    }
  }
}

/** Whether a pair of pictures is what the modules take: RGBA bytes of one whole size, the same length. */
export function pixelsOk(src: Raster, dst: Raster): boolean {
  const { width: w, height: h } = src;
  return (
    src.data instanceof Uint8ClampedArray && dst.data instanceof Uint8ClampedArray &&
    Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0 && src.data.length === w * h * 4 && dst.data.length === src.data.length
  );
}

/** Whether every number is finite: the modules take finite parameters, and the TypeScript bodies run the rest. */
export function allFinite(...v: number[]): boolean {
  return v.every((x) => Number.isFinite(x));
}

/** A value noise in 0–1 for pixel `i`, the same each run, for the dithers. */
export function noiseAt(i: number): number {
  if (Number.isFinite(i)) {
    const out = wasm.call(906, [i]);
    if (out !== NO_WASM) return out as number;
  }
  return noiseAtTs(i);
}

/** noiseAt's TypeScript body. */
export function noiseAtTs(i: number): number {
  let x = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}
