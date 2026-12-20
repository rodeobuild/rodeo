// Filter › Distort: Pinch…, Polar Coordinates…, Ripple…, Spherize…, Twirl…, Wave… and ZigZag….
// Each moves pixels: for every output pixel a map gives the source position, which is sampled
// bilinearly. Undefined areas repeat the edge, wrap round, or stay clear, as the setting says.

import type { CommandSpec } from "../run.ts";
import type { Raster } from "@rodeo.build/raster/types";
import { num, pick, sampleInto, toPremul, writeStraight, type Buf, type Edge } from "@rodeo.build/raster/filters/convolve";
import { choice, slider } from "./params.ts";

/** Where output pixel (x, y) comes from: writes the source position into p[0], p[1]; false leaves it clear. */
type Map = (x: number, y: number, p: Float64Array) => boolean;

/** Fills `dst` from `src` through `map`. */
export function warp(src: Raster, dst: Raster, edge: Edge, map: Map): void {
  const w = src.width;
  const h = src.height;
  const buf = toPremul(src);
  const out: Buf = new Float32Array(buf.length);
  const p = new Float64Array(2);
  const s = new Float32Array(4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!map(x, y, p) || !sampleInto(buf, w, h, p[0], p[1], edge, s, 0)) continue;
      const o = (y * w + x) * 4;
      out[o] = s[0];
      out[o + 1] = s[1];
      out[o + 2] = s[2];
      out[o + 3] = s[3];
    }
  }
  writeStraight(out, dst);
}

/** Pinch…: pulls the middle toward the centre (positive) or pushes it out (negative). */
export const pinchSpec: CommandSpec = {
  title: "Pinch",
  params: [slider("amount", "Amount", -100, 100, 50, "%")],
  apply: (src, dst, v) => {
    const k = num(v, "amount") / 100;
    const w = src.width;
    const h = src.height;
    const cx = (w - 1) / 2;
    const cy = (h - 1) / 2;
    const R = Math.min(w, h) / 2;
    warp(src, dst, "clamp", (x, y, p) => {
      const dx = x - cx;
      const dy = y - cy;
      const r = Math.hypot(dx, dy) / R;
      const m = r >= 1 ? 1 : 1 + k * (1 - r);
      p[0] = cx + dx * m;
      p[1] = cy + dy * m;
      return true;
    });
  },
};

/** Polar Coordinates…: the picture rolled into a circle, or a circle unrolled into the picture. */
export const polarSpec: CommandSpec = {
  title: "Polar Coordinates",
  params: [choice("type", "Type", "Rectangular to Polar", ["Rectangular to Polar", "Polar to Rectangular"])],
  apply: (src, dst, v) => {
    const w = src.width;
    const h = src.height;
    const cx = (w - 1) / 2;
    const cy = (h - 1) / 2;
    const R = Math.min(w, h) / 2;
    if (pick(v, "type") === "rectangular-to-polar") {
      warp(src, dst, "clamp", (x, y, p) => {
        const dx = x - cx;
        const dy = y - cy;
        const d = Math.hypot(dx, dy);
        if (d > R) return false;
        let t = (Math.PI - Math.atan2(dy, dx)) / (2 * Math.PI);
        t -= Math.floor(t);
        p[0] = Math.min(w - 1, t * w);
        p[1] = Math.min(h - 1, (d / R) * (h - 1));
        return true;
      });
      return;
    }
    warp(src, dst, "clamp", (x, y, p) => {
      const theta = Math.PI - (x / w) * 2 * Math.PI;
      const d = (y / Math.max(1, h - 1)) * R;
      p[0] = cx + d * Math.cos(theta);
      p[1] = cy + d * Math.sin(theta);
      return true;
    });
  },
};

/** Ripple…: waves across the picture, in size Small, Medium or Large. */
export const rippleSpec: CommandSpec = {
  title: "Ripple",
  params: [slider("amount", "Amount", -999, 999, 100, "%"), choice("size", "Size", "Medium", ["Small", "Medium", "Large"])],
  apply: (src, dst, v) => {
    const amp = (num(v, "amount") / 100) * 4;
    const periods: Record<string, number> = { small: 12, medium: 24, large: 48 };
    const period = periods[pick(v, "size")] ?? 24;
    warp(src, dst, "clamp", (x, y, p) => {
      p[0] = x + amp * Math.sin((2 * Math.PI * y) / period);
      p[1] = y + amp * Math.sin((2 * Math.PI * x) / period);
      return true;
    });
  },
};

/** Spherize…: bulges the middle out (positive) or pinches it in (negative), as a sphere would. */
export const spherizeSpec: CommandSpec = {
  title: "Spherize",
  params: [slider("amount", "Amount", -100, 100, 100, "%"), choice("mode", "Mode", "Normal", ["Normal", "Horizontal Only", "Vertical Only"])],
  apply: (src, dst, v) => {
    const a = num(v, "amount") / 100;
    const mode = pick(v, "mode");
    const w = src.width;
    const h = src.height;
    const cx = (w - 1) / 2;
    const cy = (h - 1) / 2;
    const R = Math.min(w, h) / 2;
    // source radius for an output radius r (both 0–1): equal at the rim, shrunk toward the centre for a bulge
    const sRad = (r: number): number => r * (1 - a) + a * (2 / Math.PI) * Math.asin(Math.min(1, r));
    const centreK = 1 - a + (2 * a) / Math.PI;
    warp(src, dst, "clamp", (x, y, p) => {
      const dx = x - cx;
      const dy = y - cy;
      if (mode === "normal") {
        const r = Math.hypot(dx, dy) / R;
        if (r >= 1) {
          p[0] = x;
          p[1] = y;
          return true;
        }
        const k = r > 1e-9 ? sRad(r) / r : centreK;
        p[0] = cx + dx * k;
        p[1] = cy + dy * k;
        return true;
      }
      const half = mode === "horizontal-only" ? w / 2 : h / 2;
      const off = mode === "horizontal-only" ? dx : dy;
      const r = Math.abs(off) / half;
      const k = r >= 1 ? 1 : r > 1e-9 ? sRad(r) / r : centreK;
      if (mode === "horizontal-only") {
        p[0] = cx + dx * k;
        p[1] = y;
      } else {
        p[0] = x;
        p[1] = cy + dy * k;
      }
      return true;
    });
  },
};

/** Twirl…: rotates the middle of the picture by `angle` degrees, easing off toward the rim. */
export const twirlSpec: CommandSpec = {
  title: "Twirl",
  params: [slider("angle", "Angle", -999, 999, 50, "°")],
  apply: (src, dst, v) => {
    const a = (num(v, "angle") * Math.PI) / 180;
    const w = src.width;
    const h = src.height;
    const cx = (w - 1) / 2;
    const cy = (h - 1) / 2;
    const R = Math.min(w, h) / 2;
    warp(src, dst, "clamp", (x, y, p) => {
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.hypot(dx, dy);
      if (d >= R) {
        p[0] = x;
        p[1] = y;
        return true;
      }
      const th = a * (1 - d / R);
      const c = Math.cos(th);
      const s = Math.sin(th);
      p[0] = cx + dx * c - dy * s;
      p[1] = cy + dx * s + dy * c;
      return true;
    });
  },
};

/** The four basic waves (triangle and square are sine's shapes) for a wave phase. */
function waveShape(t: number, kind: string): number {
  const s = Math.sin(t);
  if (kind === "triangle") return (2 / Math.PI) * Math.asin(s);
  if (kind === "square") return s >= 0 ? 1 : -1;
  return s;
}

/** Wave…: a number of random waves that push the picture up-down and left-right. */
export const waveSpec: CommandSpec = {
  title: "Wave",
  params: [
    slider("gens", "Number Of Generators", 1, 999, 5),
    slider("lmin", "Wavelength Min", 1, 999, 10, "px"),
    slider("lmax", "Wavelength Max", 1, 999, 120, "px"),
    slider("amin", "Amplitude Min", 1, 999, 5, "px"),
    slider("amax", "Amplitude Max", 1, 999, 35, "px"),
    slider("sh", "Scale Horizontal", 1, 100, 100, "%"),
    slider("sv", "Scale Vertical", 1, 100, 100, "%"),
    choice("type", "Type", "Sine", ["Sine", "Triangle", "Square"]),
    choice("undefined", "Undefined Areas", "Repeat Edge Pixels", ["Wrap Around", "Repeat Edge Pixels"]),
    slider("seed", "Seed", 1, 9999, 1),
  ],
  apply: (src, dst, v) => {
    const w = src.width;
    const h = src.height;
    const n = Math.round(num(v, "gens"));
    const lo = Math.min(num(v, "lmin"), num(v, "lmax"));
    const hi = Math.max(num(v, "lmin"), num(v, "lmax"));
    const alo = Math.min(num(v, "amin"), num(v, "amax"));
    const ahi = Math.max(num(v, "amin"), num(v, "amax"));
    const kind = pick(v, "type");
    const sh = num(v, "sh") / 100;
    const sv = num(v, "sv") / 100;
    // a seeded generator per wave: its wavelength, amplitude and two phases
    let s = (Math.round(num(v, "seed")) * 2654435761) >>> 0;
    const rnd = (): number => {
      s = (Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9) >>> 0;
      return (s & 0xffffff) / 0x1000000;
    };
    // a horizontal shift depends only on the row and a vertical one only on the column, so the sums cost O(generators × (w + h))
    const dxRow = new Float64Array(h);
    const dyCol = new Float64Array(w);
    for (let g = 0; g < n; g++) {
      const len = lo + rnd() * (hi - lo);
      const amp = alo + rnd() * (ahi - alo);
      const p1 = rnd() * 2 * Math.PI;
      const p2 = rnd() * 2 * Math.PI;
      for (let y = 0; y < h; y++) dxRow[y] += amp * sh * waveShape((2 * Math.PI * y) / len + p1, kind);
      for (let x = 0; x < w; x++) dyCol[x] += amp * sv * waveShape((2 * Math.PI * x) / len + p2, kind);
    }
    const edge: Edge = pick(v, "undefined") === "wrap-around" ? "wrap" : "clamp";
    warp(src, dst, edge, (x, y, p) => {
      p[0] = x + dxRow[y];
      p[1] = y + dyCol[x];
      return true;
    });
  },
};

/** ZigZag…: rings of waves round the centre, as Around Center, Out From Center or Pond Ripples. */
export const zigzagSpec: CommandSpec = {
  title: "ZigZag",
  params: [
    slider("amount", "Amount", -100, 100, 10, "%"),
    slider("ridges", "Ridges", 0, 20, 5),
    choice("style", "Style", "Around Center", ["Around Center", "Out From Center", "Pond Ripples"]),
  ],
  apply: (src, dst, v) => {
    const w = src.width;
    const h = src.height;
    const cx = (w - 1) / 2;
    const cy = (h - 1) / 2;
    const rMax = Math.hypot(cx, cy);
    const ridges = num(v, "ridges");
    const k = num(v, "amount") / 100;
    const amp = k * 0.25 * rMax;
    const style = pick(v, "style");
    warp(src, dst, "clamp", (x, y, p) => {
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.hypot(dx, dy);
      if (d === 0 || ridges === 0) {
        p[0] = x;
        p[1] = y;
        return true;
      }
      const phase = (ridges * d) / rMax;
      const frac = phase - Math.floor(phase);
      const tri = 4 * Math.abs(frac - 0.5) - 1;
      if (style === "around-center") {
        const th = k * (Math.PI / 4) * tri;
        const c = Math.cos(th);
        const s = Math.sin(th);
        p[0] = cx + dx * c - dy * s;
        p[1] = cy + dx * s + dy * c;
        return true;
      }
      const dd = style === "out-from-center" ? d + amp * tri : d + amp * Math.sin(2 * Math.PI * phase);
      p[0] = cx + (dx / d) * dd;
      p[1] = cy + (dy / d) * dd;
      return true;
    });
  },
};
