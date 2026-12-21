// Mode maths for Modify › Bitmap › Mode: Bitmap (50% Threshold, Pattern Dither, Diffusion Dither and Halftone Screen, each
// giving black and white only) and Indexed Color (a palette of 2–256 colours: local by median cut, or the Web or Uniform
// palettes, with None, Diffusion or Pattern dither). Grayscale and RGB Color are in tone.ts. Pure: alpha is never changed.
// Each function is one call to the module (rust/src/mode.rs, module 36, ops 3601 to 3603) when the picture and the
// destination are the same size and whole pixels; the ...Ts bodies are the fallback and the check's reference.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "../wasm.ts";
import type { Raster } from "../types.ts";
import { clamp, lumaOf, u8 } from "./color.ts";

/** Bitmap's 4×4 ordered dither matrix, values 0–15. */
const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** Whether a pass can go to the module: whole pixels, and the destination has the picture's bytes. */
function routable(src: Raster, dst: Raster): boolean {
  const n = src.width * src.height * 4;
  return Number.isInteger(src.width) && src.width > 0 && Number.isInteger(src.height) && src.height > 0 &&
    src.data.length === n && dst.data.length === n;
}

/** Writes the module's answer into dst and returns true, or false when the module did not answer. */
function take(out: unknown, dst: Raster): boolean {
  if (out === NO_WASM) return false;
  // the call was given dst's bytes as its `into` (modeCall): an answer of dst's size is already in them
  if (out !== intoView) dst.data.set(out as Uint8Array);
  return true;
}

// dst's bytes as the last call's `into`, so its answer is copied once, from the module's memory into dst
let intoView: Uint8Array | null = null;
/** wasm.call with the answer going straight into dst's bytes (DecodeOptions.into). */
function modeCall(op: number, input: unknown[], dst: Raster): unknown {
  intoView = u8(dst.data);
  return wasm.call(op, input, { into: intoView });
}

/** Bitmap › 50% Threshold: black below mid grey, white from it. */
export function bitmapThreshold(src: Raster, dst: Raster): void {
  if (routable(src, dst) && take(modeCall(3601, [u8(src.data), u8(dst.data), src.width, src.height, 0], dst), dst)) return;
  bitmapThresholdTs(src, dst);
}

/** bitmapThreshold's TypeScript body. */
export function bitmapThresholdTs(src: Raster, dst: Raster): void {
  paintBlackWhite(src, dst, (_x, _y, lum) => (lum >= 128 ? 255 : 0));
}

/** Bitmap › Pattern Dither: a 4×4 ordered pattern of black and white dots. */
export function bitmapPattern(src: Raster, dst: Raster): void {
  if (routable(src, dst) && take(modeCall(3601, [u8(src.data), u8(dst.data), src.width, src.height, 1], dst), dst)) return;
  bitmapPatternTs(src, dst);
}

/** bitmapPattern's TypeScript body. */
export function bitmapPatternTs(src: Raster, dst: Raster): void {
  paintBlackWhite(src, dst, (x, y, lum) => (lum >= ((BAYER4[(y % 4) * 4 + (x % 4)] + 0.5) / 16) * 255 ? 255 : 0));
}

/** Bitmap › Diffusion Dither: the error of each pixel is spread on the ones after it (Floyd–Steinberg). */
export function bitmapDiffusion(src: Raster, dst: Raster): void {
  if (routable(src, dst) && take(modeCall(3601, [u8(src.data), u8(dst.data), src.width, src.height, 2], dst), dst)) return;
  bitmapDiffusionTs(src, dst);
}

/** bitmapDiffusion's TypeScript body. */
export function bitmapDiffusionTs(src: Raster, dst: Raster): void {
  const w = src.width;
  const h = src.height;
  const lum = new Float32Array(w * h);
  const s = src.data;
  for (let p = 0; p < w * h; p++) lum[p] = lumaOf(s[p * 4], s[p * 4 + 1], s[p * 4 + 2]);
  const out = dst.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const old = lum[p];
      const nv = old >= 128 ? 255 : 0;
      const err = old - nv;
      setGrey(out, p, nv);
      if (x + 1 < w) lum[p + 1] += (err * 7) / 16;
      if (y + 1 < h) {
        if (x > 0) lum[p + w - 1] += (err * 3) / 16;
        lum[p + w] += (err * 5) / 16;
        if (x + 1 < w) lum[p + w + 1] += err / 16;
      }
    }
  }
}

/**
 * Bitmap › Halftone Screen: each cell of the screen (`frequency` lines per inch, at `dpi` pixels per
 * inch, turned by `angle` degrees) holds a dot (round) or a bar (line) as dark as the picture is there.
 */
export function bitmapHalftone(src: Raster, dst: Raster, frequency: number, angle: number, shape: "round" | "line", dpi: number): void {
  if (routable(src, dst) && take(modeCall(3602, [u8(src.data), u8(dst.data), src.width, src.height, frequency, angle, shape === "round" ? 0 : 1, dpi], dst), dst)) return;
  bitmapHalftoneTs(src, dst, frequency, angle, shape, dpi);
}

/** bitmapHalftone's TypeScript body. */
export function bitmapHalftoneTs(src: Raster, dst: Raster, frequency: number, angle: number, shape: "round" | "line", dpi: number): void {
  const cell = Math.max(1, dpi / Math.max(0.1, frequency));
  const a = (angle * Math.PI) / 180;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const s = src.data;
  const out = dst.data;
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const p = y * src.width + x;
      const i = p * 4;
      const dark = 1 - lumaOf(s[i], s[i + 1], s[i + 2]) / 255;
      const u = (x * ca + y * sa) / cell;
      const v = (-x * sa + y * ca) / cell;
      const fu = u - Math.floor(u) - 0.5;
      const fv = v - Math.floor(v) - 0.5;
      const inside = shape === "round" ? Math.sqrt(fu * fu + fv * fv) < Math.sqrt(dark) * 0.7071 : Math.abs(fu) < dark * 0.5;
      setGrey(out, p, inside ? 0 : 255);
    }
  }
}

/** Shared by the threshold-like Bitmap methods: each pixel's luminosity decides black or white. */
function paintBlackWhite(src: Raster, dst: Raster, pick: (x: number, y: number, lum: number) => number): void {
  const w = src.width;
  const s = src.data;
  const out = dst.data;
  for (let p = 0; p < src.width * src.height; p++) {
    const i = p * 4;
    const lum = lumaOf(s[i], s[i + 1], s[i + 2]);
    setGrey(out, p, pick(p % w, Math.floor(p / w), lum));
  }
}

/** Writes a grey of `v` into pixel `p` of `out` (red, green and blue; alpha untouched). */
function setGrey(out: Uint8ClampedArray, p: number, v: number): void {
  const i = p * 4;
  out[i] = v;
  out[i + 1] = v;
  out[i + 2] = v;
}

/** The palettes Indexed Color can use. */
export type PaletteKind = "local" | "web" | "uniform";

/** The dithers Indexed Color can use. */
export type DitherKind = "none" | "diffusion" | "pattern";

/** Median cut over a sample of the picture: `n` colours, each the average of its box. */
function medianCut(src: Raster, n: number): [number, number, number][] {
  const total = src.width * src.height;
  const step = Math.max(1, Math.floor(total / 60000));
  const samples: number[] = [];
  for (let p = 0; p < total; p += step) samples.push(p * 4);
  type Box = number[];
  let boxes: Box[] = [samples];
  const s = src.data;
  const range = (box: Box, c: number): number => {
    let lo = 255;
    let hi = 0;
    for (const i of box) {
      const v = s[i + c];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    return hi - lo;
  };
  while (boxes.length < n) {
    let bi = -1;
    let best = -1;
    for (let k = 0; k < boxes.length; k++) {
      if (boxes[k].length < 2) continue;
      const r = Math.max(range(boxes[k], 0), range(boxes[k], 1), range(boxes[k], 2));
      if (r > best) {
        best = r;
        bi = k;
      }
    }
    if (bi < 0) break;
    const box = boxes[bi];
    const c = [0, 1, 2].reduce((a, b) => (range(box, b) > range(box, a) ? b : a), 0);
    box.sort((a, b) => s[a + c] - s[b + c]);
    const mid = box.length >> 1;
    boxes.splice(bi, 1, box.slice(0, mid), box.slice(mid));
  }
  return boxes
    .filter((b) => b.length > 0)
    .map((box) => {
      let r = 0;
      let g = 0;
      let b = 0;
      for (const i of box) {
        r += s[i];
        g += s[i + 1];
        b += s[i + 2];
      }
      const k = box.length;
      return [r / k, g / k, b / k] as [number, number, number];
    });
}

/** The palette for a kind and a count: the local palette from the picture, or a cube of the Web or Uniform levels. */
function paletteFor(src: Raster, kind: PaletteKind, n: number): [number, number, number][] {
  if (kind === "local") return medianCut(src, n);
  const levels = kind === "web" ? [0, 51, 102, 153, 204, 255] : cubeLevels(n);
  const out: [number, number, number][] = [];
  for (const r of levels) for (const g of levels) for (const b of levels) out.push([r, g, b]);
  return out;
}

/** The levels of a uniform palette: as many per channel as fit in n colours (at least 2). */
function cubeLevels(n: number): number[] {
  const k = Math.max(2, Math.floor(Math.cbrt(n)));
  return Array.from({ length: k }, (_, i) => Math.round((i * 255) / (k - 1)));
}

/** The palette colour nearest to (r, g, b). */
function nearest(pal: readonly [number, number, number][], r: number, g: number, b: number): [number, number, number] {
  let best = pal[0];
  let bd = Infinity;
  for (const c of pal) {
    const dr = c[0] - r;
    const dg = c[1] - g;
    const db = c[2] - b;
    const d = dr * dr + dg * dg + db * db;
    if (d < bd) {
      bd = d;
      best = c;
    }
  }
  return best;
}

/**
 * Indexed Color: the picture reduced to `colors` colours (2…256) from a palette, dithered as
 * chosen; `amount` (0–100 %) is how strong the dither is.
 */
export function indexedColor(src: Raster, dst: Raster, palette: PaletteKind, colors: number, dither: DitherKind, amount: number): void {
  if (Number.isFinite(colors) && routable(src, dst)) {
    const code = palette === "local" ? 0 : palette === "web" ? 1 : 2;
    const dcode = dither === "diffusion" ? 1 : dither === "pattern" ? 2 : 0;
    if (take(modeCall(3603, [u8(src.data), u8(dst.data), src.width, src.height, code, colors, dcode, amount], dst), dst)) return;
  }
  indexedColorTs(src, dst, palette, colors, dither, amount);
}

/** indexedColor's TypeScript body. */
export function indexedColorTs(src: Raster, dst: Raster, palette: PaletteKind, colors: number, dither: DitherKind, amount: number): void {
  const n = clamp(Math.round(colors), 2, 256);
  const pal = paletteFor(src, palette, n);
  const w = src.width;
  const h = src.height;
  const s = src.data;
  const out = dst.data;
  const amt = amount / 100;
  // the cube palettes map arithmetically; the local palette searches its colours
  const cube = palette !== "local";
  const cubeStep = cube ? 255 / Math.max(1, palette === "web" ? 5 : cubeLevels(n).length - 1) : 0;
  const pick = (r: number, g: number, b: number): [number, number, number] => {
    if (!cube) return nearest(pal, r, g, b);
    if (palette === "web") return [Math.round(clamp(r, 0, 255) / 51) * 51, Math.round(clamp(g, 0, 255) / 51) * 51, Math.round(clamp(b, 0, 255) / 51) * 51];
    const q = (v: number): number => Math.round(clamp(v, 0, 255) / cubeStep) * cubeStep;
    return [q(r), q(g), q(b)];
  };
  if (dither === "diffusion") {
    const buf = new Float32Array(w * h * 3);
    for (let p = 0; p < w * h; p++) for (let c = 0; c < 3; c++) buf[p * 3 + c] = s[p * 4 + c];
    const spread = (x: number, y: number, e: number[], k: number): void => {
      if (x < 0 || y < 0 || x >= w || y >= h) return;
      const q = (y * w + x) * 3;
      for (let c = 0; c < 3; c++) buf[q + c] += e[c] * k * amt;
    };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        const [r, g, b] = pick(buf[p * 3], buf[p * 3 + 1], buf[p * 3 + 2]);
        const err = [buf[p * 3] - r, buf[p * 3 + 1] - g, buf[p * 3 + 2] - b];
        out[p * 4] = r;
        out[p * 4 + 1] = g;
        out[p * 4 + 2] = b;
        spread(x + 1, y, err, 7 / 16);
        spread(x - 1, y + 1, err, 3 / 16);
        spread(x, y + 1, err, 5 / 16);
        spread(x + 1, y + 1, err, 1 / 16);
      }
    }
    return;
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const i = p * 4;
      let r = s[i];
      let g = s[i + 1];
      let b = s[i + 2];
      if (dither === "pattern") {
        const t = ((BAYER4[(y % 4) * 4 + (x % 4)] + 0.5) / 16 - 0.5) * (255 / Math.max(2, n ** (1 / 3))) * amt;
        r += t;
        g += t;
        b += t;
      }
      const [qr, qg, qb] = pick(r, g, b);
      out[i] = qr;
      out[i + 1] = qg;
      out[i + 2] = qb;
    }
  }
}
