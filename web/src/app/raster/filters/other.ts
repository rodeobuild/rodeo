// Filter › Other: Custom…, High Pass…, HSB/HSL, Maximum…, Minimum… and Offset…. Maximum and Minimum
// use a van Herk sliding window (cost does not grow with the radius for square shapes); round
// shapes run one such pass per row of the disc.

import type { CommandSpec, Param } from "../run.ts";
import type { Raster } from "@rodeo.build/raster/types";
import { clamp255, clampInt, fromPremul, gaussianBlur, num, pick, toPremul } from "@rodeo.build/raster/filters/convolve";
import { choice, slider } from "./params.ts";

/** The 5×5 grid of a Custom filter, row by row, with the centre weight 1 (an unchanged picture). */
const IDENTITY_GRID: number[] = Array.from({ length: 25 }, (_, i) => (i === 12 ? 1 : 0));

/** Puts a 5×5 grid of number boxes into the dialog; `set` gets a copy of the grid after each change. */
function mountGrid(el: HTMLElement, value: unknown, set: (v: unknown) => void): () => void {
  const cells = Array.isArray(value) && value.length === 25 ? (value as number[]).slice() : IDENTITY_GRID.slice();
  el.style.display = "grid";
  el.style.gridTemplateColumns = "repeat(5, 4.2em)";
  el.style.gap = "3px";
  for (let i = 0; i < 25; i++) {
    const box = document.createElement("input");
    box.type = "number";
    box.min = "-999";
    box.max = "999";
    box.step = "1";
    box.className = "menu-dialog-input";
    box.value = String(cells[i]);
    box.addEventListener("change", () => {
      const n = Number.parseFloat(box.value);
      cells[i] = Number.isFinite(n) ? Math.min(999, Math.max(-999, n)) : cells[i];
      box.value = String(cells[i]);
      set(cells.slice());
    });
    el.append(box);
  }
  return () => {};
}

/** Custom…: a 5×5 convolution with weights of your own, divided by Scale and then offset. */
export const customSpec: CommandSpec = {
  title: "Custom",
  params: [
    { kind: "custom", id: "grid", value: IDENTITY_GRID.slice(), mount: mountGrid } satisfies Param,
    slider("scale", "Scale", 1, 9999, 1),
    slider("offset", "Offset", -9999, 9999, 0),
  ],
  apply: (src, dst, v) => {
    const w = src.width;
    const h = src.height;
    const s = src.data;
    const d = dst.data;
    const grid = Array.isArray(v.grid) && v.grid.length === 25 ? (v.grid as number[]) : IDENTITY_GRID;
    const scale = num(v, "scale");
    const offset = num(v, "offset");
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
  },
};

/** High Pass…: the detail only, on mid grey (the picture minus its blur, plus 128). */
export const highPassSpec: CommandSpec = {
  title: "High Pass",
  params: [slider("radius", "Radius", 0.1, 1000, 10, "px", 0.1)],
  apply: (src, dst, v) => {
    const w = src.width;
    const h = src.height;
    const blur = fromPremul(gaussianBlur(toPremul(src), w, h, num(v, "radius")), w, h).data;
    const s = src.data;
    const d = dst.data;
    for (let i = 0; i < s.length; i += 4) {
      for (let c = 0; c < 3; c++) d[i + c] = clamp255(128 + s[i + c] - blur[i + c]);
      d[i + 3] = s[i + 3];
    }
  },
};

/** HSB/HSL: the picture's hue, saturation and brightness (or lightness) put into its red, green and blue. */
export const hsbSpec: CommandSpec = {
  title: "HSB/HSL",
  params: [choice("input", "Input Mode", "RGB Color", ["RGB Color"]), choice("order", "Row Order", "HSB", ["HSB", "HSL"])],
  apply: (src, dst, v) => {
    const s = src.data;
    const d = dst.data;
    const hsl = pick(v, "order") === "hsl";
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
  },
};

/**
 * One van Herk pass: the max (or min) of every window of `k` values in `a`, `k` odd, edges repeated.
 * Cost is about 3 operations per value however large `k` is.
 */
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

/** Maximum (isMax) or Minimum over a square or round neighbourhood of radius `r`, per channel, as a new picture. */
function morph(src: Raster, dst: Raster, r: number, isMax: boolean, round: boolean): void {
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

/** Maximum…: each pixel takes the brightest of the neighbourhood, so dark dots shrink and light ones grow. */
export const maximumSpec: CommandSpec = {
  title: "Maximum",
  params: [slider("radius", "Radius", 1, 500, 1, "px"), choice("preserve", "Preserve", "Squareness", ["Squareness", "Roundness"])],
  apply: (src, dst, v) => morph(src, dst, Math.round(num(v, "radius")), true, pick(v, "preserve") === "roundness"),
};

/** Minimum…: each pixel takes the darkest of the neighbourhood. */
export const minimumSpec: CommandSpec = {
  title: "Minimum",
  params: [slider("radius", "Radius", 1, 500, 1, "px"), choice("preserve", "Preserve", "Squareness", ["Squareness", "Roundness"])],
  apply: (src, dst, v) => morph(src, dst, Math.round(num(v, "radius")), false, pick(v, "preserve") === "roundness"),
};

/** Offset…: the picture moved by a whole number of pixels, its edges wrapping, repeating or left clear. */
export const offsetSpec: CommandSpec = {
  title: "Offset",
  params: [
    slider("dx", "Horizontal", -30000, 30000, 0, "px"),
    slider("dy", "Vertical", -30000, 30000, 0, "px"),
    choice("undefined", "Undefined Areas", "Repeat Edge Pixels", ["Set to Transparent", "Repeat Edge Pixels", "Wrap Around"]),
  ],
  apply: (src, dst, v) => {
    const w = src.width;
    const h = src.height;
    const s = src.data;
    const d = dst.data;
    const dx = Math.round(num(v, "dx"));
    const dy = Math.round(num(v, "dy"));
    const mode = pick(v, "undefined");
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sx = x - dx;
        let sy = y - dy;
        const p = (y * w + x) * 4;
        if (mode === "wrap-around") {
          sx = ((sx % w) + w) % w;
          sy = ((sy % h) + h) % h;
        } else if (mode === "repeat-edge-pixels") {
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
  },
};
