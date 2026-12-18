// Resampling pictures: Image Size's methods (Automatic, Preserve Details, the bicubics, Nearest
// Neighbor, Bilinear) and the sampling that turns a picture by an angle (imageMath.ts). The maths
// works on premultiplied colour so transparent pixels never bleed their colour into the edges, and
// on a separable filter so a picture of millions of pixels takes two passes. Pure: no DOM.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { newRaster, type Raster } from "./types.ts";

/** How Image Size resamples a picture; "automatic" is bicubic. */
export type ResampleMethod = "automatic" | "preserve" | "bicubic-smoother" | "bicubic-sharper" | "bicubic" | "nearest" | "bilinear";

/** The methods in the order Photoshop's Resample menu lists them, with its names. */
export const RESAMPLE_METHODS: readonly { readonly id: ResampleMethod; readonly label: string }[] = [
  { id: "automatic", label: "Automatic" },
  { id: "preserve", label: "Preserve Details" },
  { id: "bicubic-smoother", label: "Bicubic Smoother" },
  { id: "bicubic-sharper", label: "Bicubic Sharper" },
  { id: "bicubic", label: "Bicubic" },
  { id: "nearest", label: "Nearest Neighbor" },
  { id: "bilinear", label: "Bilinear" },
];

/** A filter: its half-width in source pixels, and its weight at distance `x` (in pixels). */
interface Kernel {
  readonly support: number;
  weight(x: number): number;
}

const cubic = (a: number): Kernel => ({
  support: 2,
  weight(x) {
    const t = Math.abs(x);
    if (t < 1) return (a + 2) * t * t * t - (a + 3) * t * t + 1;
    if (t < 2) return a * t * t * t - 5 * a * t * t + 8 * a * t - 4 * a;
    return 0;
  },
});

const sinc = (x: number): number => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
const LANCZOS3: Kernel = {
  support: 3,
  weight: (x) => (Math.abs(x) < 3 ? sinc(x) * sinc(x / 3) : 0),
};
const BILINEAR: Kernel = { support: 1, weight: (x) => Math.max(0, 1 - Math.abs(x)) };
const KERNELS: Record<Exclude<ResampleMethod, "nearest">, Kernel> = {
  automatic: cubic(-0.5),
  bicubic: cubic(-0.5),
  "bicubic-smoother": cubic(-0.25),
  "bicubic-sharper": cubic(-0.75),
  preserve: LANCZOS3,
  bilinear: BILINEAR,
};

/** Every pixel's premultiplied colour as floats: r·a, g·a, b·a, a (0–255 each). */
function premultiply(src: Raster): Float32Array {
  const out = new Float32Array(src.width * src.height * 4);
  for (let i = 0; i < out.length; i += 4) {
    const a = src.data[i + 3];
    out[i] = (src.data[i] * a) / 255;
    out[i + 1] = (src.data[i + 1] * a) / 255;
    out[i + 2] = (src.data[i + 2] * a) / 255;
    out[i + 3] = a;
  }
  return out;
}

/** Premultiplied floats back to straight RGBA bytes, clamped. */
function unpremultiply(p: Float32Array, width: number, height: number): Raster {
  const r = newRaster(width, height);
  for (let i = 0; i < p.length; i += 4) {
    const a = Math.min(255, Math.max(0, p[i + 3]));
    if (a <= 0) continue;
    const k = 255 / p[i + 3];
    r.data[i] = Math.min(255, Math.max(0, p[i] * k));
    r.data[i + 1] = Math.min(255, Math.max(0, p[i + 1] * k));
    r.data[i + 2] = Math.min(255, Math.max(0, p[i + 2] * k));
    r.data[i + 3] = Math.round(a);
  }
  return r;
}

/** The taps (source index and weight) each output position reads along one axis. */
function axisTaps(srcLen: number, dstLen: number, method: ResampleMethod): { idx: number[]; w: number[] }[] {
  const scale = srcLen / dstLen;
  const out: { idx: number[]; w: number[] }[] = [];
  for (let i = 0; i < dstLen; i++) {
    const centre = (i + 0.5) * scale;
    if (method === "nearest") {
      out.push({ idx: [Math.min(srcLen - 1, Math.floor(centre))], w: [1] });
      continue;
    }
    const k = KERNELS[method];
    // when shrinking, the filter widens with the shrink so thin lines average rather than alias
    const stretch = Math.max(1, scale);
    const reach = k.support * stretch;
    const idx: number[] = [];
    const w: number[] = [];
    let sum = 0;
    for (let j = Math.ceil(centre - reach - 0.5); j <= Math.floor(centre + reach - 0.5); j++) {
      const wt = k.weight((j + 0.5 - centre) / stretch);
      if (wt === 0) continue;
      idx.push(Math.min(srcLen - 1, Math.max(0, j)));
      w.push(wt);
      sum += wt;
    }
    if (sum === 0) {
      idx.push(Math.min(srcLen - 1, Math.max(0, Math.floor(centre))));
      w.push(1);
      sum = 1;
    }
    for (let t = 0; t < w.length; t++) w[t] /= sum;
    out.push({ idx, w });
  }
  return out;
}

/** `src` resampled to `width` × `height` pixels by `method` (the picture's colour, premultiplied while it is filtered). */
export function resampleRaster(src: Raster, width: number, height: number, method: ResampleMethod): Raster {
  if (width === src.width && height === src.height) return { width, height, data: new Uint8ClampedArray(src.data) };
  if (
    src.data instanceof Uint8ClampedArray &&
    Number.isInteger(src.width) && src.width > 0 && Number.isInteger(src.height) && src.height > 0 &&
    src.data.length === src.width * src.height * 4 &&
    Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0 &&
    ROUTED_METHODS.has(method)
  ) {
    const bytes = wasm.call(201, [new Uint8Array(src.data.buffer, src.data.byteOffset, src.data.length), src.width, src.height, width, height, method]);
    if (bytes !== NO_WASM) {
      const b = bytes as Uint8Array;
      return { width, height, data: new Uint8ClampedArray(b.buffer, b.byteOffset, b.length) };
    }
  }
  return resampleRasterTs(src, width, height, method);
}

/** The methods the module knows (every ResampleMethod). */
const ROUTED_METHODS: ReadonlySet<ResampleMethod> = new Set<ResampleMethod>(["automatic", "preserve", "bicubic-smoother", "bicubic-sharper", "bicubic", "nearest", "bilinear"]);

/** The TypeScript resampling (resampleRaster's body, kept for the module's fallback and its check). */
export function resampleRasterTs(src: Raster, width: number, height: number, method: ResampleMethod): Raster {
  if (width === src.width && height === src.height) return { width, height, data: new Uint8ClampedArray(src.data) };
  const w = Math.max(1, Math.round(width));
  const hgt = Math.max(1, Math.round(height));
  const p = premultiply(src);
  // horizontal pass: src.width → w, for every source row
  const tapsX = axisTaps(src.width, w, method);
  const mid = new Float32Array(w * src.height * 4);
  for (let y = 0; y < src.height; y++) {
    const row = y * src.width * 4;
    for (let x = 0; x < w; x++) {
      const t = tapsX[x];
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = 0; k < t.idx.length; k++) {
        const s = row + t.idx[k] * 4;
        const wt = t.w[k];
        r += p[s] * wt;
        g += p[s + 1] * wt;
        b += p[s + 2] * wt;
        a += p[s + 3] * wt;
      }
      const o = (y * w + x) * 4;
      mid[o] = r;
      mid[o + 1] = g;
      mid[o + 2] = b;
      mid[o + 3] = a;
    }
  }
  // vertical pass: src.height → hgt
  const tapsY = axisTaps(src.height, hgt, method);
  const out = new Float32Array(w * hgt * 4);
  for (let y = 0; y < hgt; y++) {
    const t = tapsY[y];
    for (let x = 0; x < w; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = 0; k < t.idx.length; k++) {
        const s = (t.idx[k] * w + x) * 4;
        const wt = t.w[k];
        r += mid[s] * wt;
        g += mid[s + 1] * wt;
        b += mid[s + 2] * wt;
        a += mid[s + 3] * wt;
      }
      const o = (y * w + x) * 4;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = a;
    }
  }
  return unpremultiply(out, w, hgt);
}

/**
 * The picture's colour at pixel position (x, y), pixel centres at whole numbers (so 0 is the first
 * pixel's middle), by `method`, written to `out` as premultiplied r, g, b (0–255) and alpha. Outside
 * the picture a pixel counts as clear, so a turned picture fades to nothing at its edges.
 */
export function sampleRaster(src: Raster, x: number, y: number, method: ResampleMethod, out: Float64Array): void {
  if (method === "nearest") {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= src.width || iy >= src.height) {
      out.fill(0);
      return;
    }
    const s = (iy * src.width + ix) * 4;
    const a = src.data[s + 3];
    out[0] = (src.data[s] * a) / 255;
    out[1] = (src.data[s + 1] * a) / 255;
    out[2] = (src.data[s + 2] * a) / 255;
    out[3] = a;
    return;
  }
  const k = KERNELS[method];
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  for (let j = 1 - k.support; j <= k.support; j++) {
    const iy = y0 + j;
    const wy = k.weight(y - iy);
    if (wy === 0 || iy < 0 || iy >= src.height) continue;
    for (let i = 1 - k.support; i <= k.support; i++) {
      const ix = x0 + i;
      const wt = wy * k.weight(x - ix);
      if (wt === 0 || ix < 0 || ix >= src.width) continue;
      const s = (iy * src.width + ix) * 4;
      const sa = src.data[s + 3];
      r += ((src.data[s] * sa) / 255) * wt;
      g += ((src.data[s + 1] * sa) / 255) * wt;
      b += ((src.data[s + 2] * sa) / 255) * wt;
      a += sa * wt;
    }
  }
  // the kernels sum to 1 between pixels, so only the picture's edge (outside counts as clear) lowers the total
  out[0] = r;
  out[1] = g;
  out[2] = b;
  out[3] = Math.min(255, Math.max(0, a));
}
