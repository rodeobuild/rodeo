// Colour maths for the Adjustments: Vibrance, Hue/Saturation (with Colorize), Color Balance, Black &
// White (with Tint), Photo Filter, Channel Mixer, Selective Color, Replace Color and Shadows/Highlights.
// Pure functions over straight RGBA rasters; alpha is never changed. The grouped settings (Hue/Saturation's
// ranges, Color Balance's tones, Channel Mixer's outputs, Selective Color's colours) arrive as `Groups`:
// data[group][key] numbers plus the flags (checkboxes) of the dialog. Used by specs.ts.

// The *Ts bodies use the pure TypeScript helpers (the *Ts names), so a fallback never crosses into the module per pixel.
import { allFinite, boxBlurTs, byte, chromaOfTs, clamp, hslToRgbTs, lumaOf, mapRgb, pixelsOk, rangeWeightsTs, RANGE_NAMES, rgbToHslTs, smoothstepTs, u8 } from "./color.ts";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "../wasm.ts";
import type { Raster } from "../types.ts";

/** A grouped control's state: the group shown, its checkboxes, and every group's numbers by key. */
export interface Groups {
  group: string;
  readonly flags: Record<string, boolean>;
  readonly data: Record<string, Record<string, number>>;
}

/** Shifts a saturation or lightness 0–1 by `a` (−1…1): toward 1 when up, toward 0 when down. */
export function shiftUnit(v: number, a: number): number {
  return clamp(a >= 0 ? v + (1 - v) * a : v * (1 + a), 0, 1);
}

/** Vibrance (−100…100) boosts the colours that are least saturated more, and protects skin tones; Saturation (−100…100) scales every colour. */
export function vibranceTs(src: Raster, dst: Raster, vib: number, sat: number): void {
  const amt = vib / 100;
  const sf = 1 + sat / 100;
  mapRgb(src, dst, (r, g, b, o) => {
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    const sv = mx > 0 ? (mx - mn) / mx : 0;
    const skin = r > g && g > b && r - b > 20 && r < 250 ? 0.5 : 1;
    const k = amt >= 0 ? amt * (1 - sv) * skin : amt * sv;
    const f = (1 + k) * sf;
    const y = lumaOf(r, g, b);
    o[0] = y + (r - y) * f;
    o[1] = y + (g - y) * f;
    o[2] = y + (b - y) * f;
  });
}

/**
 * Hue/Saturation: the Master's hue (degrees), saturation and lightness (−100…100), plus each colour
 * range's, which act only on the colours their range covers, with soft edges. With Colorize, every
 * colour becomes the colorize hue (0–360) and saturation (0–100), its lightness kept.
 */
export function hueSaturationTs(src: Raster, dst: Raster, st: Groups): void {
  const w = [0, 0, 0, 0, 0, 0];
  if (st.flags.colorize) {
    const c = st.data.colorize;
    mapRgb(src, dst, (r, g, b, o) => {
      const [, , l] = rgbToHslTs(r, g, b);
      const l2 = shiftUnit(l, c.light / 100);
      const [R, G, B] = hslToRgbTs(c.hue, c.sat / 100, l2);
      o[0] = R;
      o[1] = G;
      o[2] = B;
    });
    return;
  }
  const m = st.data.master;
  const ranges = RANGE_NAMES.map((n) => st.data[n]);
  mapRgb(src, dst, (r, g, b, o) => {
    const [h, s, l] = rgbToHslTs(r, g, b);
    rangeWeightsTs(h, w);
    const cw = smoothstepTs(0, 0.15, s);
    let dh = m.hue;
    let ds = m.sat;
    let dl = m.light;
    for (let k = 0; k < 6; k++) {
      const f = w[k] * cw;
      if (f === 0) continue;
      dh += f * ranges[k].hue;
      ds += f * ranges[k].sat;
      dl += f * ranges[k].light;
    }
    const [R, G, B] = hslToRgbTs(h + dh, shiftUnit(s, ds / 100), shiftUnit(l, dl / 100));
    o[0] = R;
    o[1] = G;
    o[2] = B;
  });
}

/**
 * Color Balance: each tone (shadows, midtones, highlights) gets its Cyan–Red, Magenta–Green and
 * Yellow–Blue shift (−100…100, positive toward red, green and blue); with Preserve Luminosity the
 * pixel keeps its brightness.
 */
export function colorBalanceTs(src: Raster, dst: Raster, st: Groups): void {
  const tones = ["shadows", "midtones", "highlights"].map((t) => st.data[t]);
  const preserve = st.flags.preserve;
  mapRgb(src, dst, (r, g, b, o) => {
    const l = lumaOf(r, g, b) / 255;
    const ws = 1 - smoothstepTs(0, 0.5, l);
    const wh = smoothstepTs(0.5, 1, l);
    const wm = 1 - ws - wh;
    const wts = [ws, wm, wh];
    let dr = 0;
    let dg = 0;
    let db = 0;
    for (let t = 0; t < 3; t++) {
      dr += wts[t] * tones[t].cr;
      dg += wts[t] * tones[t].mg;
      db += wts[t] * tones[t].yb;
    }
    const k = 0.7;
    let R = r + dr * k;
    let G = g + dg * k;
    let B = b + db * k;
    if (preserve) {
      const d = lumaOf(r, g, b) - lumaOf(R, G, B);
      R += d;
      G += d;
      B += d;
    }
    o[0] = R;
    o[1] = G;
    o[2] = B;
  });
}

/**
 * Black & White: each colour's brightness is set by how much of each colour range it lies in,
 * scaled by its saturation (a grey stays grey); Tint then colours the result with a hue and saturation.
 */
export function blackAndWhiteTs(src: Raster, dst: Raster, gains: readonly number[], tint: boolean, tintHue: number, tintSat: number): void {
  const w = [0, 0, 0, 0, 0, 0];
  mapRgb(src, dst, (r, g, b, o) => {
    const mx = Math.max(r, g, b);
    const cs = chromaOfTs(r, g, b);
    rangeWeightsTs(rgbToHslTs(r, g, b)[0], w);
    let factor = 0;
    for (let k = 0; k < 6; k++) factor += w[k] * (gains[k] / 100);
    const grey = mx * (1 + (factor - 1) * cs);
    if (tint) {
      const [R, G, B] = hslToRgbTs(tintHue, tintSat / 100, grey / 255);
      o[0] = R;
      o[1] = G;
      o[2] = B;
    } else {
      o[0] = grey;
      o[1] = grey;
      o[2] = grey;
    }
  });
}

/**
 * Photo Filter: the picture is tinted by `color` (0–255 each) at `density` (0–1), like a coloured
 * lens filter; with Preserve Luminosity its brightness is kept.
 */
export function photoFilterTs(src: Raster, dst: Raster, color: readonly [number, number, number], density: number, preserve: boolean): void {
  const f = [color[0] / 255, color[1] / 255, color[2] / 255];
  mapRgb(src, dst, (r, g, b, o) => {
    const v = [r, g, b];
    const out = v.map((c, k) => c * ((1 - density) + density * f[k]));
    if (preserve) {
      const d = lumaOf(r, g, b) - lumaOf(out[0], out[1], out[2]);
      out[0] += d;
      out[1] += d;
      out[2] += d;
    }
    o[0] = out[0];
    o[1] = out[1];
    o[2] = out[2];
  });
}

/** The Channel Mixer's inputs for one output: Red, Green, Blue (−200…200 %) and Constant (−200…200 %). */
export interface MixRow {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly k: number;
}

/**
 * Channel Mixer: each output channel is a mix of the input channels plus a constant. With
 * Monochrome, one mix (the gray row) gives all three channels.
 */
export function channelMixerTs(src: Raster, dst: Raster, rows: readonly MixRow[], mono: boolean): void {
  mapRgb(src, dst, (r, g, b, o) => {
    if (mono) {
      const row = rows[0];
      const v = (r * row.r + g * row.g + b * row.b) / 100 + (row.k / 100) * 255;
      o[0] = v;
      o[1] = v;
      o[2] = v;
      return;
    }
    for (let k = 0; k < 3; k++) {
      const row = rows[k];
      o[k] = (r * row.r + g * row.g + b * row.b) / 100 + (row.k / 100) * 255;
    }
  });
}

/** The nine colour ranges Selective Color adjusts, in Photoshop's order. */
export const SELECTIVE_RANGES = ["reds", "yellows", "greens", "cyans", "blues", "magentas", "whites", "neutrals", "blacks"] as const;

/**
 * Selective Color: each colour range's Cyan, Magenta, Yellow and Black (−100…100 %) change the
 * pixels in that range. Relative scales each ink by how much the pixel has; Absolute adds to it.
 */
export function selectiveColorTs(src: Raster, dst: Raster, data: Record<string, Record<string, number>>, absolute: boolean): void {
  const w = [0, 0, 0, 0, 0, 0];
  const inks = ["c", "m", "y", "k"] as const;
  const groups = SELECTIVE_RANGES.map((n) => data[n]);
  mapRgb(src, dst, (r, g, b, o) => {
    const k0 = 1 - Math.max(r, g, b) / 255;
    const c0 = k0 < 1 ? (1 - r / 255 - k0) / (1 - k0) : 0;
    const m0 = k0 < 1 ? (1 - g / 255 - k0) / (1 - k0) : 0;
    const y0 = k0 < 1 ? (1 - b / 255 - k0) / (1 - k0) : 0;
    const cs = chromaOfTs(r, g, b);
    rangeWeightsTs(rgbToHslTs(r, g, b)[0], w);
    const lum = lumaOf(r, g, b) / 255;
    const wWhite = smoothstepTs(0.6, 0.95, lum) * (1 - 0.5 * cs);
    const wBlack = (1 - smoothstepTs(0.05, 0.4, lum)) * (1 - 0.5 * cs);
    const wNeutral = Math.max(0, 1 - cs) * (1 - wWhite) * (1 - wBlack);
    const weights = [...w.map((v) => v * cs), wWhite, wNeutral, wBlack];
    const adj = inks.map((ink) => {
      let sum = 0;
      for (let j = 0; j < 9; j++) sum += weights[j] * groups[j][ink];
      return sum / 100;
    });
    const change = (v: number, a: number): number => clamp(absolute ? v + a : v + v * a, 0, 1);
    const c1 = change(c0, adj[0]);
    const m1 = change(m0, adj[1]);
    const y1 = change(y0, adj[2]);
    const k1 = change(k0, adj[3]);
    o[0] = 255 * (1 - c1) * (1 - k1);
    o[1] = 255 * (1 - m1) * (1 - k1);
    o[2] = 255 * (1 - y1) * (1 - k1);
  });
}

/**
 * Replace Color: the pixels near `target` (0–255 each; fuzziness 0…200) take a hue, saturation and
 * lightness shift; pixels further away are left as they are, with a soft edge between.
 */
export function replaceColorTs(src: Raster, dst: Raster, target: readonly [number, number, number], fuzziness: number, hue: number, sat: number, light: number): void {
  const radius = (fuzziness / 200) * 0.5;
  mapRgb(src, dst, (r, g, b, o) => {
    const dr = r - target[0];
    const dg = g - target[1];
    const db = b - target[2];
    const d = Math.sqrt(dr * dr + dg * dg + db * db) / 441.67;
    const wt = d <= radius * 0.5 ? 1 : d >= radius ? 0 : (radius - d) / (radius * 0.5);
    if (wt <= 0) {
      o[0] = r;
      o[1] = g;
      o[2] = b;
      return;
    }
    const [h, s, l] = rgbToHslTs(r, g, b);
    const [R, G, B] = hslToRgbTs(h + hue, shiftUnit(s, sat / 100), shiftUnit(l, light / 100));
    o[0] = r + (R - r) * wt;
    o[1] = g + (G - g) * wt;
    o[2] = b + (B - b) * wt;
  });
}

/**
 * Shadows/Highlights: brightens the shadows and darkens the highlights, judged against a blurred
 * copy of the picture (`radius` pixels), so a dark tone in a bright area stays dark. Colour is kept
 * by scaling each pixel's channels together.
 */
export function shadowsHighlightsTs(src: Raster, dst: Raster, shadows: number, highlights: number, radius: number): void {
  const w = src.width;
  const h = src.height;
  const lum = new Float32Array(w * h);
  const s = src.data;
  for (let p = 0; p < w * h; p++) lum[p] = lumaOf(s[p * 4], s[p * 4 + 1], s[p * 4 + 2]) / 255;
  const blur = boxBlurTs(lum, w, h, radius);
  const sa = shadows / 100;
  const ha = highlights / 100;
  const d = dst.data;
  for (let p = 0; p < w * h; p++) {
    const i = p * 4;
    const L = lum[p];
    const B = blur[p];
    const lift = sa * (1 - B) * (1 - B) * (1 - L);
    const drop = ha * B * B * L;
    const nl = clamp(L + lift - drop, 0, 1);
    if (L > 0.002) {
      const k = Math.min(8, nl / L);
      d[i] = byte(s[i] * k);
      d[i + 1] = byte(s[i + 1] * k);
      d[i + 2] = byte(s[i + 2] * k);
    } else {
      const add = nl * 255;
      d[i] = byte(add);
      d[i + 1] = byte(add);
      d[i + 2] = byte(add);
    }
  }
}

// The routed exports. The picture goes to raster.wasm in one call (rust/src/colour.rs, module 4, ops 405 to 413); the
// TypeScript bodies above (the *Ts functions) run when the module is not there, or when a parameter is not a finite number.

/** Routes one picture through the module: the new bytes written into dst, or false when the TypeScript must run. */
function routed(op: number, src: Raster, dst: Raster, p: number[]): boolean {
  if (!pixelsOk(src, dst) || !allFinite(...p)) return false;
  const out = wasm.call(op, [u8(src.data), u8(dst.data), src.width, src.height, Float64Array.from(p)]);
  if (out === NO_WASM) return false;
  dst.data.set(out as Uint8Array);
  return true;
}

export function vibrance(src: Raster, dst: Raster, vib: number, sat: number): void {
  if (routed(405, src, dst, [vib, sat])) return;
  vibranceTs(src, dst, vib, sat);
}

export function hueSaturation(src: Raster, dst: Raster, st: Groups): void {
  const c: Record<string, number> = st.data.colorize ?? {};
  const m: Record<string, number> = st.data.master ?? {};
  const p: number[] = [st.flags.colorize ? 1 : 0, c.hue, c.sat, c.light, m.hue, m.sat, m.light];
  for (const n of RANGE_NAMES) {
    const r: Record<string, number> = st.data[n] ?? {};
    p.push(r.hue, r.sat, r.light);
  }
  if (routed(406, src, dst, p)) return;
  hueSaturationTs(src, dst, st);
}

export function colorBalance(src: Raster, dst: Raster, st: Groups): void {
  const p: number[] = [];
  for (const t of ["shadows", "midtones", "highlights"]) {
    const g: Record<string, number> = st.data[t] ?? {};
    p.push(g.cr, g.mg, g.yb);
  }
  p.push(st.flags.preserve ? 1 : 0);
  if (routed(407, src, dst, p)) return;
  colorBalanceTs(src, dst, st);
}

export function blackAndWhite(src: Raster, dst: Raster, gains: readonly number[], tint: boolean, tintHue: number, tintSat: number): void {
  if (gains.length === 6 && routed(408, src, dst, [...gains, tint ? 1 : 0, tintHue, tintSat])) return;
  blackAndWhiteTs(src, dst, gains, tint, tintHue, tintSat);
}

export function photoFilter(src: Raster, dst: Raster, color: readonly [number, number, number], density: number, preserve: boolean): void {
  if (routed(409, src, dst, [color[0], color[1], color[2], density, preserve ? 1 : 0])) return;
  photoFilterTs(src, dst, color, density, preserve);
}

export function channelMixer(src: Raster, dst: Raster, rows: readonly MixRow[], mono: boolean): void {
  if (rows.length >= 3) {
    const p: number[] = [mono ? 1 : 0];
    for (const row of rows.slice(0, 3)) p.push(row.r, row.g, row.b, row.k);
    if (routed(410, src, dst, p)) return;
  }
  channelMixerTs(src, dst, rows, mono);
}

export function selectiveColor(src: Raster, dst: Raster, data: Record<string, Record<string, number>>, absolute: boolean): void {
  const p: number[] = [];
  for (const n of SELECTIVE_RANGES) {
    const g: Record<string, number> = data[n] ?? {};
    p.push(g.c, g.m, g.y, g.k);
  }
  p.push(absolute ? 1 : 0);
  if (routed(411, src, dst, p)) return;
  selectiveColorTs(src, dst, data, absolute);
}

export function replaceColor(src: Raster, dst: Raster, target: readonly [number, number, number], fuzziness: number, hue: number, sat: number, light: number): void {
  if (routed(412, src, dst, [target[0], target[1], target[2], fuzziness, hue, sat, light])) return;
  replaceColorTs(src, dst, target, fuzziness, hue, sat, light);
}

export function shadowsHighlights(src: Raster, dst: Raster, shadows: number, highlights: number, radius: number): void {
  if (routed(413, src, dst, [shadows, highlights, radius])) return;
  shadowsHighlightsTs(src, dst, shadows, highlights, radius);
}
