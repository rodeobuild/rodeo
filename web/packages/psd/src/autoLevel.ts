// Auto-Level (the editor's imageAdjust.ts): the Exposure and Contrast that stretch a picture's lightness, its darkest and
// lightest half percent left out, to nearly black and white; zero for a flat picture. One histogram pass over the RGBA
// bytes, then the gain. The pass and the maths run in psd.wasm (rust/src/auto_level.rs, operation 15) once the program
// hands the module over; the TypeScript body is the reference and the fallback.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** stops of light at Exposure ±100 */
const STOPS = 2;

/** Auto-Level in TypeScript (the reference for operation 15). */
export function autoLevelTs(px: Uint8ClampedArray): { exposure: number; contrast: number } {
  const counts = new Uint32Array(256);
  let n = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] === 0) continue;
    counts[Math.round(0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2])]++;
    n++;
  }
  if (!n) return { exposure: 0, contrast: 0 };
  const at = (fraction: number): number => {
    let seen = 0;
    for (let v = 0; v < 256; v++) {
      seen += counts[v];
      if (seen >= fraction * n) return v / 255;
    }
    return 1;
  };
  const lo = at(0.005);
  const hi = at(0.995);
  if (hi - lo < 0.02) return { exposure: 0, contrast: 0 };
  // (c·gain − ½)·k + ½ takes lo to `black` and hi to `white`
  const black = 0.02;
  const white = 0.98;
  const gk = (white - black) / (hi - lo);
  const k = 2 * (lo * gk - black + 0.5);
  if (!(k > 0)) return { exposure: 0, contrast: 0 };
  const gain = gk / k;
  const clamp = (x: number): number => Math.round(Math.min(100, Math.max(-100, x)));
  return {
    exposure: clamp((Math.log2(gain) / STOPS) * 100),
    contrast: clamp(k >= 1 ? ((k - 1) / 2) * 100 : ((k - 1) / 0.75) * 100),
  };
}

/** Auto-Level, in psd.wasm when the program has handed it over (operation 15). */
export function autoLevel(px: Uint8ClampedArray): { exposure: number; contrast: number } {
  // the module takes Uint8Array bytes, not clamped ones: the same bytes, viewed
  const got = wasm.call(15, { px: new Uint8Array(px.buffer, px.byteOffset, px.byteLength) });
  return got === NO_WASM ? autoLevelTs(px) : (got as { exposure: number; contrast: number });
}
