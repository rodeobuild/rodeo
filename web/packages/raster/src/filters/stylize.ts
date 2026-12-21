// The Stylize menu's whole-picture passes: Diffuse, Emboss, Find Edges, Oil Paint, Solarize, Tiles, Trace Contour and
// Wind. Each pass is one call to the module (rust/src/filters_stylize.rs, module 33, ops 3301 to 3308) when the picture
// and the destination are the same size and whole pixels; the TypeScript bodies are the fallback and the check's
// reference. Options come as the codes the module takes (see each function); the editor turns its dialog values into them.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "../wasm.ts";
import type { Raster, Rgb } from "../types.ts";
import { clamp255, clampInt, hash01, lumaAt } from "./convolve.ts";

/** Whether a pass can go to the module: the destination has the picture's bytes, and both are whole pixels. */
function routable(src: Raster, dst: Raster): boolean {
  const s = src.data;
  return s.length > 0 && s.length % 4 === 0 && dst.data.length === s.length;
}

/** The picture's bytes as a Uint8Array view (what the module takes). */
function u8(d: Uint8ClampedArray): Uint8Array {
  return new Uint8Array(d.buffer, d.byteOffset, d.length);
}

/** Writes the module's answer into dst and returns true, or false when the module did not answer. */
function take(out: unknown, dst: Raster): boolean {
  if (out === NO_WASM) return false;
  dst.data.set(out as Uint8Array);
  return true;
}

/** Diffuse modes: 0 Normal, 1 Darken Only, 2 Lighten Only, 3 Anisotropic. */
export function diffusePass(src: Raster, dst: Raster, mode: number): void {
  if (routable(src, dst) && take(wasm.call(3301, [u8(src.data), src.width, src.height, mode]), dst)) return;
  diffuseTs(src, dst, mode);
}

/** diffusePass's TypeScript body. */
export function diffuseTs(src: Raster, dst: Raster, mode: number): void {
  const w = src.width;
  const h = src.height;
  const s = src.data;
  const d = dst.data;
  const at = (x: number, y: number, k: number): number => {
    const dx = Math.round((hash01(x, y, 10 + 2 * k) * 2 - 1) * 3);
    let dy = Math.round((hash01(x, y, 11 + 2 * k) * 2 - 1) * 3);
    if (mode === 3) dy = Math.round(dy / 3);
    return (clampInt(y + dy, 0, h - 1) * w + clampInt(x + dx, 0, w - 1)) * 4;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      let from = at(x, y, 0);
      if (mode === 1 || mode === 2) {
        let best = lumaAt(s, from);
        for (let k = 1; k < 4; k++) {
          const q = at(x, y, k);
          const l = lumaAt(s, q);
          if (mode === 1 ? l < best : l > best) {
            best = l;
            from = q;
          }
        }
      }
      d[p] = s[from];
      d[p + 1] = s[from + 1];
      d[p + 2] = s[from + 2];
      d[p + 3] = s[from + 3];
    }
  }
}

/** Emboss: a grey relief of the brightness, lit from `angle` degrees, `height` pixels, `amount` per cent. */
export function embossPass(src: Raster, dst: Raster, angle: number, height: number, amount: number): void {
  if (routable(src, dst) && take(wasm.call(3302, [u8(src.data), src.width, src.height, angle, height, amount]), dst)) return;
  embossTs(src, dst, angle, height, amount);
}

/** embossPass's TypeScript body. */
export function embossTs(src: Raster, dst: Raster, angle: number, height: number, amount: number): void {
  const w = src.width;
  const h = src.height;
  const s = src.data;
  const d = dst.data;
  const rad = (angle * Math.PI) / 180;
  const ox = Math.round(Math.cos(rad) * height);
  const oy = Math.round(Math.sin(rad) * height);
  const k = amount / 100;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const q = (clampInt(y + oy, 0, h - 1) * w + clampInt(x + ox, 0, w - 1)) * 4;
      const val = clamp255(128 + (lumaAt(s, p) - lumaAt(s, q)) * k);
      d[p] = val;
      d[p + 1] = val;
      d[p + 2] = val;
      d[p + 3] = s[p + 3];
    }
  }
}

/** Find Edges: the Sobel edges of each colour, dark on white. */
export function findEdgesPass(src: Raster, dst: Raster): void {
  if (routable(src, dst) && take(wasm.call(3303, [u8(src.data), src.width, src.height]), dst)) return;
  findEdgesTs(src, dst);
}

/** findEdgesPass's TypeScript body. */
export function findEdgesTs(src: Raster, dst: Raster): void {
  const w = src.width;
  const h = src.height;
  const s = src.data;
  const d = dst.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const xl = clampInt(x - 1, 0, w - 1);
      const xr = clampInt(x + 1, 0, w - 1);
      const yu = clampInt(y - 1, 0, h - 1);
      const yd = clampInt(y + 1, 0, h - 1);
      for (let c = 0; c < 3; c++) {
        const gx = s[(yu * w + xr) * 4 + c] + 2 * s[(y * w + xr) * 4 + c] + s[(yd * w + xr) * 4 + c] - s[(yu * w + xl) * 4 + c] - 2 * s[(y * w + xl) * 4 + c] - s[(yd * w + xl) * 4 + c];
        const gy = s[(yd * w + xl) * 4 + c] + 2 * s[(yd * w + x) * 4 + c] + s[(yd * w + xr) * 4 + c] - s[(yu * w + xl) * 4 + c] - 2 * s[(yu * w + x) * 4 + c] - s[(yu * w + xr) * 4 + c];
        d[p + c] = 255 - Math.min(255, Math.hypot(gx, gy) * 0.5);
      }
      d[p + 3] = s[p + 3];
    }
  }
}

/**
 * Oil Paint: a Kuwahara smoothing with a light from `angle`. `lighting` 1 lights it; the other options are the
 * dialog's values (stylization, cleanliness, scale, bristle, shine), unscaled.
 */
export function oilPaintPass(src: Raster, dst: Raster, o: OilOptions): void {
  if (routable(src, dst)) {
    const out = wasm.call(3304, [
      u8(src.data),
      src.width,
      src.height,
      o.stylization,
      o.cleanliness,
      o.scale,
      o.bristle,
      o.lighting ? 1 : 0,
      o.angle,
      o.shine,
    ]);
    if (take(out, dst)) return;
  }
  oilPaintTs(src, dst, o);
}

/** The dialog's Oil Paint values. */
export interface OilOptions {
  readonly stylization: number;
  readonly cleanliness: number;
  readonly scale: number;
  readonly bristle: number;
  readonly lighting: boolean;
  readonly angle: number;
  readonly shine: number;
}

/** oilPaintPass's TypeScript body. */
export function oilPaintTs(src: Raster, dst: Raster, o: OilOptions): void {
  const w = src.width;
  const h = src.height;
  const s = src.data;
  const d = dst.data;
  const r = Math.min(25, Math.max(1, Math.round(o.stylization * o.scale * 1.2)));
  const W = w + 1;
  // integral images: sums of red, green, blue, luma and luma squared, so each quadrant's mean and spread are O(1)
  const plane = W * (h + 1);
  const I = new Float64Array(5 * plane);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const l = lumaAt(s, p);
      const vals = [s[p], s[p + 1], s[p + 2], l, l * l];
      for (let c = 0; c < 5; c++) {
        const oo = c * plane;
        I[oo + (y + 1) * W + (x + 1)] = vals[c] + I[oo + y * W + (x + 1)] + I[oo + (y + 1) * W + x] - I[oo + y * W + x];
      }
    }
  }
  const rect = (c: number, x0: number, y0: number, x1: number, y1: number): number => {
    const oo = c * plane;
    return I[oo + (y1 + 1) * W + (x1 + 1)] - I[oo + y0 * W + (x1 + 1)] - I[oo + (y1 + 1) * W + x0] + I[oo + y0 * W + x0];
  };
  const kr = new Float32Array(w * h * 3);
  const quad: [number, number, number, number][] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const xl = clampInt(x - r, 0, w - 1);
      const xr = clampInt(x + r, 0, w - 1);
      const yu = clampInt(y - r, 0, h - 1);
      const yd = clampInt(y + r, 0, h - 1);
      quad.length = 0;
      quad.push([xl, yu, x, y], [x, yu, xr, y], [xl, y, x, yd], [x, y, xr, yd]);
      let bestVar = Infinity;
      let bestI = 0;
      for (let q = 0; q < 4; q++) {
        const [x0, y0, x1, y1] = quad[q];
        const n = (x1 - x0 + 1) * (y1 - y0 + 1);
        const ml = rect(3, x0, y0, x1, y1) / n;
        const vr = rect(4, x0, y0, x1, y1) / n - ml * ml;
        if (vr < bestVar) {
          bestVar = vr;
          bestI = q;
        }
      }
      const [x0, y0, x1, y1] = quad[bestI];
      const n = (x1 - x0 + 1) * (y1 - y0 + 1);
      const oo = (y * w + x) * 3;
      kr[oo] = rect(0, x0, y0, x1, y1) / n;
      kr[oo + 1] = rect(1, x0, y0, x1, y1) / n;
      kr[oo + 2] = rect(2, x0, y0, x1, y1) / n;
    }
  }
  const shine = o.shine;
  const lit = o.lighting;
  const rad = (o.angle * Math.PI) / 180;
  const elev = Math.PI / 4;
  const lx = Math.cos(rad) * Math.cos(elev);
  const ly = Math.sin(rad) * Math.cos(elev);
  const lz = Math.sin(elev);
  const lumK = (x: number, y: number): number => {
    const q = (clampInt(y, 0, h - 1) * w + clampInt(x, 0, w - 1)) * 3;
    return 0.299 * kr[q] + 0.587 * kr[q + 1] + 0.114 * kr[q + 2];
  };
  const clean = o.cleanliness / 10;
  const bristle = o.bristle;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const oo = (y * w + x) * 3;
      const p = (y * w + x) * 4;
      let R = kr[oo];
      let G = kr[oo + 1];
      let B = kr[oo + 2];
      if (clean > 0) {
        let br = 0;
        let bg = 0;
        let bb = 0;
        for (let j = -1; j <= 1; j++) {
          for (let i = -1; i <= 1; i++) {
            const q = (clampInt(y + j, 0, h - 1) * w + clampInt(x + i, 0, w - 1)) * 3;
            br += kr[q];
            bg += kr[q + 1];
            bb += kr[q + 2];
          }
        }
        const f = clean * 0.5;
        R = R + (br / 9 - R) * f;
        G = G + (bg / 9 - G) * f;
        B = B + (bb / 9 - B) * f;
      }
      let shade = 1;
      if (lit && shine > 0) {
        const gx = lumK(x + 1, y) - lumK(x - 1, y);
        const gy = lumK(x, y + 1) - lumK(x, y - 1);
        const nl = Math.hypot(gx * 0.5, gy * 0.5, 1);
        const dot = (-gx * 0.5 * lx - gy * 0.5 * ly + lz) / nl;
        shade = 1 + (shine / 10) * 0.6 * (dot / lz - 1);
      }
      const grain = (hash01(x, y, 97) - 0.5) * bristle * 1.5;
      d[p] = clamp255(R * shade + grain);
      d[p + 1] = clamp255(G * shade + grain);
      d[p + 2] = clamp255(B * shade + grain);
      d[p + 3] = s[p + 3];
    }
  }
}

/** Solarize: each colour above half brightness is inverted. */
export function solarizePass(src: Raster, dst: Raster): void {
  if (routable(src, dst) && take(wasm.call(3305, [u8(src.data), src.width, src.height]), dst)) return;
  solarizeTs(src, dst);
}

/** solarizePass's TypeScript body. */
export function solarizeTs(src: Raster, dst: Raster): void {
  const s = src.data;
  const d = dst.data;
  for (let i = 0; i < s.length; i += 4) {
    for (let c = 0; c < 3; c++) d[i + c] = s[i + c] > 127 ? 255 - s[i + c] : s[i + c];
    d[i + 3] = s[i + 3];
  }
}

/** Tiles' fill codes: 0 Background Color, 1 Foreground Color, 2 Inverse Image, 3 Unaltered Image. */
export const TILE_FILL = { background: 0, foreground: 1, inverse: 2, unaltered: 3 } as const;

/**
 * Tiles: the picture cut into `tiles` tiles, each shifted a little at random (`offset` per cent of a tile); the gaps take
 * the fill (a TILE_FILL code), with the foreground and background colours.
 */
export function tilesPass(src: Raster, dst: Raster, tiles: number, offset: number, fill: number, fg: Rgb, bg: Rgb): void {
  if (routable(src, dst)) {
    const out = wasm.call(3306, [u8(src.data), src.width, src.height, tiles, offset / 100, fill, fg.r, fg.g, fg.b, bg.r, bg.g, bg.b]);
    if (take(out, dst)) return;
  }
  tilesTs(src, dst, tiles, offset, fill, fg, bg);
}

/** tilesPass's TypeScript body. */
export function tilesTs(src: Raster, dst: Raster, tiles: number, offset: number, fill: number, fg: Rgb, bg: Rgb): void {
  const w = src.width;
  const h = src.height;
  const s = src.data;
  const d = dst.data;
  const n = tiles;
  const tw = w / n;
  const th = h / n;
  const maxOff = offset / 100;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tx = Math.floor(x / tw);
      const ty = Math.floor(y / th);
      const ox = Math.round((hash01(tx, ty, 61) * 2 - 1) * maxOff * tw);
      const oy = Math.round((hash01(tx, ty, 62) * 2 - 1) * maxOff * th);
      const sx = x - ox;
      const sy = y - oy;
      const p = (y * w + x) * 4;
      if (sx >= 0 && sy >= 0 && sx < w && sy < h) {
        const q = (sy * w + sx) * 4;
        d[p] = s[q];
        d[p + 1] = s[q + 1];
        d[p + 2] = s[q + 2];
        d[p + 3] = s[q + 3];
        continue;
      }
      if (fill === TILE_FILL.foreground) {
        d[p] = fg.r;
        d[p + 1] = fg.g;
        d[p + 2] = fg.b;
      } else if (fill === TILE_FILL.background) {
        d[p] = bg.r;
        d[p + 1] = bg.g;
        d[p + 2] = bg.b;
      } else if (fill === TILE_FILL.inverse) {
        d[p] = 255 - s[p];
        d[p + 1] = 255 - s[p + 1];
        d[p + 2] = 255 - s[p + 2];
      } else {
        d[p] = s[p];
        d[p + 1] = s[p + 1];
        d[p + 2] = s[p + 2];
      }
      d[p + 3] = 255;
    }
  }
}

/** Trace Contour: black where the brightness crosses `level` within the lower and upper range, white elsewhere. */
export function traceContourPass(src: Raster, dst: Raster, level: number, lower: number, upper: number): void {
  if (routable(src, dst) && take(wasm.call(3307, [u8(src.data), src.width, src.height, level, lower, upper]), dst)) return;
  traceContourTs(src, dst, level, lower, upper);
}

/** traceContourPass's TypeScript body. */
export function traceContourTs(src: Raster, dst: Raster, level: number, lo: number, hi: number): void {
  const w = src.width;
  const h = src.height;
  const s = src.data;
  const d = dst.data;
  const above = (x: number, y: number): boolean => lumaAt(s, (clampInt(y, 0, h - 1) * w + clampInt(x, 0, w - 1)) * 4) >= level;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const L = lumaAt(s, p);
      const crosses = above(x, y) !== above(x + 1, y) || above(x, y) !== above(x, y + 1);
      const inRange = L >= lo && L <= hi;
      const val = crosses && inRange ? 0 : 255;
      d[p] = val;
      d[p + 1] = val;
      d[p + 2] = val;
      d[p + 3] = s[p + 3];
    }
  }
}

/** Wind's methods: 0 Wind, 1 Blast, 2 Stagger. `dir` is 1 for From the Left and -1 for From the Right. */
export function windPass(src: Raster, dst: Raster, method: number, dir: number): void {
  if (routable(src, dst) && take(wasm.call(3308, [u8(src.data), src.width, src.height, method, dir]), dst)) return;
  windTs(src, dst, method, dir);
}

/** windPass's TypeScript body. */
export function windTs(src: Raster, dst: Raster, method: number, dir: number): void {
  const w = src.width;
  const h = src.height;
  const s = src.data;
  const d = dst.data;
  d.set(s);
  const reach = method === 1 ? 16 : method === 2 ? 4 : 8;
  const thresh = method === 1 ? 40 : 24;
  const blend = method === 1 ? 1 : 0.6;
  for (let y = 0; y < h; y++) {
    for (let x = 1; x < w; x++) {
      const p = (y * w + x) * 4;
      const q = (y * w + x - 1) * 4;
      const edge = Math.abs(lumaAt(s, p) - lumaAt(s, q));
      if (edge < thresh) continue;
      if (method === 2 && hash01(x, y, 71) < 0.5) continue;
      // the streak starts at the edge and runs in the wind's direction
      for (let k = 1; k <= reach; k++) {
        const xx = x + dir * k;
        if (xx < 0 || xx >= w) break;
        const t = (y * w + xx) * 4;
        const fade = blend * (1 - k / (reach + 1));
        for (let c = 0; c < 3; c++) d[t + c] = s[t + c] + (s[p + c] - s[t + c]) * fade;
      }
    }
  }
}
