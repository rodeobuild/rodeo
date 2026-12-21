// The Pixelate menu's whole-picture passes: Color Halftone, Crystallize, Fragment, Mezzotint, Mosaic and Pointillize.
// Each pass is one call to the module (rust/src/filters_pixelate.rs, module 32, ops 3201 to 3206) when the picture and
// the destination are the same size and whole pixels; the TypeScript bodies are the fallback and the check's reference.
// Facet is the median (filters/noise.ts) and is not here.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "../wasm.ts";
import type { Raster } from "../types.ts";
import { clamp255, clampInt, hash01, toPremul, writeStraight, type Buf } from "./convolve.ts";

/** Whether a pass can go to the module: the destination has the picture's bytes, and both are whole pixels. */
function routable(src: Raster, dst: Raster): boolean {
  const s = src.data;
  return s.length > 0 && s.length % 4 === 0 && dst.data.length === s.length;
}

/** The picture's bytes as a Uint8Array view (what the module takes). */
function u8(d: Uint8ClampedArray): Uint8Array {
  return new Uint8Array(d.buffer, d.byteOffset, d.length);
}

/** Color Halftone: four screens of cyan, magenta, yellow and black dots, on white paper (`angles` in degrees). */
export function colorHalftonePass(src: Raster, dst: Raster, maxR: number, angles: readonly [number, number, number, number]): void {
  if (routable(src, dst)) {
    // one call to the module (op 3201)
    const out = wasm.call(3201, [u8(src.data), src.width, src.height, maxR, angles[0], angles[1], angles[2], angles[3]]);
    if (out !== NO_WASM) {
      dst.data.set(out as Uint8Array);
      return;
    }
  }
  colorHalftoneTs(src, dst, maxR, angles);
}

/** One ink's screen: the cell grid at an angle, with each cell's ink amount (0–1) at its centre. */
interface Screen {
  readonly cos: number;
  readonly sin: number;
  readonly cell: number;
  readonly i0: number;
  readonly j0: number;
  readonly nj: number;
  readonly vals: Float32Array;
}

/** The screen for one ink (`ink` 0 cyan, 1 magenta, 2 yellow, 3 black) over the picture. */
function makeScreen(src: Raster, angleDeg: number, cell: number, ink: number): Screen {
  const w = src.width;
  const h = src.height;
  const th = (angleDeg * Math.PI) / 180;
  const c = Math.cos(th);
  const s = Math.sin(th);
  const corners = [
    [0, 0],
    [w - 1, 0],
    [0, h - 1],
    [w - 1, h - 1],
  ];
  let umin = Infinity;
  let umax = -Infinity;
  let vmin = Infinity;
  let vmax = -Infinity;
  for (const [x, y] of corners) {
    const u = x * c + y * s;
    const v = -x * s + y * c;
    umin = Math.min(umin, u);
    umax = Math.max(umax, u);
    vmin = Math.min(vmin, v);
    vmax = Math.max(vmax, v);
  }
  const i0 = Math.floor(umin / cell) - 1;
  const j0 = Math.floor(vmin / cell) - 1;
  const ni = Math.floor(umax / cell) + 2 - i0;
  const nj = Math.floor(vmax / cell) + 2 - j0;
  const vals = new Float32Array(Math.max(1, ni * nj));
  const d = src.data;
  for (let i = 0; i < ni; i++) {
    for (let j = 0; j < nj; j++) {
      const cu = (i + i0 + 0.5) * cell;
      const cv = (j + j0 + 0.5) * cell;
      const x = clampInt(Math.round(cu * c - cv * s), 0, w - 1);
      const y = clampInt(Math.round(cu * s + cv * c), 0, h - 1);
      const p = (y * w + x) * 4;
      const a = d[p + 3] / 255;
      const ch = ink === 3 ? 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2] : d[p + ink];
      vals[i * nj + j] = (1 - ch / 255) * a;
    }
  }
  return { cos: c, sin: s, cell, i0, j0, nj, vals };
}

/** True when the screen's dot covers pixel (x, y): the nearest cells' dots, each of area by its ink amount. */
function covered(sc: Screen, x: number, y: number, maxR: number): boolean {
  const u = x * sc.cos + y * sc.sin;
  const v = -x * sc.sin + y * sc.cos;
  const iu = Math.floor(u / sc.cell);
  const iv = Math.floor(v / sc.cell);
  for (let di = -1; di <= 1; di++) {
    for (let dj = -1; dj <= 1; dj++) {
      const i = iu + di - sc.i0;
      const j = iv + dj - sc.j0;
      if (i < 0 || j < 0 || j >= sc.nj) continue;
      const idx = i * sc.nj + j;
      if (idx >= sc.vals.length) continue;
      const amount = sc.vals[idx];
      if (amount <= 0) continue;
      const rad = maxR * Math.sqrt(2 * amount);
      const cu = (iu + di + 0.5) * sc.cell;
      const cv = (iv + dj + 0.5) * sc.cell;
      if ((u - cu) * (u - cu) + (v - cv) * (v - cv) <= rad * rad) return true;
    }
  }
  return false;
}

/** colorHalftonePass's TypeScript body. */
export function colorHalftoneTs(src: Raster, dst: Raster, maxR: number, angles: readonly [number, number, number, number]): void {
  const cell = 2 * maxR;
  const screens = angles.map((a, k) => makeScreen(src, a, cell, k));
  const w = src.width;
  const h = src.height;
  const d = dst.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      let r = 255;
      let g = 255;
      let b = 255;
      if (covered(screens[0], x, y, maxR)) r = 0;
      if (covered(screens[1], x, y, maxR)) g = 0;
      if (covered(screens[2], x, y, maxR)) b = 0;
      if (covered(screens[3], x, y, maxR)) {
        r = 0;
        g = 0;
        b = 0;
      }
      d[p] = r;
      d[p + 1] = g;
      d[p + 2] = b;
      d[p + 3] = src.data[p + 3];
    }
  }
}

/** Crystallize: the picture cut into random polygons, each the colour of its seed point. */
export function crystallizePass(src: Raster, dst: Raster, cell: number): void {
  if (routable(src, dst)) {
    // one call to the module (op 3202)
    const out = wasm.call(3202, [u8(src.data), src.width, src.height, cell]);
    if (out !== NO_WASM) {
      dst.data.set(out as Uint8Array);
      return;
    }
  }
  crystallizeTs(src, dst, cell);
}

/** crystallizePass's TypeScript body. */
export function crystallizeTs(src: Raster, dst: Raster, cell: number): void {
  const w = src.width;
  const h = src.height;
  const s = src.data;
  const d = dst.data;
  const seedAt = (cx: number, cy: number): [number, number] => [(cx + hash01(cx, cy, 11)) * cell, (cy + hash01(cx, cy, 23)) * cell];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = Math.floor(x / cell);
      const gy = Math.floor(y / cell);
      let best = Infinity;
      let bx = x;
      let by = y;
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const [sx, sy] = seedAt(gx + i, gy + j);
          const dd = (sx - x) * (sx - x) + (sy - y) * (sy - y);
          if (dd < best) {
            best = dd;
            bx = clampInt(Math.round(sx), 0, w - 1);
            by = clampInt(Math.round(sy), 0, h - 1);
          }
        }
      }
      const from = (by * w + bx) * 4;
      const p = (y * w + x) * 4;
      d[p] = s[from];
      d[p + 1] = s[from + 1];
      d[p + 2] = s[from + 2];
      d[p + 3] = s[from + 3];
    }
  }
}

/** Fragment: four copies shifted a few pixels, averaged. */
export function fragment(src: Raster, dst: Raster): void {
  if (routable(src, dst)) {
    // one call to the module (op 3203)
    const out = wasm.call(3203, [u8(src.data), src.width, src.height]);
    if (out !== NO_WASM) {
      dst.data.set(out as Uint8Array);
      return;
    }
  }
  fragmentTs(src, dst);
}

/** fragment's TypeScript body. */
export function fragmentTs(src: Raster, dst: Raster): void {
  const w = src.width;
  const h = src.height;
  const buf = toPremul(src);
  const out: Buf = new Float32Array(buf.length);
  const off = 4;
  const shifts: [number, number][] = [
    [-off, -off],
    [off, -off],
    [-off, off],
    [off, off],
  ];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      for (const [dx, dy] of shifts) {
        const q = (clampInt(y + dy, 0, h - 1) * w + clampInt(x + dx, 0, w - 1)) * 4;
        out[o] += buf[q] / 4;
        out[o + 1] += buf[q + 1] / 4;
        out[o + 2] += buf[q + 2] / 4;
        out[o + 3] += buf[q + 3] / 4;
      }
    }
  }
  writeStraight(out, dst);
}

/** The kinds of Mezzotint: dots, grain (per pixel), lines and strokes, as the module's kind codes. */
export const MEZZO_KIND = { dots: 0, grain: 1, lines: 2, strokes: 3 } as const;

/** Mezzotint: the picture turned black and white with dots, lines or strokes as dark as it was (kind, size from the type). */
export function mezzotintPass(src: Raster, dst: Raster, kind: number, size: number): void {
  if (routable(src, dst)) {
    // one call to the module (op 3204)
    const out = wasm.call(3204, [u8(src.data), src.width, src.height, kind, size]);
    if (out !== NO_WASM) {
      dst.data.set(out as Uint8Array);
      return;
    }
  }
  mezzotintTs(src, dst, kind, size);
}

/** mezzotintPass's TypeScript body. */
export function mezzotintTs(src: Raster, dst: Raster, kind: number, size: number): void {
  const w = src.width;
  const h = src.height;
  const s = src.data;
  const d = dst.data;
  const seed = 31;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const dark = 1 - (0.299 * s[p] + 0.587 * s[p + 1] + 0.114 * s[p + 2]) / 255;
      let black: boolean;
      if (kind === MEZZO_KIND.grain) {
        black = hash01(x, y, seed) < dark;
      } else if (kind === MEZZO_KIND.dots) {
        const c = size;
        const cx = (Math.floor(x / c) + 0.5) * c;
        const cy = (Math.floor(y / c) + 0.5) * c;
        const rad = c * 0.71 * Math.sqrt(dark);
        black = (x - cx) * (x - cx) + (y - cy) * (y - cy) <= rad * rad;
      } else if (kind === MEZZO_KIND.lines) {
        black = hash01(Math.floor(x / size), y, seed) < dark;
      } else {
        black = hash01(Math.floor(x / size), Math.floor(y / 2), seed) < dark;
      }
      const val = black ? 0 : 255;
      d[p] = val;
      d[p + 1] = val;
      d[p + 2] = val;
      d[p + 3] = s[p + 3];
    }
  }
}

/** Mosaic: square cells, each filled with the average colour of the picture under it (`cell` a whole size, 1 or more). */
export function mosaicPass(src: Raster, dst: Raster, cell: number): void {
  if (routable(src, dst) && Number.isInteger(cell) && cell >= 1) {
    // one call to the module (op 3205)
    const out = wasm.call(3205, [u8(src.data), src.width, src.height, cell]);
    if (out !== NO_WASM) {
      dst.data.set(out as Uint8Array);
      return;
    }
  }
  mosaicTs(src, dst, cell);
}

/** mosaicPass's TypeScript body. */
export function mosaicTs(src: Raster, dst: Raster, cell: number): void {
  const w = src.width;
  const h = src.height;
  const s = src.data;
  const d = dst.data;
  for (let by = 0; by < h; by += cell) {
    for (let bx = 0; bx < w; bx += cell) {
      const x1 = Math.min(w, bx + cell);
      const y1 = Math.min(h, by + cell);
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let y = by; y < y1; y++) {
        for (let x = bx; x < x1; x++) {
          const p = (y * w + x) * 4;
          const al = s[p + 3];
          r += s[p] * al;
          g += s[p + 1] * al;
          b += s[p + 2] * al;
          a += al;
        }
      }
      const n = (y1 - by) * (x1 - bx);
      const cr = a > 0 ? r / a : 0;
      const cg = a > 0 ? g / a : 0;
      const cb = a > 0 ? b / a : 0;
      for (let y = by; y < y1; y++) {
        for (let x = bx; x < x1; x++) {
          const p = (y * w + x) * 4;
          d[p] = cr;
          d[p + 1] = cg;
          d[p + 2] = cb;
          d[p + 3] = a / n;
        }
      }
    }
  }
}

/** Pointillize: random dots of the picture's colour on the background colour `bg`. */
export function pointillizePass(src: Raster, dst: Raster, cell: number, bg: { readonly r: number; readonly g: number; readonly b: number }): void {
  if (routable(src, dst)) {
    // one call to the module (op 3206)
    const out = wasm.call(3206, [u8(src.data), src.width, src.height, cell, bg.r, bg.g, bg.b]);
    if (out !== NO_WASM) {
      dst.data.set(out as Uint8Array);
      return;
    }
  }
  pointillizeTs(src, dst, cell, bg);
}

/** pointillizePass's TypeScript body. */
export function pointillizeTs(src: Raster, dst: Raster, cell: number, bg: { readonly r: number; readonly g: number; readonly b: number }): void {
  const w = src.width;
  const h = src.height;
  const s = src.data;
  const d = dst.data;
  const rad = cell * 0.75;
  const seedAt = (cx: number, cy: number): [number, number] => [(cx + hash01(cx, cy, 41)) * cell, (cy + hash01(cx, cy, 53)) * cell];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = Math.floor(x / cell);
      const gy = Math.floor(y / cell);
      let best = Infinity;
      let bx = 0;
      let by = 0;
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const [sx, sy] = seedAt(gx + i, gy + j);
          const dd = (sx - x) * (sx - x) + (sy - y) * (sy - y);
          if (dd < best) {
            best = dd;
            bx = clampInt(Math.round(sx), 0, w - 1);
            by = clampInt(Math.round(sy), 0, h - 1);
          }
        }
      }
      const p = (y * w + x) * 4;
      if (best <= rad * rad) {
        const from = (by * w + bx) * 4;
        d[p] = s[from];
        d[p + 1] = s[from + 1];
        d[p + 2] = s[from + 2];
      } else {
        d[p] = clamp255(bg.r);
        d[p + 1] = clamp255(bg.g);
        d[p + 2] = clamp255(bg.b);
      }
      d[p + 3] = 255;
    }
  }
}
