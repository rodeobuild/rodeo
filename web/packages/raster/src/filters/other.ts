// The Other menu's whole-picture passes: Custom, High Pass (its blur is convolve.ts's, routed to the module already),
// HSB/HSL, Maximum and Minimum, and Offset. Each pass is one call to the module (rust/src/filters_other.rs, module 35,
// ops 3501 to 3505) when the picture and the destination are the same size and whole pixels; the TypeScript bodies are
// the fallback and the check's reference.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "../wasm.ts";
import type { Raster } from "../types.ts";
import { clamp255, clampInt, fromPremul, gaussianBlur, toPremul } from "./convolve.ts";

/** Whether a pass can go to the module: the destination has the picture's bytes, and both are whole pixels. */
function routable(src: Raster, dst: Raster): boolean {
  const s = src.data;
  return s.length > 0 && s.length % 4 === 0 && dst.data.length === s.length;
}

/** The picture's bytes as a Uint8Array view (what the module takes). */
function u8(d: Uint8ClampedArray): Uint8Array {
  return new Uint8Array(d.buffer, d.byteOffset, d.length);
}

/** Writes the module's answer into dst and returns true, or false when the module did not answer. */
function take(out: unknown, dst: Raster): boolean {
  if (out === NO_WASM) return false;
  dst.data.set(out as Uint8Array);
  return true;
}

/** Custom: a 5 × 5 convolution with `grid` (25 weights, row by row), divided by `scale` and then offset. */
export function customPass(src: Raster, dst: Raster, grid: readonly number[], scale: number, offset: number): void {
  if (routable(src, dst) && grid.length === 25 && take(wasm.call(3501, [u8(src.data), src.width, src.height, grid.slice(), scale, offset]), dst)) return;
  customTs(src, dst, grid, scale, offset);
}

/** customPass's TypeScript body. */
export function customTs(src: Raster, dst: Raster, grid: readonly number[], scale: number, offset: number): void {
  const w = src.width;
  const h = src.height;
  const s = src.data;
  const d = dst.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        let acc = 0;
        for (let j = -2; j <= 2; j++) {
          const row = clampInt(y + j, 0, h - 1) * w;
          for (let i = -2; i <= 2; i++) acc += grid[(j + 2) * 5 + i + 2] * s[(row + clampInt(x + i, 0, w - 1)) * 4 + c];
        }
        d[p + c] = clamp255(acc / scale + offset);
      }
      d[p + 3] = s[p + 3];
    }
  }
}

/** High Pass: the detail only, on mid grey (the picture minus its Gaussian blur of `radius`, plus 128). */
export function highPassPass(src: Raster, dst: Raster, radius: number): void {
  const w = src.width;
  const h = src.height;
  // the blur is the Gaussian filter's own (routed in convolve.ts), then one call for the combination
  const blur = fromPremul(gaussianBlur(toPremul(src), w, h, radius), w, h).data;
  if (routable(src, dst) && blur.length === src.data.length && take(wasm.call(3502, [u8(src.data), w, h, u8(blur)]), dst)) return;
  highPassTs(src, dst, blur);
}

/** highPassPass's TypeScript combination of the picture and its blur. */
export function highPassTs(src: Raster, dst: Raster, blur: Uint8ClampedArray): void {
  const s = src.data;
  const d = dst.data;
  for (let i = 0; i < s.length; i += 4) {
    for (let c = 0; c < 3; c++) d[i + c] = clamp255(128 + s[i + c] - blur[i + c]);
    d[i + 3] = s[i + 3];
  }
}

/** HSB/HSL: the picture's hue, saturation and brightness (or lightness, `hsl`) put into its red, green and blue. */
export function hsbPass(src: Raster, dst: Raster, hsl: boolean): void {
  if (routable(src, dst) && take(wasm.call(3503, [u8(src.data), src.width, src.height, hsl ? 1 : 0]), dst)) return;
  hsbTs(src, dst, hsl);
}

/** hsbPass's TypeScript body. */
export function hsbTs(src: Raster, dst: Raster, hsl: boolean): void {
  const s = src.data;
  const d = dst.data;
  for (let i = 0; i < s.length; i += 4) {
    const r = s[i] / 255;
    const g = s[i + 1] / 255;
    const b = s[i + 2] / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;
    let hue = 0;
    if (delta > 0) {
      if (max === r) hue = ((g - b) / delta) % 6;
      else if (max === g) hue = (b - r) / delta + 2;
      else hue = (r - g) / delta + 4;
      hue *= 60;
      if (hue < 0) hue += 360;
    }
    const light = (max + min) / 2;
    let sat: number;
    if (hsl) sat = delta === 0 ? 0 : delta / (1 - Math.abs(2 * light - 1));
    else sat = max === 0 ? 0 : delta / max;
    const third = hsl ? light : max;
    d[i] = (hue / 360) * 255;
    d[i + 1] = sat * 255;
    d[i + 2] = third * 255;
    d[i + 3] = s[i + 3];
  }
}

/** Maximum (`isMax`) or Minimum over a square or round neighbourhood of radius `r`, per channel. */
export function morphPass(src: Raster, dst: Raster, r: number, isMax: boolean, round: boolean): void {
  if (routable(src, dst) && take(wasm.call(3504, [u8(src.data), src.width, src.height, r, isMax ? 1 : 0, round ? 1 : 0]), dst)) return;
  morphTs(src, dst, r, isMax, round);
}

/** One van Herk pass: the max (or min) of every window of k = 2r + 1 values in `a`, k odd, edges repeated. */
function slidingExtreme(a: Float32Array, n: number, r: number, isMax: boolean): Float32Array {
  const k = 2 * r + 1;
  const N = n + 2 * r;
  const P = new Float32Array(N);
  for (let i = 0; i < N; i++) P[i] = a[clampInt(i - r, 0, n - 1)];
  const op = isMax ? Math.max : Math.min;
  const g = new Float32Array(N);
  const hh = new Float32Array(N);
  for (let i = 0; i < N; i++) g[i] = i % k === 0 ? P[i] : op(g[i - 1], P[i]);
  for (let i = N - 1; i >= 0; i--) hh[i] = i % k === k - 1 || i === N - 1 ? P[i] : op(hh[i + 1], P[i]);
  const out = new Float32Array(n);
  for (let j = 0; j < n; j++) out[j] = op(hh[j], g[j + k - 1]);
  return out;
}

/** morphPass's TypeScript body. Cost does not grow with the radius for square shapes; round shapes run one pass per row. */
export function morphTs(src: Raster, dst: Raster, r: number, isMax: boolean, round: boolean): void {
  const w = src.width;
  const h = src.height;
  const s = src.data;
  const d = dst.data;
  const op = isMax ? Math.max : Math.min;
  for (let c = 0; c < 4; c++) {
    const plane = new Float32Array(w * h);
    for (let p = 0; p < w * h; p++) plane[p] = s[p * 4 + c];
    const out = new Float32Array(w * h);
    if (!round) {
      const rows = new Float32Array(w * h);
      for (let y = 0; y < h; y++) rows.set(slidingExtreme(plane.subarray(y * w, y * w + w), w, r, isMax), y * w);
      for (let x = 0; x < w; x++) {
        const col = new Float32Array(h);
        for (let y = 0; y < h; y++) col[y] = rows[y * w + x];
        const e = slidingExtreme(col, h, r, isMax);
        for (let y = 0; y < h; y++) out[y * w + x] = e[y];
      }
    } else {
      out.fill(isMax ? -Infinity : Infinity);
      for (let dy = -r; dy <= r; dy++) {
        const half = Math.floor(Math.sqrt(r * r - dy * dy));
        const H = new Float32Array(w * h);
        for (let y = 0; y < h; y++) H.set(slidingExtreme(plane.subarray(y * w, y * w + w), w, half, isMax), y * w);
        for (let y = 0; y < h; y++) {
          const yy = clampInt(y + dy, 0, h - 1);
          for (let x = 0; x < w; x++) out[y * w + x] = op(out[y * w + x], H[yy * w + x]);
        }
      }
    }
    for (let p = 0; p < w * h; p++) d[p * 4 + c] = out[p];
  }
}

/** Offset modes: 0 Set to Transparent, 1 Repeat Edge Pixels, 2 Wrap Around. `dx` and `dy` are whole pixels. */
export function offsetPass(src: Raster, dst: Raster, dx: number, dy: number, mode: number): void {
  if (routable(src, dst) && take(wasm.call(3505, [u8(src.data), src.width, src.height, dx, dy, mode]), dst)) return;
  offsetTs(src, dst, dx, dy, mode);
}

/** offsetPass's TypeScript body. */
export function offsetTs(src: Raster, dst: Raster, dx: number, dy: number, mode: number): void {
  const w = src.width;
  const h = src.height;
  const s = src.data;
  const d = dst.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sx = x - dx;
      let sy = y - dy;
      const p = (y * w + x) * 4;
      if (mode === 2) {
        sx = ((sx % w) + w) % w;
        sy = ((sy % h) + h) % h;
      } else if (mode === 1) {
        sx = clampInt(sx, 0, w - 1);
        sy = clampInt(sy, 0, h - 1);
      } else if (sx < 0 || sy < 0 || sx >= w || sy >= h) {
        d[p] = 0;
        d[p + 1] = 0;
        d[p + 2] = 0;
        d[p + 3] = 0;
        continue;
      }
      const q = (sy * w + sx) * 4;
      d[p] = s[q];
      d[p + 1] = s[q + 1];
      d[p + 2] = s[q + 2];
      d[p + 3] = s[q + 3];
    }
  }
}
