// The arithmetic of Content-Aware Move (contentMove.ts), with no DOM: shifting a selection's mask
// and the picture's pixels by whole pixels, feathering the patch's edge (its width follows
// Structure), adapting the patch's mean colour toward its surroundings (Color), and laying the
// patch over the picture. Pure: `npx tsx` runs contentMoveMath.check.ts from web/.

import { NO_WASM } from "@rodeo.build/format";
import { u8 } from "./adjust/color.ts";
import { inpaint } from "./inpaint.ts";
import { wasm } from "./wasm.ts";
import { cloneRaster, newMask, newRaster, type Mask, type Raster } from "./types.ts";

/**
 * The largest blur radius, in pixels, any of these functions takes (boxBlur refuses more, in both bodies, and so does
 * everything that blurs through it): a radius of Infinity never finishes, and a huge one takes hours. blendPatch
 * blurs by twice its radius, so its radius is at most half this.
 */
export const MAX_BLUR_RADIUS = 4096;

/** The feather's width in pixels for a Structure of 1 (blends most) to 7 (keeps the shape most). */
export function featherRadius(structure: number): number {
  const s = Math.min(7, Math.max(1, Math.round(structure)));
  return Math.round(1.5 * (8 - s));
}

/** A mask moved by (dx, dy) whole pixels (dy grows downward, as pixel rows do). Pixels moved off the picture are lost. */
export function shiftMask(m: Mask, dx: number, dy: number): Mask {
  const { width: w, height: h } = m;
  // one call to the module for the whole mask (rust/src/picture_pass.rs, op 1901), for whole offsets and sizes
  if (Number.isInteger(dx) && Number.isInteger(dy) && w > 0 && h > 0 && m.data.length === w * h) {
    const bytes = wasm.call(1901, [m.data, w, h, dx, dy]);
    if (bytes !== NO_WASM) {
      const out = newMask(w, h);
      out.data.set(bytes as Uint8Array);
      return out;
    }
  }
  return shiftMaskTs(m, dx, dy);
}

/** shiftMask's TypeScript body. */
export function shiftMaskTs(m: Mask, dx: number, dy: number): Mask {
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
  const { width: w, height: h } = r;
  // one call to the module for the whole picture (rust/src/content_picture.rs, op 1803), for whole offsets and sizes
  if (Number.isInteger(dx) && Number.isInteger(dy) && w > 0 && h > 0 && r.data.length === w * h * 4) {
    const bytes = wasm.call(1803, [u8(r.data), w, h, dx, dy]);
    if (bytes !== NO_WASM) {
      const out = newRaster(w, h);
      out.data.set(bytes as Uint8Array);
      return out;
    }
  }
  return shiftRasterTs(r, dx, dy);
}

/** shiftRaster's TypeScript body. */
export function shiftRasterTs(r: Raster, dx: number, dy: number): Raster {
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
  const { width: w, height: h } = m;
  // one call to the module for the whole mask (rust/src/content_picture.rs, op 1802)
  if (Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 && m.data.length === w * h) {
    const f = wasm.call(1802, [m.data, w, h]);
    if (f !== NO_WASM) {
      const a = f as Float64Array;
      return a[0] === 0 ? null : { x0: a[1], y0: a[2], x1: a[3], y1: a[4] };
    }
  }
  return maskRectTs(m);
}

/** maskRect's TypeScript body. */
export function maskRectTs(m: Mask): { x0: number; y0: number; x1: number; y1: number } | null {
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
  // one call to the module for the whole picture (rust/src/content_move.rs, op 1201), for whole sizes and radii
  if (Number.isInteger(r) && r > 0 && r <= MAX_BLUR_RADIUS && Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 && src.length === width * height) {
    const out = wasm.call(1201, [src, width, height, r]);
    if (out !== NO_WASM) return out as Float32Array;
  }
  return boxBlurTs(src, width, height, r);
}

/** boxBlur's TypeScript body. A radius that is not finite, or above MAX_BLUR_RADIUS, is refused. */
export function boxBlurTs(src: Float32Array, width: number, height: number, r: number): Float32Array {
  if (!Number.isFinite(r) || r > MAX_BLUR_RADIUS) throw new RangeError(`boxBlur: the radius must be finite and at most ${MAX_BLUR_RADIUS}`);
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
  // one call to the module for the whole mask (rust/src/content_move.rs, op 1202)
  if (Number.isInteger(radius) && radius <= MAX_BLUR_RADIUS && m.width > 0 && m.height > 0 && m.data.length === m.width * m.height) {
    const out = wasm.call(1202, [u8(m.data), m.width, m.height, radius]);
    if (out !== NO_WASM) return out as Float32Array;
  }
  return featherAlphaTs(m, radius);
}

/** featherAlpha's TypeScript body. */
export function featherAlphaTs(m: Mask, radius: number): Float32Array {
  const a = new Float32Array(m.data.length);
  for (let i = 0; i < a.length; i++) a[i] = m.data[i] / 255;
  if (radius <= 0) return a;
  const b = boxBlurTs(a, m.width, m.height, radius);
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
  // one call to the module for the whole picture (rust/src/content_move.rs, op 1203)
  if (Number.isInteger(radius) && radius <= MAX_BLUR_RADIUS / 2 && Number.isFinite(color) && w > 0 && h > 0 && patch.width === w && patch.height === h && alpha.length === w * h && dst.data.length === w * h * 4 && patch.data.length === w * h * 4) {
    const bytes = wasm.call(1203, [u8(dst.data), u8(patch.data), w, h, alpha, radius, color]);
    if (bytes !== NO_WASM) {
      const out = newRaster(w, h);
      out.data.set(bytes as Uint8Array);
      return out;
    }
  }
  return blendPatchTs(dst, patch, alpha, radius, color);
}

/** blendPatch's TypeScript body. */
export function blendPatchTs(dst: Raster, patch: Raster, alpha: Float32Array, radius: number, color: number): Raster {
  const { width: w, height: h } = dst;
  if (patch.width !== w || patch.height !== h || alpha.length !== w * h) throw new Error("blendPatch: the pictures and alpha differ in size");
  const n = w * h;
  // the surroundings: where the alpha has spread but is not the patch itself
  const near = boxBlurTs(alpha, w, h, Math.max(2, radius * 2));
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
  const radius = featherRadius(o.structure);
  // the whole picture in one call to the module (rust/src/content_picture.rs, op 1801): the fill (inpaint and the
  // copy) and movePatchBlend's steps, for whole offsets and sizes; the sample only when it is the picture's size
  if (
    Number.isInteger(dx) && Number.isInteger(dy) && Math.abs(dx) <= w && Math.abs(dy) <= h && Number.isInteger(radius) && radius <= MAX_BLUR_RADIUS / 2 && Number.isFinite(o.color) &&
    w > 0 && h > 0 && src.data.length === w * h * 4 && mask.width === w && mask.height === h && mask.data.length === w * h &&
    (o.sample === undefined || (o.sample.width === w && o.sample.height === h && o.sample.data.length === w * h * 4))
  ) {
    const sample = o.fill && o.sample !== undefined ? u8(o.sample.data) : null;
    const bytes = wasm.call(1801, [u8(src.data), mask.data, sample, w, h, dx, dy, o.fill ? 1 : 0, radius, o.color]);
    if (bytes !== NO_WASM) {
      const out = newRaster(w, h);
      out.data.set(bytes as Uint8Array);
      return out;
    }
  }
  return movePictureTs(src, mask, dx, dy, o);
}

/** movePicture's TypeScript body. */
export function movePictureTs(src: Raster, mask: Mask, dx: number, dy: number, o: MoveOpts): Raster {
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
  return movePatchBlend(base, src, mask, dx, dy, featherRadius(o.structure), o.color);
}

/**
 * movePicture's last steps, in one call: the patch (the selected pixels of `src` laid at (dx, dy) over `base`), the
 * mask moved and feathered, and the patch blended over `base` (blendPatch). Returns a new raster the size of `base`.
 * One call to the module for the whole picture (rust/src/content_move.rs, op 1204), for whole offsets and sizes.
 */
export function movePatchBlend(base: Raster, src: Raster, mask: Mask, dx: number, dy: number, radius: number, color: number): Raster {
  const w = base.width;
  const h = base.height;
  // the offsets past one picture's size stay in TypeScript (the module works in 64-bit integers; both bodies move nothing there)
  if (Number.isInteger(dx) && Number.isInteger(dy) && Math.abs(dx) <= w && Math.abs(dy) <= h && Number.isInteger(radius) && radius <= MAX_BLUR_RADIUS / 2 && Number.isFinite(color) && w > 0 && h > 0 && src.width === w && src.height === h && mask.width === w && mask.height === h && base.data.length === w * h * 4 && src.data.length === w * h * 4 && mask.data.length === w * h) {
    const bytes = wasm.call(1204, [u8(base.data), u8(src.data), mask.data, w, h, dx, dy, radius, color]);
    if (bytes !== NO_WASM) {
      const out = newRaster(w, h);
      out.data.set(bytes as Uint8Array);
      return out;
    }
  }
  return movePatchBlendTs(base, src, mask, dx, dy, radius, color);
}

/** movePatchBlend's TypeScript body. */
export function movePatchBlendTs(base: Raster, src: Raster, mask: Mask, dx: number, dy: number, radius: number, color: number): Raster {
  const { width: w, height: h } = base;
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
  const alpha = featherAlphaTs(shiftMask(mask, dx, dy), radius);
  return blendPatchTs(base, patch, alpha, radius, color);
}
