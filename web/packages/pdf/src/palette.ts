// The drawing's colour nearest each colour, by palette index (the editor's colorMatcher in app/pdfImport.ts, which reads the
// session palette and calls this). Routed through pdf.wasm's operation 254 (rust/src/palette.rs) with this body as the
// fallback. Palette entries are [index, r, g, b] (channels 0 to 255); colours are [r, g, b] (channels 0 to 1).

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export interface PaletteEntry {
  index: number;
  r: number;
  g: number;
  b: number;
}

/** The palette index nearest each colour, one per colour; the module answers when it is in use. */
export function nearestColours(palette: readonly PaletteEntry[], colours: Float64Array): Float64Array {
  const flat = new Float64Array(palette.length * 4);
  palette.forEach((p, i) => {
    flat[4 * i] = p.index;
    flat[4 * i + 1] = p.r;
    flat[4 * i + 2] = p.g;
    flat[4 * i + 3] = p.b;
  });
  const got = wasm.call(254, [flat, colours]);
  return got === NO_WASM ? nearestColoursTs(palette, colours) : Float64Array.from(got as ArrayLike<number>);
}

/** nearestColours in TypeScript (the fallback, and the reference the module is checked against). */
export function nearestColoursTs(palette: readonly PaletteEntry[], colours: Float64Array): Float64Array {
  const out = new Float64Array(colours.length / 3);
  for (let k = 0; k < out.length; k++) {
    const r = Math.round(colours[3 * k] * 255);
    const g = Math.round(colours[3 * k + 1] * 255);
    const b = Math.round(colours[3 * k + 2] * 255);
    let d = Infinity;
    let best = 0;
    for (const p of palette) {
      const e = (p.r - r) ** 2 + (p.g - g) ** 2 + (p.b - b) ** 2;
      if (e < d) {
        d = e;
        best = p.index;
      }
    }
    out[k] = best;
  }
  return out;
}
