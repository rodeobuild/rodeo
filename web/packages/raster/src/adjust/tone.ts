// Tonal maths for the Adjustments: Brightness/Contrast, Levels, Curves, Exposure, Invert, Posterize,
// Threshold, Desaturate, Equalize, Gradient Map, and the Auto commands (Auto Tone, Auto Contrast,
// Auto Color). Pure functions over straight RGBA rasters; alpha is never changed. Used by specs.ts.

// The *Ts bodies use the pure TypeScript helpers (the *Ts names), so a fallback never crosses into the module per pixel.
import { byte, clamp, histogramOfTs, identityLut, lumaOf, lutAll, lutRgb, lutRgbTs, makeLut, mapRgb, noiseAtTs, percentile, pixelsOk, smoothstepTs, type Lut } from "./color.ts";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "../wasm.ts";
import type { Raster } from "../types.ts";
import { u8 } from "./color.ts";

// The module's warm-up for this file's routed ops (format's warmWith): one made-up 1×1 picture through desaturate (403), so
// its code is compiled before the first Adjustment. Made up here, from no picture.
wasm.warmWith(() => [[403, [u8(new Uint8Array(4)), u8(new Uint8Array(4)), 1, 1]]]);

/** The channels a Levels or Curves setting can be for: all of them together, or one. */
export type ChannelId = "rgb" | "r" | "g" | "b";

/** Photoshop's Levels for one channel: input black and white, midtone gamma, output black and white. */
export interface LevelSet {
  readonly inBlack: number;
  readonly gamma: number;
  readonly inWhite: number;
  readonly outBlack: number;
  readonly outWhite: number;
}

/** The Levels state: which channel is shown, and each channel's levels (rgb applies to all three first). */
export interface LevelsState {
  readonly channel: ChannelId;
  readonly sets: Record<ChannelId, LevelSet>;
}

/** The levels that change nothing. */
export const LEVELS_IDENTITY: LevelSet = { inBlack: 0, gamma: 1, inWhite: 255, outBlack: 0, outWhite: 255 };

/** The table for one set of levels. */
export function levelLut(s: LevelSet): Lut {
  const span = Math.max(1, s.inWhite - s.inBlack);
  return makeLut((x) => {
    const t = clamp((x - s.inBlack) / span, 0, 1);
    return s.outBlack + (s.outWhite - s.outBlack) * Math.pow(t, 1 / s.gamma);
  });
}

/** Levels applied to `src` into `dst`: the rgb levels, then each channel's own. */
export function levelsApply(src: Raster, dst: Raster, st: LevelsState): void {
  const all = levelLut(st.sets.rgb);
  const chan = (k: "r" | "g" | "b"): Lut => {
    const own = levelLut(st.sets[k]);
    const out: Lut = new Uint8ClampedArray(256);
    for (let x = 0; x < 256; x++) out[x] = own[all[x]];
    return out;
  };
  lutRgb(src, dst, chan("r"), chan("g"), chan("b"));
}

/** The channel's histogram index for a Levels or Curves channel: 0 red, 1 green, 2 blue, 3 luminosity. */
export function channelIndex(c: ChannelId): 0 | 1 | 2 | 3 {
  return c === "r" ? 0 : c === "g" ? 1 : c === "b" ? 2 : 3;
}

/**
 * The levels that stretch a channel's own range over the full 0–255: clipped at `clip` of the
 * pixels each end (0.1% as Auto Tone does).
 */
export function autoLevelSet(hist: Uint32Array, clip = 0.001): LevelSet {
  const lo = percentile(hist, clip);
  const hi = percentile(hist, clip, true);
  if (hi <= lo) return LEVELS_IDENTITY;
  return { ...LEVELS_IDENTITY, inBlack: lo, inWhite: hi };
}

/** A point of a Curves line: input x and output y, each 0–255. */
export interface CurvePoint {
  readonly x: number;
  readonly y: number;
}

/** The Curves state: the shown channel, and each channel's points (rgb applies to all three first). */
export interface CurvesState {
  readonly channel: ChannelId;
  readonly points: Record<ChannelId, CurvePoint[]>;
}

/** The two end points of a line that changes nothing. */
export const CURVE_IDENTITY: CurvePoint[] = [
  { x: 0, y: 0 },
  { x: 255, y: 255 },
];

/**
 * A Curves line through its points as a table, by monotone cubic interpolation (Fritsch–Carlson):
 * the line passes through every point and never overshoots between them.
 */
export function curveLut(points: readonly CurvePoint[]): Lut {
  const pts = [...points].sort((a, b) => a.x - b.x);
  const n = pts.length;
  if (n === 0) return identityLut();
  if (n === 1) return makeLut(() => pts[0].y);
  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(pts[i + 1].x - pts[i].x);
    slope.push(dx[i] > 0 ? (pts[i + 1].y - pts[i].y) / dx[i] : 0);
  }
  const m: number[] = new Array<number>(n).fill(0);
  m[0] = slope[0];
  m[n - 1] = slope[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / slope[i];
    const b = m[i + 1] / slope[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * slope[i];
      m[i + 1] = t * b * slope[i];
    }
  }
  const lut: Lut = new Uint8ClampedArray(256);
  let seg = 0;
  for (let x = 0; x < 256; x++) {
    if (x <= pts[0].x) {
      lut[x] = byte(pts[0].y);
      continue;
    }
    if (x >= pts[n - 1].x) {
      lut[x] = byte(pts[n - 1].y);
      continue;
    }
    while (seg < n - 2 && x > pts[seg + 1].x) seg++;
    const h = dx[seg];
    if (h <= 0) {
      lut[x] = byte(pts[seg].y);
      continue;
    }
    const t = (x - pts[seg].x) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    const y =
      (2 * t3 - 3 * t2 + 1) * pts[seg].y +
      (t3 - 2 * t2 + t) * h * m[seg] +
      (-2 * t3 + 3 * t2) * pts[seg + 1].y +
      (t3 - t2) * h * m[seg + 1];
    lut[x] = byte(y);
  }
  return lut;
}

/** Curves applied to `src` into `dst`: the rgb line first, then each channel's own. */
export function curvesApply(src: Raster, dst: Raster, st: CurvesState): void {
  const all = curveLut(st.points.rgb);
  const chan = (k: "r" | "g" | "b"): Lut => {
    const own = curveLut(st.points[k]);
    const out: Lut = new Uint8ClampedArray(256);
    for (let x = 0; x < 256; x++) out[x] = own[all[x]];
    return out;
  };
  lutRgb(src, dst, chan("r"), chan("g"), chan("b"));
}

/** Brightness −150…150 and Contrast −50…100, legacy (a straight shift and scale) or the curve-based Photoshop default. */
export function brightnessContrast(src: Raster, dst: Raster, brightness: number, contrast: number, legacy: boolean): void {
  if (legacy) {
    const shift = (brightness / 150) * 127.5;
    const k = contrast < 0 ? (100 + contrast) / 100 : 1 / (1 - (contrast / 100) * 0.5);
    lutAll(src, dst, makeLut((x) => (x - 127.5) * k + 127.5 + shift));
    return;
  }
  // a curve per setting: brightness lifts or drops the tones toward white or black, and contrast
  // pulls the mid tones apart (a soft S) or in toward grey, so highlights and shadows don't clip
  const t = brightness / 150;
  const c = contrast / 100;
  lutAll(
    src,
    dst,
    makeLut((x) => {
      let v = x / 255;
      v = t >= 0 ? v + t * (1 - v) : v + t * v;
      if (c >= 0) v = v + (smoothstepTs(0, 1, v) - v) * Math.min(1, c);
      else v = v + (0.5 - v) * -c;
      return v * 255;
    }),
  );
}

/** Exposure in stops (−20…20), Offset (−0.5…0.5) and Gamma Correction (0.01…9.99), in linear light. */
export function exposureLut(exposure: number, offset: number, gamma: number): Lut {
  const toLinear = (v: number): number => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const toSrgb = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
  const gain = Math.pow(2, exposure);
  return makeLut((x) => {
    let lin = toLinear(x / 255) * gain + offset;
    lin = Math.max(0, lin);
    return toSrgb(Math.pow(lin, 1 / gamma)) * 255;
  });
}

/** Invert: each channel becomes 255 minus itself. */
export function invert(src: Raster, dst: Raster): void {
  lutAll(src, dst, makeLut((x) => 255 - x));
}

/** Posterize: each channel is kept to `levels` steps (2…255). */
export function posterize(src: Raster, dst: Raster, levels: number): void {
  const n = clamp(Math.round(levels), 2, 255);
  lutAll(src, dst, makeLut((x) => Math.round(Math.round((x / 255) * (n - 1)) * (255 / (n - 1)))));
}

/** Threshold: each pixel's luminosity becomes black below `level` and white from it (1…255). */
export function threshold(src: Raster, dst: Raster, level: number): void {
  if (pixelsOk(src, dst)) {
    const out = wasm.call(402, [u8(src.data), u8(dst.data), src.width, src.height, level]);
    if (out !== NO_WASM) {
      dst.data.set(out as Uint8Array);
      return;
    }
  }
  thresholdTs(src, dst, level);
}

/** The TypeScript threshold (threshold's body, kept for the module's fallback and its check). */
export function thresholdTs(src: Raster, dst: Raster, level: number): void {
  mapRgb(src, dst, (r, g, b, o) => {
    const v = lumaOf(r, g, b) >= level ? 255 : 0;
    o[0] = v;
    o[1] = v;
    o[2] = v;
  });
}

/** Desaturate: each pixel becomes grey at the middle of its brightest and darkest channels, as Photoshop's does. */
export function desaturate(src: Raster, dst: Raster): void {
  if (pixelsOk(src, dst)) {
    const out = wasm.call(403, [u8(src.data), u8(dst.data), src.width, src.height]);
    if (out !== NO_WASM) {
      dst.data.set(out as Uint8Array);
      return;
    }
  }
  desaturateTs(src, dst);
}

/** The TypeScript desaturate (desaturate's body, kept for the module's fallback and its check). */
export function desaturateTs(src: Raster, dst: Raster): void {
  mapRgb(src, dst, (r, g, b, o) => {
    const v = (Math.max(r, g, b) + Math.min(r, g, b)) / 2;
    o[0] = v;
    o[1] = v;
    o[2] = v;
  });
}

/** Grayscale: each pixel becomes its luminosity in all three channels. */
export function grayscale(src: Raster, dst: Raster): void {
  if (pixelsOk(src, dst)) {
    const out = wasm.call(404, [u8(src.data), u8(dst.data), src.width, src.height]);
    if (out !== NO_WASM) {
      dst.data.set(out as Uint8Array);
      return;
    }
  }
  grayscaleTs(src, dst);
}

/** The TypeScript grayscale (grayscale's body, kept for the module's fallback and its check). */
export function grayscaleTs(src: Raster, dst: Raster): void {
  mapRgb(src, dst, (r, g, b, o) => {
    const v = lumaOf(r, g, b);
    o[0] = v;
    o[1] = v;
    o[2] = v;
  });
}

/** Equalize: the luminosity is spread over the whole range by its histogram, the colour kept. */
export function equalizeTs(src: Raster, dst: Raster): void {
  const hist = histogramOfTs(src, 3);
  const cdf = new Float64Array(256);
  let acc = 0;
  let first = -1;
  for (let x = 0; x < 256; x++) {
    acc += hist[x];
    cdf[x] = acc;
    if (first < 0 && hist[x] > 0) first = acc;
  }
  const total = acc;
  const map = makeLut((x) => (total - first <= 0 ? x : ((cdf[x] - first) / (total - first)) * 255));
  mapRgb(src, dst, (r, g, b, o) => {
    const y = lumaOf(r, g, b);
    const ny = map[clamp(Math.round(y), 0, 255)];
    const k = y > 0 ? ny / y : 0;
    o[0] = y > 0 ? r * k : ny;
    o[1] = y > 0 ? g * k : ny;
    o[2] = y > 0 ? b * k : ny;
  });
}

/** Auto Tone: each channel stretched over the full range, clipped at 0.1% each end. */
export function autoToneTs(src: Raster, dst: Raster): void {
  const luts = [0, 1, 2].map((c) => levelLut(autoLevelSet(histogramOfTs(src, c as 0 | 1 | 2))));
  lutRgbTs(src, dst, luts[0], luts[1], luts[2]);
}

/** Auto Contrast: the luminosity stretched over the full range, clipped at 0.1%, the colour kept. */
export function autoContrastTs(src: Raster, dst: Raster): void {
  const lut = levelLut(autoLevelSet(histogramOfTs(src, 3)));
  mapRgb(src, dst, (r, g, b, o) => {
    const y = lumaOf(r, g, b);
    const ny = lut[clamp(Math.round(y), 0, 255)];
    const k = y > 0 ? ny / y : 0;
    o[0] = y > 0 ? r * k : ny;
    o[1] = y > 0 ? g * k : ny;
    o[2] = y > 0 ? b * k : ny;
  });
}

/**
 * Auto Color: each channel stretched as Auto Tone does, then the midtones are made neutral: the
 * average of the midtone pixels is pulled to grey by a gain per channel.
 */
export function autoColorTs(src: Raster, dst: Raster): void {
  const luts = [0, 1, 2].map((c) => levelLut(autoLevelSet(histogramOfTs(src, c as 0 | 1 | 2))));
  const s = src.data;
  let n = 0;
  const sum = [0, 0, 0];
  for (let i = 0; i < s.length; i += 4) {
    const v = [luts[0][s[i]], luts[1][s[i + 1]], luts[2][s[i + 2]]];
    const y = lumaOf(v[0], v[1], v[2]);
    if (y < 64 || y > 192) continue;
    n++;
    sum[0] += v[0];
    sum[1] += v[1];
    sum[2] += v[2];
  }
  const grey = n ? (sum[0] + sum[1] + sum[2]) / (3 * n) : 0;
  const gain = sum.map((v) => (n && v > 0 ? grey / (v / n) : 1));
  const fixed = [0, 1, 2].map((c) => makeLut((x) => luts[c][x] * gain[c]));
  lutRgbTs(src, dst, fixed[0], fixed[1], fixed[2]);
}

/** A gradient's colour stop: its place 0–1 and its colour. */
export interface Stop {
  readonly at: number;
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/** The gradient's 256 colours as a flat table (red, green, blue for each luminosity, reversed when asked). */
export function gradientTable(stops: readonly Stop[], reverse: boolean): Float64Array {
  const colourAt =(t: number): [number, number, number] => {
    const u = clamp(t, 0, 1);
    for (let k = 0; k < stops.length - 1; k++) {
      const a = stops[k];
      const b = stops[k + 1];
      if (u <= b.at) {
        const f = b.at > a.at ? (u - a.at) / (b.at - a.at) : 0;
        return [a.r + (b.r - a.r) * f, a.g + (b.g - a.g) * f, a.b + (b.b - a.b) * f];
      }
    }
    const last = stops[stops.length - 1];
    return [last.r, last.g, last.b];
  };
  const table = new Float64Array(768);
  for (let x = 0; x < 256; x++) {
    const c = colourAt(reverse ? 1 - x / 255 : x / 255);
    table[x * 3] = c[0];
    table[x * 3 + 1] = c[1];
    table[x * 3 + 2] = c[2];
  }
  return table;
}

/** Gradient Map: each pixel's luminosity picks its colour from the gradient. */
export function gradientMapTs(src: Raster, dst: Raster, stops: readonly Stop[], reverse: boolean, dither: boolean): void {
  const table = gradientTable(stops, reverse);
  const s = src.data;
  const d = dst.data;
  for (let i = 0; i < s.length; i += 4) {
    let y = Math.round(lumaOf(s[i], s[i + 1], s[i + 2]));
    if (dither) y = clamp(y + Math.round((noiseAtTs(i) - 0.5) * 2), 0, 255);
    const c = clamp(y, 0, 255) * 3;
    d[i] = byte(table[c]);
    d[i + 1] = byte(table[c + 1]);
    d[i + 2] = byte(table[c + 2]);
  }
}

// The routed exports: one call per picture into raster.wasm (rust/src/colour.rs, module 4, ops 414 to 418); the *Ts
// bodies above run when the module is not there, or the table or a parameter is not finite.

/** Routes a picture through an operation with no parameters: the new bytes written into dst, or false for the TypeScript. */
function routedPlain(op: number, src: Raster, dst: Raster): boolean {
  if (!pixelsOk(src, dst)) return false;
  const out = wasm.call(op, [u8(src.data), u8(dst.data), src.width, src.height]);
  if (out === NO_WASM) return false;
  dst.data.set(out as Uint8Array);
  return true;
}

export function equalize(src: Raster, dst: Raster): void {
  if (routedPlain(414, src, dst)) return;
  equalizeTs(src, dst);
}

export function autoContrast(src: Raster, dst: Raster): void {
  if (routedPlain(415, src, dst)) return;
  autoContrastTs(src, dst);
}

export function autoTone(src: Raster, dst: Raster): void {
  if (routedPlain(416, src, dst)) return;
  autoToneTs(src, dst);
}

export function autoColor(src: Raster, dst: Raster): void {
  if (routedPlain(417, src, dst)) return;
  autoColorTs(src, dst);
}

/** Gradient Map: each pixel's luminosity picks its colour from the gradient, in one call. */
export function gradientMap(src: Raster, dst: Raster, stops: readonly Stop[], reverse: boolean, dither: boolean): void {
  if (pixelsOk(src, dst)) {
    const table = gradientTable(stops, reverse);
    if (table.every((x) => Number.isFinite(x))) {
      const out = wasm.call(418, [u8(src.data), u8(dst.data), src.width, src.height, table, dither ? 1 : 0]);
      if (out !== NO_WASM) {
        dst.data.set(out as Uint8Array);
        return;
      }
    }
  }
  gradientMapTs(src, dst, stops, reverse, dither);
}
