// The Noise menu's whole-picture passes: the median, Despeckle, Dust & Scratches, Add Noise and Reduce Noise. Each pass
// is one call to the module (rust/src/filters_noise.rs, module 31, ops 3101 to 3105) when the picture and the
// destination are the same size and whole pixels; the TypeScript bodies are the fallback and the check's reference.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "../wasm.ts";
import type { Raster } from "../types.ts";
import { clamp255, gauss01, hash01 } from "./convolve.ts";

/** Whether a pass can go to the module: the destination has the picture's bytes, and both are whole pixels. */
function routable(src: Raster, dst: Raster): boolean {
  const s = src.data;
  return s.length > 0 && s.length % 4 === 0 && dst.data.length === s.length;
}

/** The picture's bytes as a Uint8Array view (what the module takes). */
function u8(d: Uint8ClampedArray): Uint8Array {
  return new Uint8Array(d.buffer, d.byteOffset, d.length);
}

/** The median of each channel (alpha too) over the (2r+1)² square round every pixel, edges repeated, as a new array of
 * the picture's size. A sliding histogram per channel moves the median by steps. */
export function medianPicture(src: Raster, r: number): Uint8ClampedArray {
  if (src.width * src.height > 0 && src.data.length % 4 === 0) {
    // one call to the module (op 3101)
    const out = wasm.call(3101, [u8(src.data), src.width, src.height, r]);
    if (out !== NO_WASM) return new Uint8ClampedArray(out as Uint8Array);
  }
  return medianPictureTs(src, r);
}

/** medianPicture's TypeScript body. */
export function medianPictureTs(src: Raster, r: number): Uint8ClampedArray {
  const w = src.width;
  const h = src.height;
  const s = src.data;
  const out = new Uint8ClampedArray(s.length);
  const count = (2 * r + 1) * (2 * r + 1);
  const rank = (count - 1) / 2;
  const hist = new Int32Array(256 * 4);
  const m = new Int32Array(4);
  const below = new Int32Array(4);
  const rebalance = (c: number): void => {
    const base = c * 256;
    while (m[c] < 255 && below[c] + hist[base + m[c]] <= rank) {
      below[c] += hist[base + m[c]];
      m[c]++;
    }
    while (below[c] > rank) {
      m[c]--;
      below[c] -= hist[base + m[c]];
    }
  };
  const change = (col: number, y: number, delta: number): void => {
    for (let i = -r; i <= r; i++) {
      const row = Math.min(h - 1, Math.max(0, y + i));
      const p = (row * w + col) * 4;
      for (let c = 0; c < 4; c++) {
        const v = s[p + c];
        hist[c * 256 + v] += delta;
        if (v < m[c]) below[c] += delta;
      }
    }
  };
  for (let y = 0; y < h; y++) {
    hist.fill(0);
    m.fill(0);
    below.fill(0);
    for (let j = -r; j <= r; j++) change(Math.min(w - 1, Math.max(0, j)), y, 1);
    for (let c = 0; c < 4; c++) rebalance(c);
    for (let x = 0; x < w; x++) {
      if (x > 0) {
        change(Math.max(0, x - 1 - r), y, -1);
        change(Math.min(w - 1, x + r), y, 1);
        for (let c = 0; c < 4; c++) rebalance(c);
      }
      const o = (y * w + x) * 4;
      for (let c = 0; c < 4; c++) out[o + c] = m[c];
    }
  }
  return out;
}

/** Despeckle: a speck (a pixel far from its 3×3 median) takes the median; the rest are kept, so edges stay. */
export function despeckle(src: Raster, dst: Raster): void {
  if (routable(src, dst)) {
    // one call to the module (op 3102): the destination's bytes, then the picture's
    const out = wasm.call(3102, [u8(dst.data), u8(src.data), src.width, src.height]);
    if (out !== NO_WASM) {
      dst.data.set(out as Uint8Array);
      return;
    }
  }
  despeckleTs(src, dst);
}

/** despeckle's TypeScript body. */
export function despeckleTs(src: Raster, dst: Raster): void {
  const med = medianPictureTs(src, 1);
  const s = src.data;
  const d = dst.data;
  for (let i = 0; i < s.length; i += 4) {
    const diff = Math.max(Math.abs(s[i] - med[i]), Math.abs(s[i + 1] - med[i + 1]), Math.abs(s[i + 2] - med[i + 2]));
    if (diff <= 40) continue;
    d[i] = med[i];
    d[i + 1] = med[i + 1];
    d[i + 2] = med[i + 2];
  }
}

/** Dust & Scratches: a pixel that differs from its median by more than the threshold takes the median. */
export function dustPicture(src: Raster, dst: Raster, r: number, threshold: number): void {
  if (routable(src, dst)) {
    // one call to the module (op 3103)
    const out = wasm.call(3103, [u8(dst.data), u8(src.data), src.width, src.height, r, threshold]);
    if (out !== NO_WASM) {
      dst.data.set(out as Uint8Array);
      return;
    }
  }
  dustPictureTs(src, dst, r, threshold);
}

/** dustPicture's TypeScript body. */
export function dustPictureTs(src: Raster, dst: Raster, r: number, t: number): void {
  const med = medianPictureTs(src, r);
  const s = src.data;
  const d = dst.data;
  for (let i = 0; i < s.length; i += 4) {
    const hit = Math.max(Math.abs(s[i] - med[i]), Math.abs(s[i + 1] - med[i + 1]), Math.abs(s[i + 2] - med[i + 2])) > t;
    if (!hit) continue;
    d[i] = med[i];
    d[i + 1] = med[i + 1];
    d[i + 2] = med[i + 2];
  }
}

/** Add Noise: random grey or colour specks of `amountPct` percent, uniform or Gaussian, one shared when `mono`. */
export function addNoisePass(src: Raster, dst: Raster, amountPct: number, gaussian: boolean, mono: boolean): void {
  if (routable(src, dst)) {
    // one call to the module (op 3104)
    const out = wasm.call(3104, [u8(dst.data), u8(src.data), src.width, src.height, amountPct, gaussian ? 1 : 0, mono ? 1 : 0]);
    if (out !== NO_WASM) {
      dst.data.set(out as Uint8Array);
      return;
    }
  }
  addNoiseTs(src, dst, amountPct, gaussian, mono);
}

/** addNoisePass's TypeScript body. */
export function addNoiseTs(src: Raster, dst: Raster, amountPct: number, gaussian: boolean, mono: boolean): void {
  const w = src.width;
  const amp = (amountPct / 100) * 255;
  const s = src.data;
  const d = dst.data;
  const draw = (x: number, y: number, c: number): number => {
    if (gaussian) return gauss01(x, y, 7 + c * 1009) * amp * 0.5;
    return (hash01(x, y, 7 + c * 1009) * 2 - 1) * amp;
  };
  for (let i = 0; i < s.length; i += 4) {
    const x = (i / 4) % w;
    const y = Math.floor(i / 4 / w);
    const shared = mono ? draw(x, y, 0) : 0;
    for (let c = 0; c < 3; c++) {
      const n = mono ? shared : draw(x, y, c);
      d[i + c] = clamp255(s[i + c] + n);
    }
  }
}

/**
 * Reduce Noise: edge-aware smoothing of the brightness and of the colour noise (`strength`, `preserve`, `colour`, all
 * in the dialog's units), then a little sharpening back (`sharpen`).
 */
export function reduceNoisePass(src: Raster, dst: Raster, strength: number, preserve: number, colour: number, sharpen: number): void {
  if (routable(src, dst)) {
    // one call to the module (op 3105)
    const out = wasm.call(3105, [u8(dst.data), u8(src.data), src.width, src.height, strength, preserve, colour, sharpen]);
    if (out !== NO_WASM) {
      dst.data.set(out as Uint8Array);
      return;
    }
  }
  reduceNoiseTs(src, dst, strength, preserve, colour, sharpen);
}

/** reduceNoisePass's TypeScript body. */
export function reduceNoiseTs(src: Raster, dst: Raster, strength: number, preserve: number, colour: number, sharpen: number): void {
  const w = src.width;
  const h = src.height;
  const s = src.data;
  const n = w * h;
  const Y = new Float32Array(n);
  const Cb = new Float32Array(n);
  const Cr = new Float32Array(n);
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    const r = s[i];
    const g = s[i + 1];
    const b = s[i + 2];
    Y[p] = 0.299 * r + 0.587 * g + 0.114 * b;
    Cb[p] = -0.1687 * r - 0.3313 * g + 0.5 * b;
    Cr[p] = 0.5 * r - 0.4187 * g - 0.0813 * b;
  }
  const keep = 1 - preserve / 200;
  const colourAmt = colour / 100;
  const sharpenAmt = sharpen / 100;
  // brightness: a 5×5 bilateral (weights fall with brightness difference, so edges keep)
  const sigmaR = 2 + strength * 4;
  const Ys = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = y * w + x;
      let acc = 0;
      let wsum = 0;
      for (let j = -2; j <= 2; j++) {
        const yy = Math.min(h - 1, Math.max(0, y + j));
        for (let i = -2; i <= 2; i++) {
          const xx = Math.min(w - 1, Math.max(0, x + i));
          const q = yy * w + xx;
          const dy = Y[q] - Y[c];
          const wt = Math.exp(-(dy * dy) / (2 * sigmaR * sigmaR)) * Math.exp(-(i * i + j * j) / 8);
          acc += Y[q] * wt;
          wsum += wt;
        }
      }
      Ys[c] = acc / wsum;
    }
  }
  // chroma: a 3×3 average, mixed in by Reduce Color Noise
  const boxed = (arr: Float32Array, x: number, y: number): number => {
    let acc = 0;
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) acc += arr[Math.min(h - 1, Math.max(0, y + j)) * w + Math.min(w - 1, Math.max(0, x + i))];
    }
    return acc / 9;
  };
  const Ybase = new Float32Array(n);
  const Ysharp = new Float32Array(n);
  const mixY = (strength / 10) * keep;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = y * w + x;
      Ybase[c] = Y[c] + mixY * (Ys[c] - Y[c]);
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = y * w + x;
      const detail = Ybase[c] - boxed(Ybase, x, y);
      Ysharp[c] = Ybase[c] + sharpenAmt * detail;
    }
  }
  const d = dst.data;
  for (let p = 0; p < n; p++) {
    const x = p % w;
    const y = Math.floor(p / w);
    const cb = Cb[p] + colourAmt * (boxed(Cb, x, y) - Cb[p]);
    const cr = Cr[p] + colourAmt * (boxed(Cr, x, y) - Cr[p]);
    const yy = Ysharp[p];
    const i = p * 4;
    d[i] = clamp255(yy + 1.402 * cr);
    d[i + 1] = clamp255(yy - 0.344136 * cb - 0.714136 * cr);
    d[i + 2] = clamp255(yy + 1.772 * cb);
  }
}
