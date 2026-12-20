// Colour for the PSD reader: raw samples at any depth become 8-bit planes, and each colour mode's
// planes become straight RGBA. The mode maths are simple on purpose (naive CMYK, Lab through
// D65 into sRGB). No DOM here.

import type { PsdDoc } from "./types.ts";
import { rowBytesOf } from "./packbits.ts";

/** A colour mode as PsdDoc names it. */
export type ColourMode = PsdDoc["mode"];

/** How many colour channels a mode has, given the channels the data holds. */
export function colourCountOf(mode: ColourMode, channels: number): number {
  switch (mode) {
    case "rgb":
    case "lab":
      return 3;
    case "cmyk":
      return 4;
    case "multichannel":
      return channels >= 3 ? 3 : 1;
    default:
      return 1;
  }
}

/** A float sample (0 to 1, linear for colour; alpha is plain) as an 8-bit value. */
function floatByte(v: number, alpha: boolean): number {
  if (!(v > 0)) return 0;
  let c = v > 1 ? 1 : v;
  if (!alpha) c = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(c * 255);
}

/**
 * Raw samples of one channel to an 8-bit plane (w × h). 1-bit: 1 is white. 16-bit: the high byte.
 * 32-bit floats: linear colour becomes sRGB, alpha is scaled as it is.
 */
export function rawToPlane(raw: Uint8Array, w: number, h: number, depth: number, alpha: boolean): Uint8Array {
  const out = new Uint8Array(w * h);
  const rb = rowBytesOf(w, depth);
  if (depth === 8) {
    for (let y = 0; y < h; y++) out.set(raw.subarray(y * rb, y * rb + w), y * w);
  } else if (depth === 1) {
    for (let y = 0; y < h; y++) {
      const base = y * rb;
      const o = y * w;
      for (let x = 0; x < w; x++) out[o + x] = (raw[base + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0;
    }
  } else if (depth === 16) {
    for (let y = 0; y < h; y++) {
      const base = y * rb;
      const o = y * w;
      for (let x = 0; x < w; x++) out[o + x] = raw[base + 2 * x];
    }
  } else {
    const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    for (let y = 0; y < h; y++) {
      const base = y * rb;
      const o = y * w;
      for (let x = 0; x < w; x++) out[o + x] = floatByte(dv.getFloat32(base + 4 * x), alpha);
    }
  }
  return out;
}

/** One Lab pixel (L 0–100, a and b about -128 to 127) written into `out` at `o` as sRGB. */
function labPixel(out: Uint8ClampedArray, o: number, L: number, a: number, b: number): void {
  const fy = (L + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  const finv = (t: number): number => (t > 6 / 29 ? t * t * t : (108 / 841) * (t - 4 / 29));
  const X = 0.95047 * finv(fx);
  const Y = finv(fy);
  const Z = 1.08883 * finv(fz);
  const r = 3.2406 * X - 1.5372 * Y - 0.4986 * Z;
  const g = -0.9689 * X + 1.8758 * Y + 0.0415 * Z;
  const bl = 0.0557 * X - 0.204 * Y + 1.057 * Z;
  out[o] = floatByte(r, false);
  out[o + 1] = floatByte(g, false);
  out[o + 2] = floatByte(bl, false);
}

/**
 * Colour planes (and an optional alpha plane) of one mode to straight RGBA, w × h × 4.
 * `colour` has the mode's colour channels (1 for grey-like modes, 3 for RGB and Lab, 4 for CMYK);
 * `palette` is the 768-byte indexed colour table, when there is one.
 */
export function toRgba(
  mode: ColourMode,
  colour: readonly Uint8Array[],
  alpha: Uint8Array | null,
  palette: Uint8Array | null,
  w: number,
  h: number,
): Uint8ClampedArray {
  const n = w * h;
  const out = new Uint8ClampedArray(n * 4);
  const c0 = colour[0];
  const c1 = colour[1];
  const c2 = colour[2];
  const c3 = colour[3];
  if (mode === "lab" && c1 && c2) {
    for (let i = 0; i < n; i++) {
      labPixel(out, i * 4, (c0[i] * 100) / 255, c1[i] - 128, c2[i] - 128);
    }
  } else if (mode === "cmyk" && c1 && c2 && c3) {
    // stored values are inverted: 255 is no ink, so a channel is its value times the others'
    for (let i = 0; i < n; i++) {
      const k = c3[i];
      const o = i * 4;
      out[o] = (c0[i] * k) / 255;
      out[o + 1] = (c1[i] * k) / 255;
      out[o + 2] = (c2[i] * k) / 255;
    }
  } else if (mode === "indexed" && palette && palette.length >= 768) {
    for (let i = 0; i < n; i++) {
      const idx = c0[i];
      const o = i * 4;
      out[o] = palette[idx];
      out[o + 1] = palette[256 + idx];
      out[o + 2] = palette[512 + idx];
    }
  } else if (c1 && c2) {
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      out[o] = c0[i];
      out[o + 1] = c1[i];
      out[o + 2] = c2[i];
    }
  } else {
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const g = c0[i];
      out[o] = g;
      out[o + 1] = g;
      out[o + 2] = g;
    }
  }
  if (alpha) {
    for (let i = 0; i < n; i++) out[i * 4 + 3] = alpha[i];
  } else {
    for (let i = 0; i < n; i++) out[i * 4 + 3] = 255;
  }
  return out;
}
