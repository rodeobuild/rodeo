// The arithmetic of Content-Aware Move (contentMove.ts), with no DOM: shifting a selection's mask
// and the picture's pixels by whole pixels, feathering the patch's edge (its width follows
// Structure), adapting the patch's mean colour toward its surroundings (Color), and laying the
// patch over the picture. Pure: `npx tsx` runs contentMoveMath.check.ts from web/.

import { inpaint } from "@rodeo.build/raster/inpaint";
import { cloneRaster, newMask, newRaster, type Mask, type Raster } from "@rodeo.build/raster/types";

/** The feather's width in pixels for a Structure of 1 (blends most) to 7 (keeps the shape most). */
export function featherRadius(structure: number): number {
  const s = Math.min(7, Math.max(1, Math.round(structure)));
  return Math.round(1.5 * (8 - s));
}

/** A mask moved by (dx, dy) whole pixels (dy grows downward, as pixel rows do). Pixels moved off the picture are lost. */
export function shiftMask(m: Mask, dx: number, dy: number): Mask {
  const out = newMask(m.width, m.height);
  for (let y = 0; y < m.height; y++) {
    const sy = y - dy;
    if (sy < 0 || sy >= m.height) continue;
    for (let x = 0; x < m.width; x++) {
      const sx = x - dx;
      if (sx < 0 || sx >= m.width) continue;
      out.data[y * m.width + x] = m.data[sy * m.width + sx];
    }
  }
  return out;
}

/** A picture moved by (dx, dy) whole pixels; the space it leaves is clear (alpha 0). */
export function shiftRaster(r: Raster, dx: number, dy: number): Raster {
  const out = newRaster(r.width, r.height);
  for (let y = 0; y < r.height; y++) {
    const sy = y - dy;
    if (sy < 0 || sy >= r.height) continue;
    for (let x = 0; x < r.width; x++) {
      const sx = x - dx;
      if (sx < 0 || sx >= r.width) continue;
      const s = (sy * r.width + sx) * 4;
      const i = (y * r.width + x) * 4;
      out.data[i] = r.data[s];
      out.data[i + 1] = r.data[s + 1];
      out.data[i + 2] = r.data[s + 2];
      out.data[i + 3] = r.data[s + 3];
    }
  }
  return out;
}

/** The box a mask's selected pixels fill, as whole pixels (x0, y0 inclusive, x1, y1 exclusive), or null when none. */
export function maskRect(m: Mask): { x0: number; y0: number; x1: number; y1: number } | null {
  let x0 = m.width;
  let y0 = m.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < m.height; y++) {
    for (let x = 0; x < m.width; x++) {
      if (m.data[y * m.width + x] === 0) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

/** A box blur of `src` (width × height) with radius `r`, by running sums: the mean over the (2r + 1)² pixels round each one, edges clamped. */
export function boxBlur(src: Float32Array, width: number, height: number, r: number): Float32Array {
  if (r <= 0) return Float32Array.from(src);
  const tmp = new Float32Array(width * height);
  const out = new Float32Array(width * height);
  const n = 2 * r + 1;
  // horizontal pass
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += src[row + Math.min(width - 1, Math.max(0, k))];
    for (let x = 0; x < width; x++) {
      tmp[row + x] = sum / n;
      sum += src[row + Math.min(width - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  // vertical pass
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += tmp[Math.min(height - 1, Math.max(0, k)) * width + x];
    for (let y = 0; y < height; y++) {
      out[y * width + x] = sum / n;
      sum += tmp[Math.min(height - 1, y + r + 1) * width + x] - tmp[Math.max(0, y - r) * width + x];
    }
  }
  return out;
}

/**
 * The patch's alpha, 0 to 1: the mask's box blur by the feather radius, doubled and capped at 1, so
 * the patch is solid from its edge inward and fades out over about `radius` pixels beyond it.
 */
export function featherAlpha(m: Mask, radius: number): Float32Array {
  const a = new Float32Array(m.data.length);
  for (let i = 0; i < a.length; i++) a[i] = m.data[i] / 255;
  if (radius <= 0) return a;
  const b = boxBlur(a, m.width, m.height, radius);
  for (let i = 0; i < b.length; i++) b[i] = Math.min(1, 2 * b[i]);
  return b;
}

/**
 * Lays `patch` over `dst` where `alpha` (0 to 1) says, the patch's mean colour moved toward the
 * colour round it by `color` / 10 (Color 0 keeps the patch's own colour, 10 takes the surroundings').
 * The surroundings are the pixels of `dst` just outside the patch, found from the blurred alpha.
 * Returns a new raster the size of `dst`; outside the alpha the picture is `dst` unchanged.
 */
export function blendPatch(dst: Raster, patch: Raster, alpha: Float32Array, radius: number, color: number): Raster {
  const { width: w, height: h } = dst;
  if (patch.width !== w || patch.height !== h || alpha.length !== w * h) throw new Error("blendPatch: the pictures and alpha differ in size");
  const n = w * h;
  // the surroundings: where the alpha has spread but is not the patch itself
  const near = boxBlur(alpha, w, h, Math.max(2, radius * 2));
  const ring = new Float32Array(n);
  for (let p = 0; p < n; p++) ring[p] = (1 - alpha[p]) * Math.min(1, near[p] * 4);
  const k = Math.min(10, Math.max(0, color)) / 10;
  const out = cloneRaster(dst);
  for (let c = 0; c < 3; c++) {
    let pw = 0;
    let ps = 0;
    let dw = 0;
    let ds = 0;
    for (let p = 0; p < n; p++) {
      const a = alpha[p];
      if (a > 0) {
        pw += a;
        ps += a * patch.data[p * 4 + c];
      }
      const rw = ring[p];
      if (rw > 0) {
        dw += rw;
        ds += rw * dst.data[p * 4 + c];
      }
    }
    const shift = pw > 0 && dw > 0 ? k * (ds / dw - ps / pw) : 0;
    for (let p = 0; p < n; p++) {
      const a = alpha[p];
      if (a <= 0) continue;
      const i = p * 4 + c;
      const own = patch.data[i] + shift;
      const v = dst.data[i] + a * (own - dst.data[i]);
      out.data[i] = Math.min(255, Math.max(0, Math.round(v)));
    }
  }
  // alpha of the patch is kept as the picture's own: opaque where the patch lies over it
  for (let p = 0; p < n; p++) {
    const a = alpha[p];
    if (a <= 0) continue;
    out.data[p * 4 + 3] = Math.max(dst.data[p * 4 + 3], Math.round(a * 255));
  }
  return out;
}

/** What a move does: Move fills the hole it leaves (`fill`), Extend keeps the original; `sample` is the picture the hole is filled from (Sample All Layers), else the picture itself. */
export interface MoveOpts {
  readonly fill: boolean;
  readonly structure: number;
  readonly color: number;
  readonly sample?: Raster;
}

/**
 * The picture after a Content-Aware Move of the pixels in `mask` by (dx, dy) whole pixels: the hole
 * they leave is filled from the pixels round it (Move only), then the moved pixels are laid at their
 * new place with the edge blended into what is there (blendPatch). Returns a new raster; `src` is not changed.
 */
export function movePicture(src: Raster, mask: Mask, dx: number, dy: number, o: MoveOpts): Raster {
  const { width: w, height: h } = src;
  let base = cloneRaster(src);
  if (o.fill) {
    // the hole is filled in a copy of the sampled picture, then its colours go where the selection was
    const fillFrom = cloneRaster(o.sample ?? src);
    inpaint(fillFrom, mask);
    for (let p = 0; p < w * h; p++) {
      if (mask.data[p] === 0) continue;
      for (let c = 0; c < 3; c++) base.data[p * 4 + c] = fillFrom.data[p * 4 + c];
    }
  }
  // the patch: the picture with the selected pixels laid at their new place
  const patch = cloneRaster(base);
  for (let y = 0; y < h; y++) {
    const ny = y + dy;
    if (ny < 0 || ny >= h) continue;
    for (let x = 0; x < w; x++) {
      const nx = x + dx;
      if (nx < 0 || nx >= w || mask.data[y * w + x] === 0) continue;
      const s = (y * w + x) * 4;
      const t = (ny * w + nx) * 4;
      patch.data[t] = src.data[s];
      patch.data[t + 1] = src.data[s + 1];
      patch.data[t + 2] = src.data[s + 2];
      patch.data[t + 3] = src.data[s + 3];
    }
  }
  const alpha = featherAlpha(shiftMask(mask, dx, dy), featherRadius(o.structure));
  return blendPatch(base, patch, alpha, featherRadius(o.structure), o.color);
}
