// Filter › Blur: Average, Blur, Blur More, Box Blur…, Gaussian Blur…, Motion Blur…, Radial Blur…,
// Smart Blur… and Surface Blur…. The maths works in premultiplied colour, so clear pixels don't
// darken the edges of a blur. Each export is either a plain command (src, dst) or a dialog's spec.

import type { CommandSpec } from "../run.ts";
import { boxBlur, clampInt, convolveSeparable, gaussianBlur, num, pick, sampleInto, toPremul, writeStraight, type Buf } from "@rodeo.build/raster/filters/convolve";
import { choice, slider } from "./params.ts";
import type { Raster } from "@rodeo.build/raster/types";

/** Average: every pixel takes the picture's mean colour (and its mean opacity). */
export function averageFill(src: Raster, dst: Raster): void {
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

/** Blur: a light 3×3 smoothing. */
export function blurSmall(src: Raster, dst: Raster): void {
  writeStraight(convolveSeparable(toPremul(src), src.width, src.height, [0.25, 0.5, 0.25]), dst);
}

/** Blur More: a stronger 5×5 smoothing. */
export function blurMore(src: Raster, dst: Raster): void {
  writeStraight(convolveSeparable(toPremul(src), src.width, src.height, [1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16]), dst);
}

/** Box Blur…: a square average of `radius` pixels each way. */
export const boxBlurSpec: CommandSpec = {
  title: "Box Blur",
  params: [slider("radius", "Radius", 1, 2000, 10, "px")],
  apply: (src, dst, v) => {
    const r = Math.round(num(v, "radius"));
    writeStraight(boxBlur(toPremul(src), src.width, src.height, r, r), dst);
  },
};

/** Gaussian Blur…: a soft blur of standard deviation `radius` pixels. */
export const gaussianBlurSpec: CommandSpec = {
  title: "Gaussian Blur",
  params: [slider("radius", "Radius", 0.1, 1000, 1, "px", 0.1)],
  apply: (src, dst, v) => {
    writeStraight(gaussianBlur(toPremul(src), src.width, src.height, num(v, "radius")), dst);
  },
};

/** The sample count of a blur along a path: enough for `length` pixels, capped for speed. */
function samplesFor(length: number, cap: number): number {
  return Math.max(2, Math.min(Math.ceil(length), cap));
}


/** Motion Blur…: an average along a line of `distance` pixels at `angle` degrees (0 is across). */
export const motionBlurSpec: CommandSpec = {
  title: "Motion Blur",
  params: [slider("angle", "Angle", -90, 90, 0, "°"), slider("distance", "Distance", 1, 2000, 10, "px")],
  apply: (src, dst, v) => {
    const w = src.width;
    const h = src.height;
    const buf = toPremul(src);
    const out: Buf = new Float32Array(buf.length);
    const rad = (num(v, "angle") * Math.PI) / 180;
    const len = num(v, "distance");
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
  },
};

/** Radial Blur…: spin round the centre, or zoom out from it, by `amount`. */
export const radialBlurSpec: CommandSpec = {
  title: "Radial Blur",
  params: [
    slider("amount", "Amount", 1, 100, 10),
    choice("method", "Blur Method", "Spin", ["Spin", "Zoom"]),
    choice("quality", "Quality", "Good", ["Draft", "Good", "Best"]),
    slider("cx", "Center X", 0, 100, 50, "%"),
    slider("cy", "Center Y", 0, 100, 50, "%"),
  ],
  apply: (src, dst, v) => {
    const w = src.width;
    const h = src.height;
    const buf = toPremul(src);
    const out: Buf = new Float32Array(buf.length);
    const amount = num(v, "amount");
    const spin = pick(v, "method") === "spin";
    const samples: Record<string, number> = { draft: 4, good: 10, best: 24 };
    const n = samples[pick(v, "quality")] ?? 10;
    const cx = (num(v, "cx") / 100) * (w - 1);
    const cy = (num(v, "cy") / 100) * (h - 1);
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
  },
};

/**
 * Smart Blur and Surface Blur: each pixel averages the neighbours within `radius` whose colour is
 * within `threshold` of its own, so edges stay sharp. Far radii sample every few pixels, for speed.
 */
function edgeAwareBlur(src: Raster, dst: Raster, radius: number, threshold: number, quality: number): void {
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

/** Smart Blur…: edge-aware blur, or just the edges (white on black, or over grey). */
export const smartBlurSpec: CommandSpec = {
  title: "Smart Blur",
  params: [
    slider("radius", "Radius", 0.1, 100, 3, "px", 0.1),
    slider("threshold", "Threshold", 0.1, 100, 25, "", 0.1),
    choice("quality", "Quality", "High", ["Low", "Medium", "High"]),
    choice("mode", "Mode", "Normal", ["Normal", "Edge Only", "Overlay Edge"]),
  ],
  apply: (src, dst, v) => {
    const quality = pick(v, "quality") === "low" ? 2 : 1;
    const mode = pick(v, "mode");
    if (mode === "normal") {
      edgeAwareBlur(src, dst, num(v, "radius"), num(v, "threshold"), quality);
      return;
    }
    const w = src.width;
    const h = src.height;
    const s = src.data;
    const d = dst.data;
    const lum = (x: number, y: number): number => {
      const q = (clampInt(y, 0, h - 1) * w + clampInt(x, 0, w - 1)) * 4;
      return 0.299 * s[q] + 0.587 * s[q + 1] + 0.114 * s[q + 2];
    };
    const base = mode === "edge-only" ? 0 : 128;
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
  },
};

/** Surface Blur…: edge-aware blur that keeps the strongest detail (a Radius and a Threshold). */
export const surfaceBlurSpec: CommandSpec = {
  title: "Surface Blur",
  params: [slider("radius", "Radius", 1, 100, 5, "px"), slider("threshold", "Threshold", 2, 255, 15)],
  apply: (src, dst, v) => edgeAwareBlur(src, dst, num(v, "radius"), num(v, "threshold"), 1),
};
