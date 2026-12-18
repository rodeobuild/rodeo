// Filter › Render: Clouds, Difference Clouds, Fibers… and Lens Flare…. Clouds use the foreground and
// background colours and fractal noise; Lens Flare is drawn from a glow, a ring and a few ghosts
// along the line through the picture's centre. Noise is seeded, so a run repeats exactly.

import { background, foreground } from "../colors.ts";
import type { CommandSpec } from "../run.ts";
import type { Raster, Rgb } from "@rodeo.build/raster/types";
import { clamp255, fbm, num, pick } from "@rodeo.build/raster/filters/convolve";
import { choice, slider } from "./params.ts";

/** Fractal cloud value at a pixel, 0 (background) to 1 (foreground). */
function cloudAt(x: number, y: number, scale: number, seed: number): number {
  const n = fbm(x / scale, y / scale, seed, 5);
  return Math.min(1, Math.max(0, 0.5 + n * 0.9));
}

/** The colour of the clouds at a pixel: background to foreground by the cloud value. */
function cloudColour(fg: Rgb, bg: Rgb, t: number): [number, number, number] {
  return [bg.r + (fg.r - bg.r) * t, bg.g + (fg.g - bg.g) * t, bg.b + (fg.b - bg.b) * t];
}

/** Clouds: the picture replaced by fractal clouds of the foreground and background colours. */
function cloudsInto(src: Raster, dst: Raster, fg: Rgb, bg: Rgb, seed: number, difference: boolean): void {
  const w = src.width;
  const h = src.height;
  const s = src.data;
  const d = dst.data;
  const scale = Math.max(w, h) / 3;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const [r, g, b] = cloudColour(fg, bg, cloudAt(x, y, scale, seed));
      if (difference) {
        d[p] = Math.abs(s[p] - r);
        d[p + 1] = Math.abs(s[p + 1] - g);
        d[p + 2] = Math.abs(s[p + 2] - b);
        d[p + 3] = s[p + 3];
      } else {
        d[p] = r;
        d[p + 1] = g;
        d[p + 2] = b;
        d[p + 3] = 255;
      }
    }
  }
}

/** A new seed each time Clouds runs, so it differs from the last run as Photoshop's does. */
function freshSeed(): number {
  return Math.floor(Math.random() * 1e9);
}

/** Clouds: fractal clouds in the foreground and background colours. */
export function clouds(src: Raster, dst: Raster): void {
  cloudsInto(src, dst, foreground(), background(), freshSeed(), false);
}

/** Difference Clouds: the clouds blended onto the picture by Difference (run again to reverse it). */
export function differenceClouds(src: Raster, dst: Raster): void {
  cloudsInto(src, dst, foreground(), background(), freshSeed(), true);
}

/** Fibers…: wavy fibres in the foreground and background colours, made by warping stripes with noise. */
export const fibersSpec: CommandSpec = {
  title: "Fibers",
  params: [slider("variance", "Variance", 1, 64, 16), slider("strength", "Strength", 1, 64, 4), slider("seed", "Seed", 1, 9999, 1)],
  apply: (src, dst, v) => {
    const w = src.width;
    const h = src.height;
    const d = dst.data;
    const period = 2 + num(v, "variance") / 2;
    const strength = num(v, "strength");
    const seed = Math.round(num(v, "seed"));
    const fg = foreground();
    const bg = background();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const warp = fbm(x / 48, y / 48, seed, 3);
        const t = 0.5 + 0.5 * Math.sin((2 * Math.PI * (x + strength * 3 * warp)) / period + y * 0.02);
        const [r, g, b] = cloudColour(fg, bg, t);
        const p = (y * w + x) * 4;
        d[p] = r;
        d[p + 1] = g;
        d[p + 2] = b;
        d[p + 3] = 255;
      }
    }
  },
};

/** How many ghosts each Lens Flare type shows along the line. */
const GHOSTS: Record<string, number> = { "50-300mm-zoom": 4, "35mm-prime": 2, "105mm-prime": 3, "movie-prime": 5 };

/** Lens Flare…: a warm glow and ring at the flare's centre, with ghosts along the line through the middle. */
export const lensFlareSpec: CommandSpec = {
  title: "Lens Flare",
  params: [
    slider("brightness", "Brightness", 10, 300, 100, "%"),
    slider("fx", "Flare Center X", 0, 100, 50, "%"),
    slider("fy", "Flare Center Y", 0, 100, 50, "%"),
    choice("lens", "Lens Type", "50-300mm Zoom", ["50-300mm Zoom", "35mm Prime", "105mm Prime", "Movie Prime"]),
  ],
  apply: (src, dst, v) => {
    const w = src.width;
    const h = src.height;
    const s = src.data;
    const d = dst.data;
    const B = num(v, "brightness") / 100;
    const fx = (num(v, "fx") / 100) * (w - 1);
    const fy = (num(v, "fy") / 100) * (h - 1);
    const cx = (w - 1) / 2;
    const cy = (h - 1) / 2;
    const ghosts = GHOSTS[pick(v, "lens")] ?? 4;
    const small = Math.min(w, h);
    const glowR = small * 0.08;
    const ringR = small * 0.3;
    const lineX = cx - fx;
    const lineY = cy - fy;
    // each ghost: a point on the line through the flare and the centre, a radius and a strength
    const ghostList = Array.from({ length: ghosts }, (_, k) => ({
      x: fx + lineX * (0.5 + 0.45 * k),
      y: fy + lineY * (0.5 + 0.45 * k),
      r: small * (0.02 + 0.012 * k),
    }));
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        const dx = x - fx;
        const dy = y - fy;
        const dist = Math.hypot(dx, dy);
        let add = B * 0.9 * Math.exp(-((dist / glowR) * (dist / glowR)));
        const ring = (dist - ringR) / (glowR * 0.8);
        add += B * 0.12 * Math.exp(-(ring * ring));
        for (const gh of ghostList) {
          const gd = Math.hypot(x - gh.x, y - gh.y) / gh.r;
          if (gd < 1) add += B * 0.12 * (1 - gd);
        }
        const k = Math.min(1, add);
        d[p] = clamp255(s[p] + 255 * k);
        d[p + 1] = clamp255(s[p + 1] + 255 * k * 0.85);
        d[p + 2] = clamp255(s[p + 2] + 255 * k * 0.6);
        d[p + 3] = Math.max(s[p + 3], 255 * k);
      }
    }
  },
};
