// Vectorworks' image effects worked on a picture's pixels (imageEffects.ts is the dialog): the pixel maths is in
// @rodeo.build/psd (imageEffects.ts, psd.wasm once started), re-exported here. Auto-Level, which picks Exposure and
// Contrast from the picture, stays here: one pass over the picture when it is clicked.

export { applyEffects, isPlain, needsAlpha, NO_EFFECTS, type ImageEffects } from "@rodeo.build/psd/imageEffects";

/** stops of light at Exposure ±100 */
const STOPS = 2;

/** Auto-Level: the Exposure and Contrast that stretch the picture's lightness (its darkest and lightest half percent left out) to nearly black and white; zero for a flat picture. */
export function autoLevel(px: Uint8ClampedArray): { exposure: number; contrast: number } {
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
