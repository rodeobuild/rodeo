// Shared maths for the filters: premultiplied float buffers, separable kernels, box and Gaussian
// blurs with clamped or wrapped edges, bilinear sampling, and deterministic noise. Pure functions
// on typed arrays, no DOM, so the filter families and their node checks use them directly.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "../wasm.ts";
import type { Raster } from "../types.ts";

/** Premultiplied RGBA, four floats per pixel, each 0–255, top row first. */
export type Buf = Float32Array;

/** How a sample outside the picture is found: repeat the edge, wrap round, or be empty (clear). */
export type Edge = "clamp" | "wrap" | "clear";

/** The picture as premultiplied floats (colour times alpha), so clear pixels add nothing to a blur. */
export function toPremul(src: Raster): Buf {
  const s = src.data;
  // one call to the module for the whole picture (rust/src/picture_pass.rs, op 1903), for whole pixels
  if (s.length % 4 === 0) {
    const out = wasm.call(1903, [new Uint8Array(s.buffer, s.byteOffset, s.length)]);
    if (out !== NO_WASM) return out as Buf;
  }
  return toPremulTs(src);
}

/** toPremul's TypeScript body. */
export function toPremulTs(src: Raster): Buf {
  const s = src.data;
  const out = new Float32Array(s.length);
  for (let i = 0; i < s.length; i += 4) {
    const a = s[i + 3] / 255;
    out[i] = s[i] * a;
    out[i + 1] = s[i + 1] * a;
    out[i + 2] = s[i + 2] * a;
    out[i + 3] = s[i + 3];
  }
  return out;
}

/** Writes premultiplied floats back into `dst` as straight colour (clamped to 0–255). */
export function writeStraight(buf: Buf, dst: Raster): void {
  const d = dst.data;
  // one call to the module for the whole picture (rust/src/picture_pass.rs, op 1904), for whole pixels of one size
  if (buf.length === d.length && d.length % 4 === 0) {
    const bytes = wasm.call(1904, [buf]);
    if (bytes !== NO_WASM) {
      d.set(bytes as Uint8Array);
      return;
    }
  }
  writeStraightTs(buf, dst);
}

/** writeStraight's TypeScript body. */
export function writeStraightTs(buf: Buf, dst: Raster): void {
  const d = dst.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = buf[i + 3];
    if (a <= 0) {
      d[i] = 0;
      d[i + 1] = 0;
      d[i + 2] = 0;
      d[i + 3] = 0;
      continue;
    }
    const k = 255 / a;
    d[i] = buf[i] * k;
    d[i + 1] = buf[i + 1] * k;
    d[i + 2] = buf[i + 2] * k;
    d[i + 3] = a;
  }
}

/** Straight colour of a premultiplied buffer, as a new picture. */
export function fromPremul(buf: Buf, w: number, h: number): Raster {
  const dst = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  writeStraight(buf, dst);
  return dst;
}

/** Clamps `v` to 0–255. */
export function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/** An integer in [lo, hi]. */
export function clampInt(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** A number setting read from the dialog's values. */
export function num(v: Readonly<Record<string, unknown>>, id: string): number {
  return Number(v[id]);
}

/** A choice setting read from the dialog's values: its id, e.g. "around-center". */
export function pick(v: Readonly<Record<string, unknown>>, id: string): string {
  return String(v[id]);
}

/** A checkbox setting read from the dialog's values. */
export function flag(v: Readonly<Record<string, unknown>>, id: string): boolean {
  return v[id] === true;
}

/**
 * One box pass along lines of `n` pixels: pixel k of line L is at float `L·lineStride + k·step`, and
 * each output is the average of the 2r+1 pixels centred on it, edges repeated. All four channels run together.
 */
function boxPass(src: Buf, dst: Buf, n: number, lines: number, lineStride: number, step: number, r: number): void {
  const add = new Int32Array(n);
  const rem = new Int32Array(n);
  for (let x = 0; x < n; x++) {
    add[x] = clampInt(x + r + 1, 0, n - 1) * step;
    rem[x] = clampInt(x - r, 0, n - 1) * step;
  }
  const inv = 1 / (2 * r + 1);
  for (let L = 0; L < lines; L++) {
    const base = L * lineStride;
    let a0 = 0;
    let a1 = 0;
    let a2 = 0;
    let a3 = 0;
    for (let i = -r; i <= r; i++) {
      const o = base + clampInt(i, 0, n - 1) * step;
      a0 += src[o];
      a1 += src[o + 1];
      a2 += src[o + 2];
      a3 += src[o + 3];
    }
    for (let x = 0; x < n; x++) {
      const o = base + x * step;
      dst[o] = a0 * inv;
      dst[o + 1] = a1 * inv;
      dst[o + 2] = a2 * inv;
      dst[o + 3] = a3 * inv;
      const ad = base + add[x];
      const rm = base + rem[x];
      a0 += src[ad] - src[rm];
      a1 += src[ad + 1] - src[rm + 1];
      a2 += src[ad + 2] - src[rm + 2];
      a3 += src[ad + 3] - src[rm + 3];
    }
  }
}

/** A buffer the module takes: a Float32Array of exactly w × h pixels, both whole and positive. */
function wholeBuffer(buf: Buf, w: number, h: number): boolean {
  return buf instanceof Float32Array && Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0 && buf.length === w * h * 4;
}

/** A box blur of premultiplied `buf` with a window of `2·rx+1` by `2·ry+1` pixels (edges repeated). */
export function boxBlur(buf: Buf, w: number, h: number, rx: number, ry: number): Buf {
  if (wholeBuffer(buf, w, h)) {
    const out = wasm.call(2, [buf, w, h, rx, ry]);
    if (out !== NO_WASM) return out as Buf;
  }
  return boxBlurTs(buf, w, h, rx, ry);
}

/** The TypeScript box blur (boxBlur's body, kept for the module's fallback and its check). */
export function boxBlurTs(buf: Buf, w: number, h: number, rx: number, ry: number): Buf {
  const tmp = new Float32Array(buf.length);
  const out = new Float32Array(buf.length);
  boxPass(buf, tmp, w, h, w * 4, 4, rx);
  boxPass(tmp, out, h, w, 4, w * 4, ry);
  return out;
}

/** Box sizes whose three passes approximate a Gaussian of `sigma` (the usual successive-box method). */
export function boxRadii(sigma: number): number[] {
  const n = 3;
  const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const mIdeal = (12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4);
  const m = Math.round(mIdeal);
  const radii: number[] = [];
  for (let i = 0; i < n; i++) radii.push(Math.max(0, ((i < m ? wl : wu) - 1) / 2));
  return radii;
}

/** A Gaussian blur of premultiplied `buf` with standard deviation `sigma` pixels (three box passes). */
export function gaussianBlur(buf: Buf, w: number, h: number, sigma: number): Buf {
  if (wholeBuffer(buf, w, h)) {
    const out = wasm.call(1, [buf, w, h, sigma]);
    if (out !== NO_WASM) return out as Buf;
  }
  return gaussianBlurTs(buf, w, h, sigma);
}

/** The TypeScript Gaussian blur (gaussianBlur's body, kept for the module's fallback and its check). */
export function gaussianBlurTs(buf: Buf, w: number, h: number, sigma: number): Buf {
  if (sigma <= 0) return new Float32Array(buf);
  let cur = buf;
  for (const r of boxRadii(sigma)) cur = boxBlurTs(cur, w, h, r, r);
  return cur;
}

/** A symmetric separable kernel (odd length, weights summing to 1) applied to premultiplied `buf`. */
export function convolveSeparable(buf: Buf, w: number, h: number, k: readonly number[]): Buf {
  if (wholeBuffer(buf, w, h)) {
    const out = wasm.call(3, [buf, w, h, k]);
    if (out !== NO_WASM) return out as Buf;
  }
  return convolveSeparableTs(buf, w, h, k);
}

/** The TypeScript separable convolution (convolveSeparable's body, kept for the fallback and the check). */
export function convolveSeparableTs(buf: Buf, w: number, h: number, k: readonly number[]): Buf {
  const r = (k.length - 1) / 2;
  const tmp = new Float32Array(buf.length);
  const out = new Float32Array(buf.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 4; c++) {
        let s = 0;
        for (let i = -r; i <= r; i++) s += k[i + r] * buf[(y * w + clampInt(x + i, 0, w - 1)) * 4 + c];
        tmp[(y * w + x) * 4 + c] = s;
      }
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 4; c++) {
        let s = 0;
        for (let i = -r; i <= r; i++) s += k[i + r] * tmp[(clampInt(y + i, 0, h - 1) * w + x) * 4 + c];
        out[(y * w + x) * 4 + c] = s;
      }
    }
  }
  return out;
}

/** A 3×3 kernel (row-major, nine weights) divided by `div`, applied to premultiplied `buf` with edges repeated. */
export function convolve3x3(buf: Buf, w: number, h: number, k: readonly number[], div: number): Buf {
  if (wholeBuffer(buf, w, h)) {
    const out = wasm.call(4, [buf, w, h, k, div]);
    if (out !== NO_WASM) return out as Buf;
  }
  return convolve3x3Ts(buf, w, h, k, div);
}

/** The TypeScript 3 × 3 convolution (convolve3x3's body, kept for the fallback and the check). */
export function convolve3x3Ts(buf: Buf, w: number, h: number, k: readonly number[], div: number): Buf {
  const out = new Float32Array(buf.length);
  const inv = 1 / div;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 4; c++) {
        let s = 0;
        for (let j = -1; j <= 1; j++) {
          const row = clampInt(y + j, 0, h - 1) * w;
          for (let i = -1; i <= 1; i++) s += k[(j + 1) * 3 + i + 1] * buf[(row + clampInt(x + i, 0, w - 1)) * 4 + c];
        }
        out[(y * w + x) * 4 + c] = s * inv;
      }
    }
  }
  return out;
}

/**
 * Samples premultiplied `buf` at a fractional pixel position, bilinearly, into `out` at `o` (four floats).
 * Returns false when the position is outside and `edge` is "clear" (then nothing is written).
 */
export function sampleInto(buf: Buf, w: number, h: number, x: number, y: number, edge: Edge, out: Float32Array, o: number): boolean {
  if (edge === "clear" && (x < 0 || y < 0 || x > w - 1 || y > h - 1)) return false;
  const fx0 = Math.floor(x);
  const fy0 = Math.floor(y);
  const tx = x - fx0;
  const ty = y - fy0;
  const xa = wrapOrClamp(fx0, w, edge);
  const xb = wrapOrClamp(fx0 + 1, w, edge);
  const ya = wrapOrClamp(fy0, h, edge);
  const yb = wrapOrClamp(fy0 + 1, h, edge);
  const i00 = (ya * w + xa) * 4;
  const i10 = (ya * w + xb) * 4;
  const i01 = (yb * w + xa) * 4;
  const i11 = (yb * w + xb) * 4;
  for (let c = 0; c < 4; c++) {
    const top = buf[i00 + c] + (buf[i10 + c] - buf[i00 + c]) * tx;
    const bot = buf[i01 + c] + (buf[i11 + c] - buf[i01 + c]) * tx;
    out[o + c] = top + (bot - top) * ty;
  }
  return true;
}

function wrapOrClamp(i: number, n: number, edge: Edge): number {
  if (edge === "wrap") return ((i % n) + n) % n;
  return clampInt(i, 0, n - 1);
}

/** A deterministic pseudo-random number in [0, 1) from a pixel position and a seed (the same every time). */
export function hash01(x: number, y: number, seed: number): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** A standard normal random number from a pixel position and a seed (Box–Muller over two hashes). */
export function gauss01(x: number, y: number, seed: number): number {
  const u1 = Math.max(1e-9, hash01(x, y, seed));
  const u2 = hash01(x, y, seed + 101);
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/** A seeded random generator (mulberry32): call it for numbers in [0, 1). */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth value noise in about [-1, 1] at a point, from lattice values hashed from `seed`. */
export function valueNoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const v = (a: number, b: number): number => hash01(a, b, seed) * 2 - 1;
  const top = v(ix, iy) + (v(ix + 1, iy) - v(ix, iy)) * sx;
  const bot = v(ix, iy + 1) + (v(ix + 1, iy + 1) - v(ix, iy + 1)) * sx;
  return top + (bot - top) * sy;
}

/** Fractal (summed octaves) value noise, about [-1, 1]. */
export function fbm(x: number, y: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let fx = x;
  let fy = y;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise(fx, fy, seed + o * 17);
    norm += amp;
    amp *= 0.5;
    fx *= 2;
    fy *= 2;
  }
  return sum / norm;
}

/** The luma (0–255) of a straight pixel at float index `i` in `d`. */
export function lumaAt(d: Uint8ClampedArray, i: number): number {
  return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
}
