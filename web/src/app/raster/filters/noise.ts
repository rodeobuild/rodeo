// Filter › Noise: Add Noise…, Despeckle, Dust & Scratches…, Median… and Reduce Noise…. Random
// filters use a hash of each pixel's position and a fixed seed, so the preview and OK agree and a
// run repeats exactly. The median is a sliding histogram, so big radii stay affordable.

import type { CommandSpec } from "../run.ts";
import type { Raster } from "@rodeo.build/raster/types";
import { clamp255, gauss01, hash01, num, pick, flag } from "@rodeo.build/raster/filters/convolve";
import { check, choice, slider } from "./params.ts";

/**
 * The median of each channel (alpha too) over the (2r+1)² square round every pixel, edges repeated,
 * as a new array of the picture's size. A sliding histogram per channel moves the median by steps.
 */
export function medianPicture(src: Raster, r: number): Uint8ClampedArray {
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

/** Median…: each pixel takes the median of the square round it. */
export const medianSpec: CommandSpec = {
  title: "Median",
  params: [slider("radius", "Radius", 1, 500, 1, "px")],
  apply: (src, dst, v) => {
    dst.data.set(medianPicture(src, Math.round(num(v, "radius"))));
  },
};

/** Dust & Scratches…: a pixel that differs from its median by more than the threshold takes the median. */
export const dustSpec: CommandSpec = {
  title: "Dust & Scratches",
  params: [slider("radius", "Radius", 1, 500, 1, "px"), slider("threshold", "Threshold", 0, 255, 0, "")],
  apply: (src, dst, v) => {
    const med = medianPicture(src, Math.round(num(v, "radius")));
    const t = num(v, "threshold");
    const s = src.data;
    const d = dst.data;
    for (let i = 0; i < s.length; i += 4) {
      const hit = Math.max(Math.abs(s[i] - med[i]), Math.abs(s[i + 1] - med[i + 1]), Math.abs(s[i + 2] - med[i + 2])) > t;
      if (!hit) continue;
      d[i] = med[i];
      d[i + 1] = med[i + 1];
      d[i + 2] = med[i + 2];
    }
  },
};

/** Despeckle: a speck (a pixel far from its 3×3 median) takes the median; the rest are kept, so edges stay. */
export function despeckle(src: Raster, dst: Raster): void {
  const med = medianPicture(src, 1);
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

/** Add Noise…: random grey or colour specks of `amount` percent, uniform or Gaussian. */
export const addNoiseSpec: CommandSpec = {
  title: "Add Noise",
  params: [
    slider("amount", "Amount", 0.1, 400, 12.5, "%", 0.1),
    choice("distribution", "Distribution", "Uniform", ["Uniform", "Gaussian"]),
    check("mono", "Monochromatic", false),
  ],
  apply: (src, dst, v) => {
    const w = src.width;
    const amp = (num(v, "amount") / 100) * 255;
    const gaussian = pick(v, "distribution") === "gaussian";
    const mono = flag(v, "mono");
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
  },
};

/** Reduce Noise…: edge-aware smoothing of the brightness and of the colour noise, then a little sharpening back. */
export const reduceNoiseSpec: CommandSpec = {
  title: "Reduce Noise",
  params: [
    slider("strength", "Strength", 0, 10, 6),
    slider("preserve", "Preserve Details", 0, 100, 60, "%"),
    slider("color", "Reduce Color Noise", 0, 100, 45, "%"),
    slider("sharpen", "Sharpen Details", 0, 100, 25, "%"),
  ],
  apply: (src, dst, v) => {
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
    const strength = num(v, "strength");
    const keep = 1 - num(v, "preserve") / 200;
    const colour = num(v, "color") / 100;
    const sharpen = num(v, "sharpen") / 100;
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
        Ysharp[c] = Ybase[c] + sharpen * detail;
      }
    }
    const d = dst.data;
    for (let p = 0; p < n; p++) {
      const x = p % w;
      const y = Math.floor(p / w);
      const cb = Cb[p] + colour * (boxed(Cb, x, y) - Cb[p]);
      const cr = Cr[p] + colour * (boxed(Cr, x, y) - Cr[p]);
      const yy = Ysharp[p];
      const i = p * 4;
      d[i] = clamp255(yy + 1.402 * cr);
      d[i + 1] = clamp255(yy - 0.344136 * cb - 0.714136 * cr);
      d[i + 2] = clamp255(yy + 1.772 * cb);
    }
  },
};
