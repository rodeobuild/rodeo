import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
// The pixels Rodeo's bitmap tools work on (raster/): an image object's picture decoded to RGBA, a
// selection's mask over it, and colours. Pure data and small helpers; no DOM here, so the maths in
// adjust/, filters/, paint/ and select/ runs in node checks (`npx tsx <file>.check.ts` from web/).

/** A picture's pixels: width × height, four bytes each (R, G, B, alpha; alpha not premultiplied), top row first. */
export interface Raster {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

/** How much of each pixel is selected, 0 (none) to 255 (all), width × height, top row first. */
export interface Mask {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** A colour, each part 0–255. */
export interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/** A rectangle of pixels: its top-left pixel and its size. */
export interface PixelRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** A clear raster `width` × `height`. */
export function newRaster(width: number, height: number): Raster {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

/** A copy of `r` that can be changed without changing it. */
export function cloneRaster(r: Raster): Raster {
  return { width: r.width, height: r.height, data: new Uint8ClampedArray(r.data) };
}

/** A mask `width` × `height` with every pixel `fill` (0, nothing selected, by default). */
export function newMask(width: number, height: number, fill = 0): Mask {
  const data = new Uint8Array(width * height);
  if (fill) data.fill(fill);
  return { width, height, data };
}

/** A copy of `m`. */
export function cloneMask(m: Mask): Mask {
  return { width: m.width, height: m.height, data: new Uint8Array(m.data) };
}

/** The smallest rectangle holding every pixel of `m` above 0, or null when nothing is selected. */
export function maskBounds(m: Mask): PixelRect | null {
  if (Number.isInteger(m.width) && m.width > 0 && Number.isInteger(m.height) && m.height > 0 && m.data.length === m.width * m.height) {
    const out = wasm.call(909, [m.data, m.width, m.height]);
    if (out !== NO_WASM) {
      const v = out as Float64Array;
      return v[0] === 1 ? { x: v[1], y: v[2], w: v[3], h: v[4] } : null;
    }
  }
  return maskBoundsTs(m);
}

/** maskBounds' TypeScript body. */
export function maskBoundsTs(m: Mask): PixelRect | null {
  let x0 = m.width;
  let y0 = m.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < m.height; y++) {
    const row = y * m.width;
    for (let x = 0; x < m.width; x++) {
      if (m.data[row + x] === 0) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** "#rrggbb" for a colour. */
export function hexOf(c: Rgb): string {
  const two = (v: number): string => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0");
  return `#${two(c.r)}${two(c.g)}${two(c.b)}`;
}

/** The colour of "#rrggbb" (or "#rgb"); black for anything else. */
export function rgbOf(hex: string): Rgb {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(hex.trim());
  if (!m) return { r: 0, g: 0, b: 0 };
  const s = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return { r: Number.parseInt(s.slice(0, 2), 16), g: Number.parseInt(s.slice(2, 4), 16), b: Number.parseInt(s.slice(4, 6), 16) };
}

/** A pixel's luminance, 0–255 (Rec. 601 weights, as Photoshop's Luminosity and Grayscale use). */
export function luma(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}
