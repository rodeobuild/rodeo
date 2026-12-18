// The cut-out's pure maths, with no DOM or model: how big a picture may be sent to a model, how a
// model's soft output is stretched back over the whole picture (bilinear), how the chosen classes add
// up, and how the edge is firmed so a cut-out has a clean but soft edge. index.ts runs the models and
// calls these; maths.check.ts checks them in node.

import type { Mask } from "@rodeo.build/raster/types";

/** Longest side (pixels) a picture is sent to a model at; bigger pictures are scaled down first. */
export const MODEL_SIDE = 2048;

/** The size a picture of `w` × `h` is sent to a model at: the long side at most `max`, the aspect kept, never below 1 pixel. */
export function modelSize(w: number, h: number, max = MODEL_SIDE): { w: number; h: number } {
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** A model's soft output: `values` is sw × sh numbers (0 to 1), top row first. Returns dw × dh numbers, bilinear, sampled at pixel centres. */
export function bilinear(values: ArrayLike<number>, sw: number, sh: number, dw: number, dh: number): Float32Array {
  const out = new Float32Array(dw * dh);
  const kx = sw / dw;
  const ky = sh / dh;
  for (let y = 0; y < dh; y++) {
    const fy = Math.min(Math.max((y + 0.5) * ky - 0.5, 0), sh - 1);
    const y0 = Math.floor(fy);
    const y1 = Math.min(y0 + 1, sh - 1);
    const ty = fy - y0;
    for (let x = 0; x < dw; x++) {
      const fx = Math.min(Math.max((x + 0.5) * kx - 0.5, 0), sw - 1);
      const x0 = Math.floor(fx);
      const x1 = Math.min(x0 + 1, sw - 1);
      const tx = fx - x0;
      const a = values[y0 * sw + x0];
      const b = values[y0 * sw + x1];
      const c = values[y1 * sw + x0];
      const d = values[y1 * sw + x1];
      out[y * dw + x] = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
    }
  }
  return out;
}

/** Smoothstep from 0.35 to 0.65: values below go to 0, above to 1, and the middle eases between. */
export function firm(v: number): number {
  const t = Math.min(Math.max((v - 0.35) / 0.3, 0), 1);
  return t * t * (3 - 2 * t);
}

/**
 * Turns soft values (0 to 1, the picture's size) into a 0–255 mask: firmed at the edge, and
 * multiplied by `alpha` (the picture's own alpha, 0–255, or null for fully opaque) so clear
 * pixels stay 0.
 */
export function toMask(values: Float32Array, w: number, h: number, alpha: Uint8ClampedArray | null): Mask {
  const data = new Uint8Array(w * h);
  for (let p = 0; p < data.length; p++) {
    const a = alpha ? alpha[p] / 255 : 1;
    data[p] = Math.round(firm(values[p]) * a * 255);
  }
  return { width: w, height: h, data };
}

/** The sum of the chosen classes' soft masks, each class 0 to 1, clamped to 1. `classes` are the confidence masks' arrays. */
export function sumClasses(classes: readonly Float32Array[], ids: readonly number[]): Float32Array {
  const n = classes[0].length;
  const out = new Float32Array(n);
  for (const id of ids) {
    const c = classes[id];
    for (let p = 0; p < n; p++) out[p] += c[p];
  }
  for (let p = 0; p < n; p++) if (out[p] > 1) out[p] = 1;
  return out;
}
