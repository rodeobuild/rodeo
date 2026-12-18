// Which pixels are "the same colour" as a clicked one, as Photoshop's Magic Wand, Paint Bucket and
// Magic Eraser find them: each channel (and alpha) within Tolerance of the clicked pixel's, either
// only those joined to it (Contiguous) or all over the picture, with an optionally softened edge
// (Anti-alias). Shared by the Paint tool's modes and the Pixel Selection tool.

import { NO_WASM } from "@rodeo.build/format";
import { u8 } from "./adjust/color.ts";
import { newMask, type Mask, type Raster } from "./types.ts";
import { wasm } from "./wasm.ts";

/** True when pixel byte index `i` of `r` is within `tol` (0–255) of colour `c` in every channel and alpha. */
export function near(r: Raster, i: number, c: readonly [number, number, number, number], tol: number): boolean {
  const d = r.data;
  return Math.abs(d[i] - c[0]) <= tol && Math.abs(d[i + 1] - c[1]) <= tol && Math.abs(d[i + 2] - c[2]) <= tol && Math.abs(d[i + 3] - c[3]) <= tol;
}

/** Pixel (x, y)'s RGBA. */
export function pixelAt(r: Raster, x: number, y: number): [number, number, number, number] {
  const i = (y * r.width + x) * 4;
  return [r.data[i], r.data[i + 1], r.data[i + 2], r.data[i + 3]];
}

/**
 * The pixels like pixel (x, y): 255 where within `tolerance` of its colour, 0 elsewhere; with
 * `contiguous` only those joined to it (four ways). `antiAlias` softens the edge by one pixel.
 * Empty when (x, y) is off the picture.
 */
export function floodMask(r: Raster, x: number, y: number, tolerance: number, contiguous: boolean, antiAlias = false): Mask {
  const { width: w, height: h } = r;
  // one call to the module (rust/src/flood.rs, op 701) unless a number is not finite
  if (r.data.length === w * h * 4 && Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(tolerance)) {
    const bytes = wasm.call(701, [u8(r.data), w, h, Math.floor(x), Math.floor(y), tolerance, contiguous ? 1 : 0, antiAlias ? 1 : 0]);
    if (bytes !== NO_WASM) return { width: w, height: h, data: new Uint8Array(bytes as Uint8Array) };
  }
  return floodMaskTs(r, x, y, tolerance, contiguous, antiAlias);
}

/** floodMask's TypeScript body. */
export function floodMaskTs(r: Raster, x: number, y: number, tolerance: number, contiguous: boolean, antiAlias = false): Mask {
  const { width: w, height: h } = r;
  const out = newMask(w, h);
  x = Math.floor(x);
  y = Math.floor(y);
  if (x < 0 || y < 0 || x >= w || y >= h) return out;
  const c = pixelAt(r, x, y);
  const tol = Math.max(0, Math.min(255, tolerance));
  if (!contiguous) {
    for (let p = 0, n = w * h; p < n; p++) if (near(r, p * 4, c, tol)) out.data[p] = 255;
  } else {
    // a scanline fill: each run of like pixels, then the rows over and under it
    const stack: number[] = [x, y];
    while (stack.length) {
      const sy = stack.pop()!;
      const sx = stack.pop()!;
      let p = sy * w + sx;
      if (out.data[p] || !near(r, p * 4, c, tol)) continue;
      let x0 = sx;
      while (x0 > 0 && !out.data[p - (sx - x0) - 1] && near(r, (p - (sx - x0) - 1) * 4, c, tol)) x0--;
      let x1 = sx;
      while (x1 < w - 1 && !out.data[p + (x1 - sx) + 1] && near(r, (p + (x1 - sx) + 1) * 4, c, tol)) x1++;
      p = sy * w;
      for (let xx = x0; xx <= x1; xx++) out.data[p + xx] = 255;
      for (const ny of [sy - 1, sy + 1]) {
        if (ny < 0 || ny >= h) continue;
        let inRun = false;
        for (let xx = x0; xx <= x1; xx++) {
          const q = ny * w + xx;
          const like = !out.data[q] && near(r, q * 4, c, tol);
          if (like && !inRun) stack.push(xx, ny);
          inRun = like;
        }
      }
    }
  }
  if (antiAlias) softenEdge(out);
  return out;
}

/** Half-covers the unselected pixels touching a selected one (four ways): the one-pixel soft edge of Anti-alias. In place. One call to the module (op 702). */
export function softenEdge(m: Mask): void {
  const { width: w, height: h, data } = m;
  if (data.length === w * h) {
    const out = wasm.call(702, [u8(data), w, h]);
    if (out !== NO_WASM) {
      data.set(out as Uint8Array);
      return;
    }
  }
  softenEdgeTs(m);
}

/** softenEdge's TypeScript body. */
export function softenEdgeTs(m: Mask): void {
  const { width: w, height: h, data } = m;
  const edge: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (data[p]) continue;
      if ((x > 0 && data[p - 1] === 255) || (x < w - 1 && data[p + 1] === 255) || (y > 0 && data[p - w] === 255) || (y < h - 1 && data[p + w] === 255)) edge.push(p);
    }
  }
  for (const p of edge) data[p] = 128;
}
