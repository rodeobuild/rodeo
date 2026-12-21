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

// Held palettes (2026-12-21): the palette is kept in pdf.wasm under a key per palette object (a WeakMap from the array to
// a number, never reused; dropped with a FinalizationRegistry), so a colour sends its three channels and the key on the
// fast lane (op 259), not the palette again (the 1 KB copy that made one colour cost 2.96 µs routed against 0.44 µs TS).
// A key the module does not hold answers -1: the palette is held again and asked once more (a renewed module holds none).
const HOLD_OP = 256;
const DROP_OP = 257;
const HELD_NEAREST_OP = 259;

let nextKey = 1;
const keyOf = new WeakMap<readonly PaletteEntry[], number>();
const asked = new WeakSet<readonly PaletteEntry[]>();
const registry = new FinalizationRegistry<number>((key) => {
  wasm.fastNumber(DROP_OP, [key]);
});
const HELD_IN = new Float64Array(4);

/**
 * The palette index nearest one colour (channels 0..1), against the palette held in the module under its key. The same
 * answer as nearestColoursTs to the bit; the TypeScript answers when the module is not in use.
 */
export function nearestColourHeld(palette: readonly PaletteEntry[], r: number, g: number, b: number): number {
  let key = keyOf.get(palette);
  let fresh = false;
  if (key === undefined) {
    // the first colour of a palette is searched in TypeScript (a palette held for one colour costs more than the scan);
    // the second holds it
    if (!asked.has(palette)) {
      asked.add(palette);
      return nearestOneTs(palette, r, g, b);
    }
    key = nextKey++;
    keyOf.set(palette, key);
    registry.register(palette, key);
    fresh = true;
  }
  if (!fresh) {
    HELD_IN[0] = key;
    HELD_IN[1] = r;
    HELD_IN[2] = g;
    HELD_IN[3] = b;
    const out = wasm.fastNumber(HELD_NEAREST_OP, HELD_IN);
    if (typeof out === "number" && out !== -1) return out;
    if (out !== -1 && typeof out !== "number") return nearestOneTs(palette, r, g, b);
  }
  // not held yet, or renewed away: hold the palette (key first, then its flat quads) and ask once more
  const held = new Float64Array(1 + palette.length * 4);
  held[0] = key;
  palette.forEach((p, i) => {
    held[1 + 4 * i] = p.index;
    held[2 + 4 * i] = p.r;
    held[3 + 4 * i] = p.g;
    held[4 + 4 * i] = p.b;
  });
  if (wasm.fastNumber(HOLD_OP, held) === NO_WASM) return nearestOneTs(palette, r, g, b);
  HELD_IN[0] = key;
  HELD_IN[1] = r;
  HELD_IN[2] = g;
  HELD_IN[3] = b;
  const out = wasm.fastNumber(HELD_NEAREST_OP, HELD_IN);
  return typeof out === "number" && out !== -1 ? out : nearestOneTs(palette, r, g, b);
}

/** nearestColoursTs for one colour (channels 0..1): the index of the nearest palette colour. */
function nearestOneTs(palette: readonly PaletteEntry[], r: number, g: number, b: number): number {
  return nearestColoursTs(palette, Float64Array.of(r, g, b))[0]!;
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
