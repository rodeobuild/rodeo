// The Perspective Crop tool's maths, pure so perspectiveMath.check.ts covers it: a 4-point
// homography (a square mapped onto a four-sided shape and back), 3 × 3 matrices, the bilinear
// resampling of a picture through a matrix, and the matrix that maps the new canvas's pixels back
// to a picture's pixels. Matrices are 9 numbers, row by row. Points are plain {x, y}.

import type { BBox } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { u8 } from "./adjust/color.ts";
import { wasm } from "./wasm.ts";
import type { Raster } from "./types.ts";
import { newRaster } from "./types.ts";

/** A point. */
export interface Pt {
  readonly x: number;
  readonly y: number;
}

/** A 3 × 3 matrix, row by row. */
export type Mat3 = readonly number[];

/** The identity matrix. */
export const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** a × b: the matrix that applies b then a. */
export function matMul(a: Mat3, b: Mat3): Mat3 {
  const out: number[] = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let k = 0; k < 3; k++) sum += a[r * 3 + k] * b[k * 3 + c];
      out[r * 3 + c] = sum;
    }
  }
  return out;
}

/** The point `m` maps (x, y) to (with the perspective divide). */
export function matApply(m: Mat3, x: number, y: number): Pt {
  const w = m[6] * x + m[7] * y + m[8];
  return { x: (m[0] * x + m[1] * y + m[2]) / w, y: (m[3] * x + m[4] * y + m[5]) / w };
}

/** The inverse of `m`, or null when it has none (a flat shape). */
export function matInverse(m: Mat3): Mat3 | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-300) return null;
  const inv = 1 / det;
  return [A * inv, -(b * i - c * h) * inv, (b * f - c * e) * inv, B * inv, (a * i - c * g) * inv, -(a * f - c * d) * inv, C * inv, -(a * h - b * g) * inv, (a * e - b * d) * inv];
}

/**
 * The homography mapping the four points `src` onto the four points `dst` (in order): a 3 × 3
 * matrix H with dst = H · src, perspective included. Null when the points are degenerate.
 */
export function homographyFrom4(src: readonly Pt[], dst: readonly Pt[]): Mat3 | null {
  // eight equations in h0..h7 (h8 = 1): one pair per point
  const rows: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const { x: u, y: v } = src[i];
    const { x, y } = dst[i];
    rows.push([u, v, 1, 0, 0, 0, -u * x, -v * x, x]);
    rows.push([0, 0, 0, u, v, 1, -u * y, -v * y, y]);
  }
  const sol = solveLinear(rows);
  if (!sol) return null;
  const H: Mat3 = [sol[0], sol[1], sol[2], sol[3], sol[4], sol[5], sol[6], sol[7], 1];
  // a solution that sends a corner to infinity (two corners the same, say) is no homography
  const scale = Math.max(1, ...dst.map((p) => Math.hypot(p.x, p.y)));
  for (let i = 0; i < 4; i++) {
    const p = matApply(H, src[i].x, src[i].y);
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || Math.hypot(p.x - dst[i].x, p.y - dst[i].y) > 1e-6 * scale) return null;
  }
  return H;
}

/** Solves an n × (n + 1) augmented system by Gaussian elimination with partial pivoting; null when singular. */
function solveLinear(rows: number[][]): number[] | null {
  const n = rows.length;
  const a = rows.map((r) => [...r]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    if (Math.abs(a[pivot][col]) < 1e-12) return null;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = a[r][col] / a[col][col];
      if (f === 0) continue;
      for (let k = col; k <= n; k++) a[r][k] -= f * a[col][k];
    }
  }
  return a.map((r, i) => r[n] / r[i]);
}

/** The four corners of a `w` × `h` rectangle, top-left first, clockwise on screen (y down). */
export function rectCorners(w: number, h: number): Pt[] {
  return [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ];
}

/** True when the four corners (in order) make a convex shape with no crossing sides. */
export function isConvex(q: readonly Pt[]): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const c = q[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-12) return false;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/**
 * The size a four-sided shape (corners top-left, top-right, bottom-right, bottom-left) stands for:
 * the average of each pair of opposite sides, in the same units as the corners.
 */
export function quadSize(q: readonly Pt[]): { readonly w: number; readonly h: number } {
  const top = dist(q[0], q[1]);
  const bottom = dist(q[3], q[2]);
  const left = dist(q[0], q[3]);
  const right = dist(q[1], q[2]);
  return { w: (top + bottom) / 2, h: (left + right) / 2 };
}

function dist(a: Pt, b: Pt): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** The matrix taking a point in a picture's drawing box to its pixel (row 0 at the top of the box). */
export function pixelOfBox(box: BBox, w: number, h: number): Mat3 {
  const sx = w / (box.x1 - box.x0);
  const sy = h / (box.y1 - box.y0);
  return [sx, 0, -box.x0 * sx, 0, -sy, box.y1 * sy, 0, 0, 1];
}

/**
 * The matrix taking a pixel of the new canvas (`outW` × `outH`, its top-left first) to a pixel of
 * a picture `pw` × `ph` laid over `box`. The canvas is the shape `quad` (corners top-left first,
 * in drawing units), so its corners land on the shape's. Null when the shape is degenerate.
 */
export function cropMatrix(quad: readonly Pt[], outW: number, outH: number, box: BBox, pw: number, ph: number): Mat3 | null {
  const toShape = homographyFrom4(rectCorners(outW, outH), quad);
  if (!toShape) return null;
  return matMul(pixelOfBox(box, pw, ph), toShape);
}

/**
 * A picture resampled through `m`: each pixel of the `w` × `h` result is sampled (bilinearly, with
 * the colours weighted by alpha) at `m` applied to its centre, where `m` maps the result's pixel
 * space to `src`'s pixel space (pixel i spans [i, i+1)). Pixels that land off the picture are clear.
 */
export function warpRaster(src: Raster, w: number, h: number, m: Mat3): Raster {
  // one call to the module for the whole picture (rust/src/perspective.rs, op 1101), when the sizes are whole and the source is a picture
  if (src.width > 0 && src.height > 0 && src.data.length === src.width * src.height * 4 && Number.isInteger(w) && w >= 0 && Number.isInteger(h) && h >= 0 && m.length === 9) {
    const bytes = wasm.call(1101, [u8(src.data), src.width, src.height, w, h, m]);
    if (bytes !== NO_WASM) {
      const out = newRaster(w, h);
      out.data.set(bytes as Uint8Array);
      return out;
    }
  }
  return warpRasterTs(src, w, h, m);
}

/** warpRaster's TypeScript body. */
export function warpRasterTs(src: Raster, w: number, h: number, m: Mat3): Raster {
  const out = newRaster(w, h);
  const sw = src.width;
  const sh = src.height;
  const sd = src.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = matApply(m, x + 0.5, y + 0.5);
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      if (p.x < 0 || p.y < 0 || p.x > sw || p.y > sh) continue;
      const fx = p.x - 0.5;
      const fy = p.y - 0.5;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;
      const xa = Math.min(Math.max(x0, 0), sw - 1);
      const xb = Math.min(Math.max(x0 + 1, 0), sw - 1);
      const ya = Math.min(Math.max(y0, 0), sh - 1);
      const yb = Math.min(Math.max(y0 + 1, 0), sh - 1);
      const taps: [number, number, number][] = [
        [xa, ya, (1 - tx) * (1 - ty)],
        [xb, ya, tx * (1 - ty)],
        [xa, yb, (1 - tx) * ty],
        [xb, yb, tx * ty],
      ];
      let alpha = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      for (const [ix, iy, wt] of taps) {
        const i = (iy * sw + ix) * 4;
        const wa = wt * sd[i + 3];
        alpha += wa;
        r += wa * sd[i];
        g += wa * sd[i + 1];
        b += wa * sd[i + 2];
      }
      if (alpha <= 0) continue;
      const o = (y * w + x) * 4;
      out.data[o] = Math.round(r / alpha);
      out.data[o + 1] = Math.round(g / alpha);
      out.data[o + 2] = Math.round(b / alpha);
      out.data[o + 3] = Math.round(alpha);
    }
  }
  return out;
}
