// The Blur menu's pixel loops (the blurs and convolutions are in convolve.ts): Average, Motion Blur, Radial Blur, and the
// edge-aware blur behind Smart Blur and Surface Blur, with Smart Blur's Edge Only and Overlay Edge. Each whole-picture
// pass is one call to the module (rust/src/filters_blur.rs, module 30, ops 3001 to 3005) when the picture and the
// destination are the same size and whole pixels; the TypeScript bodies are the fallback and the check's reference.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "../wasm.ts";
import type { Raster } from "../types.ts";
import { sampleInto, toPremul, writeStraight, clampInt, type Buf } from "./convolve.ts";

/** Whether a pass can go to the module: the destination has the picture's bytes, and both are whole pixels. */
function routable(src: Raster, dst: Raster): boolean {
  const s = src.data;
  return s.length % 4 === 0 && dst.data.length === s.length && s.length > 0;
}

/** The picture's bytes as a Uint8Array view (what the module takes). */
function u8(d: Uint8ClampedArray): Uint8Array {
  return new Uint8Array(d.buffer, d.byteOffset, d.length);
}

/** Average: every pixel takes the picture's mean colour (and its mean opacity). */
export function averageFill(src: Raster, dst: Raster): void {
  if (src.width * src.height === 0) return;
  // one call to the module for the whole picture (op 3001)
  if (routable(src, dst)) {
    const out = wasm.call(3001, [u8(src.data), src.width, src.height]);
    if (out !== NO_WASM) {
      dst.data.set(out as Uint8Array);
      return;
    }
  }
  averageFillTs(src, dst);
}

/** averageFill's TypeScript body. */
export function averageFillTs(src: Raster, dst: Raster): void {
  const n = src.width * src.height;
  if (n === 0) return;
  const s = src.data;
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  for (let i = 0; i < s.length; i += 4) {
    const al = s[i + 3] / 255;
    r += s[i] * al;
    g += s[i + 1] * al;
    b += s[i + 2] * al;
    a += s[i + 3];
  }
  const ma = a / n;
  const d = dst.data;
  const k = ma > 0 ? 255 / ma : 0;
  const cr = Math.min(255, (r / n) * k);
  const cg = Math.min(255, (g / n) * k);
  const cb = Math.min(255, (b / n) * k);
  for (let i = 0; i < d.length; i += 4) {
    d[i] = cr;
    d[i + 1] = cg;
    d[i + 2] = cb;
    d[i + 3] = ma;
  }
}

/** The sample count of a blur along a path: enough for `length` pixels, capped for speed. */
function samplesFor(length: number, cap: number): number {
  return Math.max(2, Math.min(Math.ceil(length), cap));
}

/** Motion Blur: an average along a line of `distance` pixels at `angle` degrees (0 is across). */
export function motionBlur(src: Raster, dst: Raster, angle: number, distance: number): void {
  if (routable(src, dst)) {
    // one call to the module (op 3002): the angle in degrees, the distance in pixels
    const out = wasm.call(3002, [u8(src.data), src.width, src.height, angle, distance]);
    if (out !== NO_WASM) {
      dst.data.set(out as Uint8Array);
      return;
    }
  }
  motionBlurTs(src, dst, angle, distance);
}

/** motionBlur's TypeScript body. */
export function motionBlurTs(src: Raster, dst: Raster, angle: number, distance: number): void {
  const w = src.width;
  const h = src.height;
  const buf = toPremul(src);
  const out: Buf = new Float32Array(buf.length);
  const rad = (angle * Math.PI) / 180;
  const len = distance;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  const n = samplesFor(len, 96);
  const s = new Float32Array(4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let i = 0; i < n; i++) {
        const t = (i / (n - 1) - 0.5) * len;
        sampleInto(buf, w, h, x + t * dx, y + t * dy, "clamp", s, 0);
        r += s[0];
        g += s[1];
        b += s[2];
        a += s[3];
      }
      const o = (y * w + x) * 4;
      out[o] = r / n;
      out[o + 1] = g / n;
      out[o + 2] = b / n;
      out[o + 3] = a / n;
    }
  }
  writeStraight(out, dst);
}

/**
 * Radial Blur: spin round the centre (`spin`), or zoom out from it, by `amount`, averaging `samples` positions per
 * pixel; the centre is `cxPct` and `cyPct` per cent of the picture.
 */
export function radialBlur(src: Raster, dst: Raster, amount: number, spin: boolean, samples: number, cxPct: number, cyPct: number): void {
  if (routable(src, dst)) {
    // one call to the module (op 3003)
    const out = wasm.call(3003, [u8(src.data), src.width, src.height, amount, spin ? 1 : 0, samples, cxPct, cyPct]);
    if (out !== NO_WASM) {
      dst.data.set(out as Uint8Array);
      return;
    }
  }
  radialBlurTs(src, dst, amount, spin, samples, cxPct, cyPct);
}

/** radialBlur's TypeScript body. */
export function radialBlurTs(src: Raster, dst: Raster, amount: number, spin: boolean, n: number, cxPct: number, cyPct: number): void {
  const w = src.width;
  const h = src.height;
  const buf = toPremul(src);
  const out: Buf = new Float32Array(buf.length);
  const cx = (cxPct / 100) * (w - 1);
  const cy = (cyPct / 100) * (h - 1);
  const s = new Float32Array(4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const rx = x - cx;
      const ry = y - cy;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1) - 0.5;
        let sx: number;
        let sy: number;
        if (spin) {
          const ang = (t * amount * Math.PI) / 180;
          const c = Math.cos(ang);
          const sn = Math.sin(ang);
          sx = cx + rx * c - ry * sn;
          sy = cy + rx * sn + ry * c;
        } else {
          const k = 1 + (t * amount) / 100;
          sx = cx + rx * k;
          sy = cy + ry * k;
        }
        sampleInto(buf, w, h, sx, sy, "clamp", s, 0);
        r += s[0];
        g += s[1];
        b += s[2];
        a += s[3];
      }
      const o = (y * w + x) * 4;
      out[o] = r / n;
      out[o + 1] = g / n;
      out[o + 2] = b / n;
      out[o + 3] = a / n;
    }
  }
  writeStraight(out, dst);
}

/**
 * Smart Blur and Surface Blur: each pixel averages the neighbours within `radius` whose colour is
 * within `threshold` of its own, so edges stay sharp. Far radii sample every few pixels, for speed.
 */
export function edgeAwareBlur(src: Raster, dst: Raster, radius: number, threshold: number, quality: number): void {
  if (routable(src, dst)) {
    // one call to the module (op 3004)
    const out = wasm.call(3004, [u8(src.data), src.width, src.height, radius, quality, threshold]);
    if (out !== NO_WASM) {
      dst.data.set(out as Uint8Array);
      return;
    }
  }
  edgeAwareBlurTs(src, dst, radius, threshold, quality);
}

/** edgeAwareBlur's TypeScript body. */
export function edgeAwareBlurTs(src: Raster, dst: Raster, radius: number, threshold: number, quality: number): void {
  const w = src.width;
  const h = src.height;
  const s = src.data;
  const R = Math.max(1, Math.ceil(radius));
  const stride = Math.max(1, Math.ceil(R / 8)) * quality;
  const d = dst.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const al = s[p + 3] / 255;
      let r = s[p] * al;
      let g = s[p + 1] * al;
      let b = s[p + 2] * al;
      let a = s[p + 3];
      let n = 1;
      for (let j = -R; j <= R; j += stride) {
        const yy = clampInt(y + j, 0, h - 1);
        for (let i = -R; i <= R; i += stride) {
          if (i === 0 && j === 0) continue;
          const xx = clampInt(x + i, 0, w - 1);
          const q = (yy * w + xx) * 4;
          const diff = Math.max(Math.abs(s[q] - s[p]), Math.abs(s[q + 1] - s[p + 1]), Math.abs(s[q + 2] - s[p + 2]), Math.abs(s[q + 3] - s[p + 3]));
          if (diff > threshold) continue;
          const qa = s[q + 3] / 255;
          r += s[q] * qa;
          g += s[q + 1] * qa;
          b += s[q + 2] * qa;
          a += s[q + 3];
          n++;
        }
      }
      const ma = a / n;
      if (ma <= 0) {
        d[p] = 0;
        d[p + 1] = 0;
        d[p + 2] = 0;
        d[p + 3] = 0;
        continue;
      }
      // premultiplied sums over the opacity sum give the straight colour
      const k = 255 / a;
      d[p] = r * k;
      d[p + 1] = g * k;
      d[p + 2] = b * k;
      d[p + 3] = ma;
    }
  }
}

/**
 * Smart Blur's Edge Only (`base` 0) and Overlay Edge (`base` 128): the edge strength as grey, the opacity kept.
 */
export function edgeMap(src: Raster, dst: Raster, base: number): void {
  if (routable(src, dst)) {
    // one call to the module (op 3005)
    const out = wasm.call(3005, [u8(src.data), src.width, src.height, base]);
    if (out !== NO_WASM) {
      dst.data.set(out as Uint8Array);
      return;
    }
  }
  edgeMapTs(src, dst, base);
}

/** edgeMap's TypeScript body. */
export function edgeMapTs(src: Raster, dst: Raster, base: number): void {
  const w = src.width;
  const h = src.height;
  const s = src.data;
  const d = dst.data;
  const lum = (x: number, y: number): number => {
    const q = (clampInt(y, 0, h - 1) * w + clampInt(x, 0, w - 1)) * 4;
    return 0.299 * s[q] + 0.587 * s[q + 1] + 0.114 * s[q + 2];
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const e = Math.abs(lum(x + 1, y) - lum(x - 1, y)) + Math.abs(lum(x, y + 1) - lum(x, y - 1));
      const p = (y * w + x) * 4;
      const val = Math.min(255, base + e * 2);
      d[p] = val;
      d[p + 1] = val;
      d[p + 2] = val;
      d[p + 3] = s[p + 3];
    }
  }
}
