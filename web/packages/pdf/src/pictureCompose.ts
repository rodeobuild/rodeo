// A picture's transparency made into pixels: a soft mask's RGBA for the canvas (pdfPage.ts's expansion before its
// destination-in composite), and the no-canvas composite of a cut picture with its mask (pdfPage.ts's
// pictureWithoutCanvas). The routed forms are pdf.wasm's operations 165 and 166 (rust/src/picture_mask.rs), which must
// give the same bytes; the *Ts bodies are the TypeScript they fall back to. No DOM, no Node.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** A mask: its size, and its bytes (one per pixel, 0 to 255). */
export interface PictureMask {
  readonly width: number;
  readonly height: number;
  readonly bytes: Uint8Array;
}

/**
 * A soft mask as RGBA for the canvas: the alpha of each mask pixel in the alpha channel, the colour channels zero.
 * Bytes past the mask's size are left out, as a typed array's writes past its end are.
 */
export function maskRgba(alpha: Uint8Array, width: number, height: number): Uint8ClampedArray<ArrayBuffer> {
  const got = wasm.call(165, [alpha, width, height]);
  if (got === NO_WASM) return maskRgbaTs(alpha, width, height);
  const bytes = got as Uint8Array;
  const out = new Uint8ClampedArray(bytes.length);
  out.set(bytes);
  return out;
}

/** maskRgba in TypeScript. */
export function maskRgbaTs(alpha: Uint8Array, width: number, height: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < alpha.length; i++) out[i * 4 + 3] = alpha[i]!;
  return out;
}

/**
 * The cut of a decoded picture (`rgba`, width by height, RGBA) from (x0, y0), cw by ch, with its transparency: the
 * picture's own alpha, or with a mask, the picture's alpha times the mask sampled over the whole picture and rounded.
 * The result is RGBA, cw * ch * 4 bytes.
 */
export function composeCut(
  rgba: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  cw: number,
  ch: number,
  mask: PictureMask | undefined,
): Uint8Array {
  const got = wasm.call(166, [rgba, width, height, x0, y0, cw, ch, mask ? 1 : 0, mask ? mask.bytes : new Uint8Array(0), mask ? mask.width : 0, mask ? mask.height : 0]);
  return got === NO_WASM ? composeCutTs(rgba, width, height, x0, y0, cw, ch, mask) : (got as Uint8Array);
}

/** composeCut in TypeScript: the same steps, pixel by pixel. */
export function composeCutTs(
  rgba: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  cw: number,
  ch: number,
  mask: PictureMask | undefined,
): Uint8Array {
  const out = new Uint8Array(cw * ch * 4);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const i = ((y0 + y) * width + x0 + x) * 4;
      const o = (y * cw + x) * 4;
      out[o] = rgba[i]!;
      out[o + 1] = rgba[i + 1]!;
      out[o + 2] = rgba[i + 2]!;
      const own = rgba[i + 3]!;
      out[o + 3] = mask ? Math.round((own * sampleMask(mask, x0 + x, y0 + y, width, height)) / 255) : own;
    }
  }
  return out;
}

/** The mask's value (0 to 255) at picture pixel (x, y) of a width by height picture, the mask stretched over the whole picture. */
export function sampleMask(mask: PictureMask, x: number, y: number, width: number, height: number): number {
  const { width: mw, height: mh, bytes } = mask;
  const fx = Math.min(mw - 1, Math.max(0, ((x + 0.5) * mw) / width - 0.5));
  const fy = Math.min(mh - 1, Math.max(0, ((y + 0.5) * mh) / height - 0.5));
  const ax = Math.floor(fx);
  const ay = Math.floor(fy);
  const bx = Math.min(mw - 1, ax + 1);
  const by = Math.min(mh - 1, ay + 1);
  const tx = fx - ax;
  const ty = fy - ay;
  const top = bytes[ay * mw + ax]! * (1 - tx) + bytes[ay * mw + bx]! * tx;
  const bottom = bytes[by * mw + ax]! * (1 - tx) + bytes[by * mw + bx]! * tx;
  return top * (1 - ty) + bottom * ty;
}
