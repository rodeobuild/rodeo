// A picture's colours and alpha from the same picture drawn on black and on white (Render Bitmap's "unmixed" step),
// pure so unmixedWasm.check.ts covers it. Pixels are RGBA bytes, row by row, as ImageData keeps them.

import { NO_WASM } from "@rodeo.build/format";
import { u8 } from "./adjust/color.ts";
import { wasm } from "./wasm.ts";

/** A picture's pixels: its size and its RGBA bytes (an ImageData has this shape). */
export interface PixelsOf {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

/**
 * The picture's colours and alpha from `black` and `white`, the same picture drawn on each, as RGBA bytes of the same size.
 * One call to the module for the whole picture (rust/src/pixels.rs, op 2001), else the TypeScript body.
 */
export function unmixedData(black: PixelsOf, white: PixelsOf): Uint8ClampedArray {
  if (black.data.length === white.data.length && black.data.length === black.width * black.height * 4) {
    const bytes = wasm.call(2001, [u8(black.data), u8(white.data), black.width, black.height]);
    if (bytes !== NO_WASM) return new Uint8ClampedArray(bytes as Uint8Array);
  }
  return unmixedDataTs(black, white);
}

/** unmixedData's TypeScript body. */
export function unmixedDataTs(black: PixelsOf, white: PixelsOf): Uint8ClampedArray {
  const out = new Uint8ClampedArray(black.width * black.height * 4);
  const b = black.data;
  const w = white.data;
  const o = out;
  for (let i = 0; i < b.length; i += 4) {
    // a pixel shows a part `1 - alpha` of the background: white less black is that part of 255
    const shown = (w[i] - b[i] + w[i + 1] - b[i + 1] + w[i + 2] - b[i + 2]) / 3;
    const alpha = Math.max(0, Math.min(255, 255 - shown));
    o[i + 3] = Math.round(alpha);
    if (alpha < 1) continue;
    for (let c = 0; c < 3; c++) o[i + c] = Math.max(0, Math.min(255, Math.round((b[i + c] * 255) / alpha)));
  }
  return out;
}
