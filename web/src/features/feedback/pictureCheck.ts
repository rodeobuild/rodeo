// Tells a picture that came out one colour (a screenshot drawn blank: all black on WebKit, once, for a 3D view at 2.5x)
// from a real one. Pure: it reads the RGBA pixels of a picture drawn small, so a check can run it without a browser.

/** The most a channel may differ across the picture and still count as one colour (JPEG noise, a faint gradient). */
const SPREAD = 3;

/**
 * True when every sampled pixel is one colour. `rgba` is the picture's pixels (4 bytes each), `width` its width;
 * every `step`-th pixel is looked at, so a large picture costs little.
 */
export function oneColour(rgba: Uint8Array | Uint8ClampedArray, width: number, step = 4): boolean {
  const pixels = rgba.length / 4;
  if (pixels === 0 || width <= 0) return true;
  const stride = Math.max(1, step);
  const lo = [255, 255, 255];
  const hi = [0, 0, 0];
  let seen = false;
  for (let p = 0; p < pixels; p += 1) {
    const x = p % width;
    const y = Math.floor(p / width);
    if (x % stride !== 0 || y % stride !== 0) continue;
    const i = p * 4;
    for (let c = 0; c < 3; c++) {
      const v = rgba[i + c]!;
      if (v < lo[c]!) lo[c] = v;
      if (v > hi[c]!) hi[c] = v;
    }
    seen = true;
  }
  if (!seen) return true;
  return hi[0]! - lo[0]! <= SPREAD && hi[1]! - lo[1]! <= SPREAD && hi[2]! - lo[2]! <= SPREAD;
}
