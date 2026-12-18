// The maths of the Color Sampler Tool and the Info panel, with no DOM: the average of an n × n window
// of a picture's pixels (cut short at the picture's edges), the Photoshop "over" of one colour on
// another, and a plain RGB to CMYK conversion in whole percents. Checked by samplerMath.check.ts.

import type { Raster, Rgb } from "@rodeo.build/raster/types";

/** One of Photoshop's Sample Size choices: its id, its label and its window's side in pixels (1 for a point). */
export interface SampleSize {
  readonly id: string;
  readonly label: string;
  readonly side: number;
}

/** The Sample Size choices, in the order the Color Sampler Tool lists them. */
export const SAMPLE_SIZES: readonly SampleSize[] = [
  { id: "point", label: "Point Sample", side: 1 },
  { id: "avg3", label: "3 by 3 Average", side: 3 },
  { id: "avg5", label: "5 by 5 Average", side: 5 },
  { id: "avg11", label: "11 by 11 Average", side: 11 },
  { id: "avg31", label: "31 by 31 Average", side: 31 },
  { id: "avg51", label: "51 by 51 Average", side: 51 },
  { id: "avg101", label: "101 by 101 Average", side: 101 },
];

/** The window's side for a Sample Size id (a point when unknown). */
export function sideOf(id: string): number {
  return SAMPLE_SIZES.find((s) => s.id === id)?.side ?? 1;
}

/** A colour with its alpha, each part 0–255 (alpha 255 is opaque). */
export interface Rgba {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

/** The pixel column or row `at` falls in, from a fractional pixel position (floor, the pixel's own cell). */
export function cellOf(at: number): number {
  return Math.floor(at);
}

/**
 * The average colour of the `side` × `side` window centred on pixel (cx, cy) of `r`. Only the pixels
 * the window holds are counted: at a picture's edge it is cut short and averages what is there. Alpha
 * is ignored. A centre outside the picture gives black with nothing counted.
 */
export function averageAt(r: Raster, cx: number, cy: number, side: number): Rgb {
  const half = Math.floor(side / 2);
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let n = 0;
  for (let y = cy - half; y <= cy + half; y++) {
    if (y < 0 || y >= r.height) continue;
    for (let x = cx - half; x <= cx + half; x++) {
      if (x < 0 || x >= r.width) continue;
      const i = (y * r.width + x) * 4;
      sr += r.data[i];
      sg += r.data[i + 1];
      sb += r.data[i + 2];
      n++;
    }
  }
  if (n === 0) return { r: 0, g: 0, b: 0 };
  return { r: Math.round(sr / n), g: Math.round(sg / n), b: Math.round(sb / n) };
}

/** The pixel of `r` at (x, y), or null outside it. */
export function pixelAt(r: Raster, x: number, y: number): Rgba | null {
  if (x < 0 || y < 0 || x >= r.width || y >= r.height) return null;
  const i = (y * r.width + x) * 4;
  return { r: r.data[i], g: r.data[i + 1], b: r.data[i + 2], a: r.data[i + 3] };
}

/** Photoshop's "over": colour `src` laid over `dst` (both with alpha), as one colour with alpha. */
export function over(dst: Rgba, src: Rgba): Rgba {
  const sa = src.a / 255;
  const da = dst.a / 255;
  const oa = sa + da * (1 - sa);
  if (oa <= 0) return { r: 0, g: 0, b: 0, a: 0 };
  const mix = (s: number, d: number): number => Math.round((s * sa + d * da * (1 - sa)) / oa);
  return { r: mix(src.r, dst.r), g: mix(src.g, dst.g), b: mix(src.b, dst.b), a: Math.round(oa * 255) };
}

/** A colour in CMYK, each part a whole percent 0–100. */
export interface Cmyk {
  readonly c: number;
  readonly m: number;
  readonly y: number;
  readonly k: number;
}

/**
 * A plain RGB to CMYK conversion, as the Info panel shows it: black is the darkest channel's
 * complement, and the other inks are what each colour lacks of it. Black gives K 100 and white gives
 * all zero.
 */
export function rgbToCmyk(c: Rgb): Cmyk {
  const r = c.r / 255;
  const g = c.g / 255;
  const b = c.b / 255;
  const k = 1 - Math.max(r, g, b);
  if (k >= 1) return { c: 0, m: 0, y: 0, k: 100 };
  const ink = (v: number): number => Math.round(((1 - v - k) / (1 - k)) * 100);
  return { c: ink(r), m: ink(g), y: ink(b), k: Math.round(k * 100) };
}
