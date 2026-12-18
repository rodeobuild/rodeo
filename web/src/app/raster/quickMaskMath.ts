// Quick Mask's maths: a pixel selection as a greyscale picture and back (white = selected), the red
// tint each mask value gives, the grey a colour shows as while Quick Mask is on, and how a painted
// stroke settles into the mask. Pure data, no DOM, so quickMaskMath.check.ts runs it in node.

import { newRaster, type Mask, type Raster, type Rgb } from "@rodeo.build/raster/types";

/** The most tint: 50% red over a pixel that no selection covers (Photoshop's default). */
export const TINT_MAX = 0.5;

/** The mask value `v` (0 not selected to 255 selected) as a number between 0 and 255. */
function clampValue(v: number): number {
  return Math.min(255, Math.max(0, v));
}

/** How strongly the red tint covers a pixel whose mask value is `v`: all of TINT_MAX at 0, none at 255. */
export function tintAlpha(v: number): number {
  return TINT_MAX * (1 - clampValue(v) / 255);
}

/** The mask as a greyscale picture: each pixel's grey is how much of it is selected, fully opaque, so the paint modes paint it in greys. */
export function maskRaster(m: Mask): Raster {
  const r = newRaster(m.width, m.height);
  for (let i = 0; i < m.data.length; i++) {
    const v = m.data[i];
    const p = i * 4;
    r.data[p] = v;
    r.data[p + 1] = v;
    r.data[p + 2] = v;
    r.data[p + 3] = 255;
  }
  return r;
}

/** The selection a mask picture holds: its grey (the red part, the three are equal) is how much of each pixel is selected. */
export function selectionMask(r: Raster): Mask {
  const data = new Uint8Array(r.width * r.height);
  for (let i = 0; i < data.length; i++) data[i] = r.data[i * 4];
  return { width: r.width, height: r.height, data };
}

/** The red tint over a mask picture: pure red whose opacity is tintAlpha of each pixel's grey. */
export function tintRaster(r: Raster): Raster {
  const out = newRaster(r.width, r.height);
  for (let i = 0; i < r.width * r.height; i++) {
    const p = i * 4;
    out.data[p] = 255;
    out.data[p + 1] = 0;
    out.data[p + 2] = 0;
    out.data[p + 3] = Math.round(tintAlpha(r.data[p]) * 255);
  }
  return out;
}

/** The grey a colour shows as in Quick Mask: its brightness (luma), so black paints unselected and white selected. */
export function greyOf(c: Rgb): Rgb {
  const v = Math.round(0.299 * c.r + 0.587 * c.g + 0.114 * c.b);
  return { r: v, g: v, b: v };
}

/**
 * Settles a painted stroke into the mask, in place: a pixel the paint left opaque keeps its grey; a
 * pixel the stroke cleared (the Eraser) fades toward `erase`, the grey an erased pixel shows. After
 * it every pixel is opaque and its three parts are equal.
 */
export function settleStroke(r: Raster, erase: number): void {
  const e = clampValue(erase);
  for (let i = 0; i < r.width * r.height; i++) {
    const p = i * 4;
    const a = r.data[p + 3];
    const grey = a >= 255 ? r.data[p] : Math.round((r.data[p] * a + e * (255 - a)) / 255);
    r.data[p] = grey;
    r.data[p + 1] = grey;
    r.data[p + 2] = grey;
    r.data[p + 3] = 255;
  }
}
