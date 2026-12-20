// The pixel maths of a mesh's textures on import (meshImport.ts), pure so textureMaths.check.ts covers it: a texture's
// alpha mask, its average colour from 16 pixels across, and its colorizing (SketchUp's "shift" and "tint"). Pixels are
// RGBA bytes, row by row, as canvas ImageData keeps them. The canvas decode and encode stay in the editor.

import { NO_WASM } from "@rodeo.build/format";
import { u8 } from "./adjust/color.ts";
import { wasm } from "./wasm.ts";

/** A colour as three channels, 0 to 255 (hue, lightness and saturation come from hls). */
export type Rgb = [number, number, number];

/**
 * A texture's alpha mask as RGBA bytes, for a picture whose alpha cuts it out: white where the image is solid, black where
 * it is clear and grey between; with a `cutoff` (0 to 1), white where the alpha reaches it and black below. Undefined when
 * no pixel is cut (every one opaque, or at or above the cutoff). The input is not changed.
 */
export function alphaMaskPixels(d: Uint8ClampedArray, cutoff: number | undefined): Uint8ClampedArray | undefined {
  if (d.length % 4 === 0) {
    const out = wasm.call(2002, [u8(d), cutoff === undefined ? 0 : 1, cutoff ?? 0]);
    if (out !== NO_WASM) return out === undefined ? undefined : new Uint8ClampedArray(out as Uint8Array);
  }
  return alphaMaskPixelsTs(d, cutoff);
}

/** alphaMaskPixels' TypeScript body. */
export function alphaMaskPixelsTs(d: Uint8ClampedArray, cutoff: number | undefined): Uint8ClampedArray | undefined {
  // the alpha at or above which a pixel is kept: 255 for a plain mask (any see-through pixel counts), the cutoff's otherwise
  const keep = cutoff === undefined ? 255 : Math.max(0, Math.min(255, Math.round(cutoff * 255)));
  let clear = false;
  for (let i = 3; i < d.length && !clear; i += 4) clear = d[i] < keep;
  if (!clear) return undefined;
  const out = new Uint8ClampedArray(d);
  for (let i = 0; i < out.length; i += 4) {
    const a = d[i + 3];
    out[i] = out[i + 1] = out[i + 2] = cutoff === undefined ? a : a >= keep ? 255 : 0;
    out[i + 3] = 255;
  }
  return out;
}

/** An image's average colour from its 16 × 16 pixels (drawn that size by the editor), its see-through pixels counting for less. */
export function averageOf(px: Uint8ClampedArray): Rgb {
  if (px.length % 4 === 0) {
    const v = wasm.call(2004, [u8(px)]);
    if (v !== NO_WASM) return [(v as number[])[0], (v as number[])[1], (v as number[])[2]];
  }
  return averageOfTs(px);
}

/** averageOf's TypeScript body. */
export function averageOfTs(px: Uint8ClampedArray): Rgb {
  const sum = [0, 0, 0, 0];
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3];
    for (let k = 0; k < 3; k++) sum[k] += px[i + k] * a;
    sum[3] += a;
  }
  return sum[3] ? [sum[0] / sum[3], sum[1] / sum[3], sum[2] / sum[3]] : [128, 128, 128];
}

/**
 * An image recoloured as SketchUp colorizes a texture: each pixel's hue, lightness and saturation moved by the difference
 * between the colour's and the image's average ("shift"), or its hue and saturation the colour's and its lightness moved
 * so ("tint"). `average` is the image's average colour (averageOf). Returns the recoloured pixels; the input is not changed.
 */
export function colorizePixels(px: Uint8ClampedArray, how: { readonly color: Rgb; readonly by: "shift" | "tint" }, average: Rgb): Uint8ClampedArray {
  if (px.length % 4 === 0) {
    const out = wasm.call(2003, [u8(px), how.by === "tint" ? 1 : 0, how.color[0], how.color[1], how.color[2], average[0], average[1], average[2]]);
    if (out !== NO_WASM) return new Uint8ClampedArray(out as Uint8Array);
  }
  return colorizePixelsTs(px, how, average);
}

/** colorizePixels' TypeScript body. */
export function colorizePixelsTs(px: Uint8ClampedArray, how: { readonly color: Rgb; readonly by: "shift" | "tint" }, average: Rgb): Uint8ClampedArray {
  const out = new Uint8ClampedArray(px);
  const [th, tl, ts] = hls(how.color[0], how.color[1], how.color[2]);
  const [ah, al, as] = hls(average[0], average[1], average[2]);
  for (let i = 0; i < px.length; i += 4) {
    const [ph, pl, ps] = hls(px[i], px[i + 1], px[i + 2]);
    const l = clamp01(pl + tl - al);
    const [r, gg, b] = how.by === "tint" ? rgb(th, l, ts) : rgb(ph + th - ah, l, clamp01(ps + ts - as));
    out[i] = r;
    out[i + 1] = gg;
    out[i + 2] = b;
  }
  return out;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** 0..255 channels as hue (0..1, round), lightness and saturation (0..1) */
function hls(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const hi = Math.max(r, g, b);
  const lo = Math.min(r, g, b);
  const l = (hi + lo) / 2;
  const d = hi - lo;
  if (d === 0) return [0, l, 0];
  const s = l > 0.5 ? d / (2 - hi - lo) : d / (hi + lo);
  const hue = hi === r ? (g - b) / d + (g < b ? 6 : 0) : hi === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hue / 6, l, s];
}

/** hls's inverse, the hue taken round */
function rgb(hue: number, l: number, s: number): [number, number, number] {
  hue -= Math.floor(hue);
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number): number => {
    t -= Math.floor(t);
    const v = t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
    return Math.round(v * 255);
  };
  return [channel(hue + 1 / 3), channel(hue), channel(hue - 1 / 3)];
}
