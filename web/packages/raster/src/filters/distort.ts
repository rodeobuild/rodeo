// The Distort menu's warps: Pinch, Polar Coordinates, Ripple, Spherize, Twirl, Wave and ZigZag. Each output pixel maps to a
// source position, which is sampled bilinearly. Each warp is one call to the module (rust/src/filters_distort.rs, module
// 34, ops 3401 to 3407) when the picture and the destination are the same size and whole pixels; the TypeScript bodies are
// the fallback and the check's reference. Wave's generators (their sums per row and column) are computed here in TypeScript.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "../wasm.ts";
import type { Raster } from "../types.ts";
import { sampleInto, toPremul, writeStraight, type Buf, type Edge } from "./convolve.ts";

/** Where output pixel (x, y) comes from: writes the source position into p[0], p[1]; false leaves it clear. */
export type WarpMap = (x: number, y: number, p: Float64Array) => boolean;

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

/** Fills `dst` from `src` through `map` (the TypeScript warp). */
export function warp(src: Raster, dst: Raster, edge: Edge, map: WarpMap): void {
  const w = src.width;
  const h = src.height;
  const buf = toPremul(src);
  const out: Buf = new Float32Array(buf.length);
  const p = new Float64Array(2);
  const s = new Float32Array(4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!map(x, y, p) || !sampleInto(buf, w, h, p[0], p[1], edge, s, 0)) continue;
      const o = (y * w + x) * 4;
      out[o] = s[0];
      out[o + 1] = s[1];
      out[o + 2] = s[2];
      out[o + 3] = s[3];
    }
  }
  writeStraight(out, dst);
}

/** Pinch: pulls the middle toward the centre (`amount` > 0) or pushes it out (< 0), amount in per cent. */
export function pinchPass(src: Raster, dst: Raster, amount: number): void {
  if (routable(src, dst) && take(wasm.call(3401, [u8(src.data), src.width, src.height, amount / 100]), dst)) return;
  pinchTs(src, dst, amount / 100);
}

/** pinchPass's TypeScript body (k = amount / 100). */
export function pinchTs(src: Raster, dst: Raster, k: number): void {
  const w = src.width;
  const h = src.height;
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const R = Math.min(w, h) / 2;
  warp(src, dst, "clamp", (x, y, p) => {
    const dx = x - cx;
    const dy = y - cy;
    const r = Math.hypot(dx, dy) / R;
    const m = r >= 1 ? 1 : 1 + k * (1 - r);
    p[0] = cx + dx * m;
    p[1] = cy + dy * m;
    return true;
  });
}

/** Polar Coordinates: `kind` 0 Rectangular to Polar, 1 Polar to Rectangular. */
export function polarPass(src: Raster, dst: Raster, kind: number): void {
  if (routable(src, dst) && take(wasm.call(3402, [u8(src.data), src.width, src.height, kind]), dst)) return;
  polarTs(src, dst, kind);
}

/** polarPass's TypeScript body. */
export function polarTs(src: Raster, dst: Raster, kind: number): void {
  const w = src.width;
  const h = src.height;
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const R = Math.min(w, h) / 2;
  if (kind === 0) {
    warp(src, dst, "clamp", (x, y, p) => {
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.hypot(dx, dy);
      if (d > R) return false;
      let t = (Math.PI - Math.atan2(dy, dx)) / (2 * Math.PI);
      t -= Math.floor(t);
      p[0] = Math.min(w - 1, t * w);
      p[1] = Math.min(h - 1, (d / R) * (h - 1));
      return true;
    });
    return;
  }
  warp(src, dst, "clamp", (x, y, p) => {
    const theta = Math.PI - (x / w) * 2 * Math.PI;
    const d = (y / Math.max(1, h - 1)) * R;
    p[0] = cx + d * Math.cos(theta);
    p[1] = cy + d * Math.sin(theta);
    return true;
  });
}

/** Ripple: waves across the picture; `amount` per cent (× 4 pixels), `period` the wavelength in pixels (12, 24 or 48). */
export function ripplePass(src: Raster, dst: Raster, amount: number, period: number): void {
  if (routable(src, dst) && take(wasm.call(3403, [u8(src.data), src.width, src.height, amount, period]), dst)) return;
  rippleTs(src, dst, amount, period);
}

/** ripplePass's TypeScript body. */
export function rippleTs(src: Raster, dst: Raster, amount: number, period: number): void {
  const amp = (amount / 100) * 4;
  warp(src, dst, "clamp", (x, y, p) => {
    p[0] = x + amp * Math.sin((2 * Math.PI * y) / period);
    p[1] = y + amp * Math.sin((2 * Math.PI * x) / period);
    return true;
  });
}

/** Spherize modes: 0 Normal, 1 Horizontal Only, 2 Vertical Only. `amount` per cent. */
export function spherizePass(src: Raster, dst: Raster, amount: number, mode: number): void {
  if (routable(src, dst) && take(wasm.call(3404, [u8(src.data), src.width, src.height, amount / 100, mode]), dst)) return;
  spherizeTs(src, dst, amount / 100, mode);
}

/** spherizePass's TypeScript body (a = amount / 100). */
export function spherizeTs(src: Raster, dst: Raster, a: number, mode: number): void {
  const w = src.width;
  const h = src.height;
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const R = Math.min(w, h) / 2;
  // source radius for an output radius r (both 0–1): equal at the rim, shrunk toward the centre for a bulge
  const sRad = (r: number): number => r * (1 - a) + a * (2 / Math.PI) * Math.asin(Math.min(1, r));
  const centreK = 1 - a + (2 * a) / Math.PI;
  warp(src, dst, "clamp", (x, y, p) => {
    const dx = x - cx;
    const dy = y - cy;
    if (mode === 0) {
      const r = Math.hypot(dx, dy) / R;
      if (r >= 1) {
        p[0] = x;
        p[1] = y;
        return true;
      }
      const k = r > 1e-9 ? sRad(r) / r : centreK;
      p[0] = cx + dx * k;
      p[1] = cy + dy * k;
      return true;
    }
    const horizontal = mode === 1;
    const half = horizontal ? w / 2 : h / 2;
    const off = horizontal ? dx : dy;
    const r = Math.abs(off) / half;
    const k = r >= 1 ? 1 : r > 1e-9 ? sRad(r) / r : centreK;
    if (horizontal) {
      p[0] = cx + dx * k;
      p[1] = y;
    } else {
      p[0] = x;
      p[1] = cy + dy * k;
    }
    return true;
  });
}

/** Twirl: rotates the middle of the picture by `angle` degrees, easing off toward the rim. */
export function twirlPass(src: Raster, dst: Raster, angle: number): void {
  if (routable(src, dst) && take(wasm.call(3405, [u8(src.data), src.width, src.height, angle]), dst)) return;
  twirlTs(src, dst, angle);
}

/** twirlPass's TypeScript body. */
export function twirlTs(src: Raster, dst: Raster, angleDeg: number): void {
  const a = (angleDeg * Math.PI) / 180;
  const w = src.width;
  const h = src.height;
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const R = Math.min(w, h) / 2;
  warp(src, dst, "clamp", (x, y, p) => {
    const dx = x - cx;
    const dy = y - cy;
    const d = Math.hypot(dx, dy);
    if (d >= R) {
      p[0] = x;
      p[1] = y;
      return true;
    }
    const th = a * (1 - d / R);
    const c = Math.cos(th);
    const s = Math.sin(th);
    p[0] = cx + dx * c - dy * s;
    p[1] = cy + dx * s + dy * c;
    return true;
  });
}

/** The four basic waves (triangle and square are sine's shapes) for a wave phase. */
function waveShape(t: number, kind: string): number {
  const s = Math.sin(t);
  if (kind === "triangle") return (2 / Math.PI) * Math.asin(s);
  if (kind === "square") return s >= 0 ? 1 : -1;
  return s;
}

/**
 * The shifts of Wave's generators: a seeded generator per wave (its wavelength, amplitude and two phases), summed per row
 * (`dxRow`, the horizontal shift, which depends only on the row) and per column (`dyCol`, the vertical one).
 */
export function waveShifts(
  w: number,
  h: number,
  p: {
    readonly gens: number;
    readonly lmin: number;
    readonly lmax: number;
    readonly amin: number;
    readonly amax: number;
    readonly sh: number;
    readonly sv: number;
    readonly type: string;
    readonly seed: number;
  },
): { readonly dxRow: Float64Array; readonly dyCol: Float64Array } {
  const n = Math.round(p.gens);
  const lo = Math.min(p.lmin, p.lmax);
  const hi = Math.max(p.lmin, p.lmax);
  const alo = Math.min(p.amin, p.amax);
  const ahi = Math.max(p.amin, p.amax);
  const kind = p.type;
  const sh = p.sh / 100;
  const sv = p.sv / 100;
  let s = (Math.round(p.seed) * 2654435761) >>> 0;
  const rnd = (): number => {
    s = (Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9) >>> 0;
    return (s & 0xffffff) / 0x1000000;
  };
  // a horizontal shift depends only on the row and a vertical one only on the column, so the sums cost O(generators × (w + h))
  const dxRow = new Float64Array(h);
  const dyCol = new Float64Array(w);
  for (let g = 0; g < n; g++) {
    const len = lo + rnd() * (hi - lo);
    const amp = alo + rnd() * (ahi - alo);
    const p1 = rnd() * 2 * Math.PI;
    const p2 = rnd() * 2 * Math.PI;
    for (let y = 0; y < h; y++) dxRow[y] += amp * sh * waveShape((2 * Math.PI * y) / len + p1, kind);
    for (let x = 0; x < w; x++) dyCol[x] += amp * sv * waveShape((2 * Math.PI * x) / len + p2, kind);
  }
  return { dxRow, dyCol };
}

/** Wave: the shifts of waveShifts applied to the picture; `wrap` repeats the picture round for the undefined areas. */
export function wavePass(src: Raster, dst: Raster, dxRow: Float64Array, dyCol: Float64Array, wrap: boolean): void {
  if (routable(src, dst) && dxRow.length === src.height && dyCol.length === src.width) {
    const out = wasm.call(3406, [u8(src.data), src.width, src.height, dxRow, dyCol, wrap ? 1 : 0]);
    if (take(out, dst)) return;
  }
  waveTs(src, dst, dxRow, dyCol, wrap);
}

/** wavePass's TypeScript body. */
export function waveTs(src: Raster, dst: Raster, dxRow: Float64Array, dyCol: Float64Array, wrap: boolean): void {
  const edge: Edge = wrap ? "wrap" : "clamp";
  warp(src, dst, edge, (x, y, p) => {
    p[0] = x + dxRow[y];
    p[1] = y + dyCol[x];
    return true;
  });
}

/** ZigZag styles: 0 Around Center, 1 Out From Center, 2 Pond Ripples. `amount` per cent. */
export function zigzagPass(src: Raster, dst: Raster, ridges: number, amount: number, style: number): void {
  if (routable(src, dst) && take(wasm.call(3407, [u8(src.data), src.width, src.height, ridges, amount, style]), dst)) return;
  zigzagTs(src, dst, ridges, amount, style);
}

/** zigzagPass's TypeScript body. */
export function zigzagTs(src: Raster, dst: Raster, ridges: number, amount: number, style: number): void {
  const w = src.width;
  const h = src.height;
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const rMax = Math.hypot(cx, cy);
  const k = amount / 100;
  const amp = k * 0.25 * rMax;
  warp(src, dst, "clamp", (x, y, p) => {
    const dx = x - cx;
    const dy = y - cy;
    const d = Math.hypot(dx, dy);
    if (d === 0 || ridges === 0) {
      p[0] = x;
      p[1] = y;
      return true;
    }
    const phase = (ridges * d) / rMax;
    const frac = phase - Math.floor(phase);
    const tri = 4 * Math.abs(frac - 0.5) - 1;
    if (style === 0) {
      const th = k * (Math.PI / 4) * tri;
      const c = Math.cos(th);
      const s = Math.sin(th);
      p[0] = cx + dx * c - dy * s;
      p[1] = cy + dx * s + dy * c;
      return true;
    }
    const dd = style === 1 ? d + amp * tri : d + amp * Math.sin(2 * Math.PI * phase);
    p[0] = cx + (dx / d) * dd;
    p[1] = cy + (dy / d) * dd;
    return true;
  });
}
