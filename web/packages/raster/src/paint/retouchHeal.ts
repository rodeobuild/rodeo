// The pixel passes of the repair modes (Modify's paint tools: Spot Healing Brush and Remove, Healing Brush, Patch and Red
// Eye): one brush step of the spot or healing dab, the Red Eye click, the Patch's moved selection and its picture shifted
// with the edge repeated. Each is one call to the module (rust/src/retouch.rs, module 37, ops 3701 to 3705) when its
// pictures are whole and the same size; the ...Ts bodies are the fallback and the check's reference. A dab goes to the
// module as the window of the picture it touches (the dab's box, and for the healing brush the box its source is read
// from), so a brush step moves a few kilobytes, not the picture.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "../wasm.ts";
import { newMask, newRaster, type Mask, type PixelRect, type Raster } from "../types.ts";
import { softenEdge } from "../flood.ts";

/** A picture's bytes as the module takes them (a Uint8Array over the same bytes). */
function u8(a: Uint8ClampedArray): Uint8Array {
  return new Uint8Array(a.buffer, a.byteOffset, a.length);
}

/** A window of the picture: its top-left and size, in picture pixels. */
type Win = { x: number; y: number; w: number; h: number };

/** The box a round tip covers (forDab's), inclusive; null when it covers nothing inside the picture. */
function dabBox(width: number, height: number, cx: number, cy: number, size: number): { x0: number; y0: number; x1: number; y1: number } | null {
  const radius = Math.max(0.5, size / 2);
  const x0 = Math.max(0, Math.floor(cx - radius));
  const y0 = Math.max(0, Math.floor(cy - radius));
  const x1 = Math.min(width - 1, Math.ceil(cx + radius));
  const y1 = Math.min(height - 1, Math.ceil(cy + radius));
  if (x1 < x0 || y1 < y0) return null;
  return { x0, y0, x1, y1 };
}

/** How much a round tip covers a point `d` pixels from its middle (tipWeight in paint/dab.ts). */
function tipWeight(d: number, radius: number, hardness: number): number {
  if (radius <= 0.5) return d <= 0.5 ? 1 : 0;
  if (d >= radius) return 0;
  const core = radius * Math.min(1, Math.max(0, hardness / 100));
  if (d <= core) return 1;
  const t = (d - core) / (radius - core);
  return 1 - t * t * (3 - 2 * t);
}

/** The box as a PixelRect (what markDirty takes). */
function rectOf(b: { x0: number; y0: number; x1: number; y1: number }): PixelRect {
  return { x: b.x0, y: b.y0, w: b.x1 - b.x0 + 1, h: b.y1 - b.y0 + 1 };
}

/**
 * The same bytes of a picture-sized array as a Uint8Array, so a window is copied row by row with set (a memory copy). An
 * element loop costs about 3 times as much, and a set between a Uint8ClampedArray and a Uint8Array converts element by element.
 */
function bytesOf(a: { [n: number]: number }): Uint8Array | null {
  if (a instanceof Uint8Array) return a;
  if (a instanceof Uint8ClampedArray) return u8(a);
  return null;
}

/** The pixels of a picture-sized array of `bpp` bytes a pixel, inside a window, copied out. */
function cut(a: ArrayLike<number>, bpp: number, picW: number, win: Win): Uint8Array {
  const out = new Uint8Array(win.w * win.h * bpp);
  const row = win.w * bpp;
  const src = bytesOf(a as { [n: number]: number });
  for (let y = 0; y < win.h; y++) {
    const s = ((win.y + y) * picW + win.x) * bpp;
    if (src) out.set(src.subarray(s, s + row), y * row);
    else for (let k = 0; k < row; k++) out[y * row + k] = a[s + k];
  }
  return out;
}

/** Writes `part` (cut's layout) back into the picture-sized array. */
function put(a: { [n: number]: number }, bpp: number, picW: number, win: Win, part: Uint8Array): void {
  const row = win.w * bpp;
  const dst = bytesOf(a);
  for (let y = 0; y < win.h; y++) {
    const s = ((win.y + y) * picW + win.x) * bpp;
    if (dst) dst.set(part.subarray(y * row, y * row + row), s);
    else for (let k = 0; k < row; k++) a[s + k] = part[y * row + k];
  }
}

/** Whether the module may take a dab: whole numbers, and every array the picture's size. */
function dabRoutable(raster: Raster, before: Raster, hole: Uint8Array, mask: Mask | null, cx: number, cy: number, size: number, hardness: number): boolean {
  const { width: w, height: h } = raster;
  return Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0 && before.width === w && before.height === h &&
    raster.data.length === w * h * 4 && before.data.length === w * h * 4 && hole.length === w * h &&
    (mask === null || (mask.width === w && mask.height === h && mask.data.length === w * h)) &&
    Number.isFinite(cx) && Number.isFinite(cy) && Number.isFinite(size) && Number.isFinite(hardness);
}

/**
 * One dab of Spot Healing Brush and Remove: the spot it covers is marked in `hole` (the strongest coverage so far) and
 * the raster there is tinted darker by that coverage, its colour from `before`. Returns the dab's box, or null.
 */
export function spotDab(raster: Raster, before: Raster, hole: Uint8Array, mask: Mask | null, cx: number, cy: number, size: number, hardness: number): PixelRect | null {
  const box = dabBox(raster.width, raster.height, cx, cy, size);
  if (!box) return null;
  if (dabRoutable(raster, before, hole, mask, cx, cy, size, hardness)) {
    const win: Win = { x: box.x0, y: box.y0, w: box.x1 - box.x0 + 1, h: box.y1 - box.y0 + 1 };
    const out = wasm.call(3701, [
      cut(raster.data, 4, raster.width, win),
      cut(before.data, 4, raster.width, win),
      cut(hole, 1, raster.width, win),
      mask ? cut(mask.data, 1, raster.width, win) : new Uint8Array(0),
      win.w, win.h, win.x, win.y, raster.width, raster.height, cx, cy, size, hardness, 0, 0, mask ? 1 : 0,
    ]);
    if (out !== NO_WASM) {
      const n = win.w * win.h;
      const bytes = out as Uint8Array;
      put(raster.data, 4, raster.width, win, bytes.subarray(0, n * 4));
      put(hole, 1, raster.width, win, bytes.subarray(n * 4, n * 5));
      return rectOf(box);
    }
  }
  return spotDabTs(raster, before, hole, mask, cx, cy, size, hardness);
}

/** spotDab's TypeScript body. */
export function spotDabTs(raster: Raster, before: Raster, hole: Uint8Array, mask: Mask | null, cx: number, cy: number, size: number, hardness: number): PixelRect | null {
  const box = dabBox(raster.width, raster.height, cx, cy, size);
  if (!box) return null;
  const d = raster.data;
  const b = before.data;
  const radius = Math.max(0.5, size / 2);
  for (let y = box.y0; y <= box.y1; y++) {
    for (let x = box.x0; x <= box.x1; x++) {
      let w = tipWeight(Math.hypot(x + 0.5 - cx, y + 0.5 - cy), radius, hardness);
      if (w <= 0) continue;
      const p = y * raster.width + x;
      if (mask) {
        w *= mask.data[p] / 255;
        if (w <= 0) continue;
      }
      const i = p * 4;
      const c = Math.max(hole[p], Math.round(w * 255));
      hole[p] = c;
      // the spot shows through a dark tint while it is painted
      const k = 1 - 0.5 * (c / 255);
      d[i] = b[i] * k;
      d[i + 1] = b[i + 1] * k;
      d[i + 2] = b[i + 2] * k;
      d[i + 3] = b[i + 3];
    }
  }
  return rectOf(box);
}

/**
 * One dab of the Healing Brush: the colour under the dab is moved towards the picture `dx`, `dy` away (read from
 * `before`, edges repeated), by the strongest coverage so far in `hole`. Returns the dab's box, or null.
 */
export function healDab(raster: Raster, before: Raster, hole: Uint8Array, mask: Mask | null, cx: number, cy: number, size: number, hardness: number, dx: number, dy: number): PixelRect | null {
  const box = dabBox(raster.width, raster.height, cx, cy, size);
  if (!box) return null;
  if (dabRoutable(raster, before, hole, mask, cx, cy, size, hardness) && Number.isInteger(dx) && Number.isInteger(dy)) {
    const w = raster.width;
    const h = raster.height;
    // the source of the dab: the box shifted, clamped to the picture (clamping keeps the range between its ends)
    const sx0 = Math.min(w - 1, Math.max(0, box.x0 + dx));
    const sx1 = Math.min(w - 1, Math.max(0, box.x1 + dx));
    const sy0 = Math.min(h - 1, Math.max(0, box.y0 + dy));
    const sy1 = Math.min(h - 1, Math.max(0, box.y1 + dy));
    const x0 = Math.min(box.x0, sx0);
    const y0 = Math.min(box.y0, sy0);
    const win: Win = { x: x0, y: y0, w: Math.max(box.x1, sx1) - x0 + 1, h: Math.max(box.y1, sy1) - y0 + 1 };
    const out = wasm.call(3702, [
      cut(raster.data, 4, w, win),
      cut(before.data, 4, w, win),
      cut(hole, 1, w, win),
      mask ? cut(mask.data, 1, w, win) : new Uint8Array(0),
      win.w, win.h, win.x, win.y, w, h, cx, cy, size, hardness, dx, dy, mask ? 1 : 0,
    ]);
    if (out !== NO_WASM) {
      const n = win.w * win.h;
      const bytes = out as Uint8Array;
      put(raster.data, 4, w, win, bytes.subarray(0, n * 4));
      put(hole, 1, w, win, bytes.subarray(n * 4, n * 5));
      return rectOf(box);
    }
  }
  return healDabTs(raster, before, hole, mask, cx, cy, size, hardness, dx, dy);
}

/** healDab's TypeScript body. */
export function healDabTs(raster: Raster, before: Raster, hole: Uint8Array, mask: Mask | null, cx: number, cy: number, size: number, hardness: number, dx: number, dy: number): PixelRect | null {
  const box = dabBox(raster.width, raster.height, cx, cy, size);
  if (!box) return null;
  const d = raster.data;
  const b = before.data;
  const { width: w, height: h } = before;
  const radius = Math.max(0.5, size / 2);
  for (let y = box.y0; y <= box.y1; y++) {
    for (let x = box.x0; x <= box.x1; x++) {
      let cov = tipWeight(Math.hypot(x + 0.5 - cx, y + 0.5 - cy), radius, hardness);
      if (cov <= 0) continue;
      const p = y * raster.width + x;
      if (mask) {
        cov *= mask.data[p] / 255;
        if (cov <= 0) continue;
      }
      const i = p * 4;
      const c = Math.max(hole[p], Math.round(cov * 255));
      hole[p] = c;
      const sx = Math.min(w - 1, Math.max(0, Math.round(x + dx)));
      const sy = Math.min(h - 1, Math.max(0, Math.round(y + dy)));
      const s = (sy * w + sx) * 4;
      const t = c / 255;
      for (let k = 0; k < 3; k++) d[i + k] = b[i + k] + (b[s + k] - b[i + k]) * t;
      d[i + 3] = b[i + 3];
    }
  }
  return rectOf(box);
}

/**
 * Red Eye's click: the red pupil round (x, y) is desaturated and darkened (`pupil` and `darken` in per cent), its edge
 * softened and its colour blended, changing `raster` in place. Returns the box it changed, or null.
 */
export function redEye(before: Raster, raster: Raster, mask: Mask | null, x: number, y: number, pupil: number, darken: number): PixelRect | null {
  const { width: w, height: h } = before;
  if (Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0 && raster.width === w && raster.height === h &&
    before.data.length === w * h * 4 && raster.data.length === w * h * 4 && (mask === null || (mask.width === w && mask.height === h && mask.data.length === w * h)) &&
    Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(pupil) && Number.isFinite(darken)) {
    const out = wasm.call(3703, [u8(before.data), u8(raster.data), mask ? mask.data : new Uint8Array(0), w, h, x, y, pupil, darken, mask ? 1 : 0]);
    if (out !== NO_WASM) {
      const answer = out as { bytes: Uint8Array; box: number[] };
      raster.data.set(answer.bytes);
      return answer.box.length === 4 ? { x: answer.box[0], y: answer.box[1], w: answer.box[2], h: answer.box[3] } : null;
    }
  }
  return redEyeTs(before, raster, mask, x, y, pupil, darken);
}

/** redEye's TypeScript body. */
export function redEyeTs(before: Raster, raster: Raster, mask: Mask | null, x: number, y: number, pupil: number, darken: number): PixelRect | null {
  const r = before;
  const { width: w, height: h } = r;
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  if (cx < 0 || cy < 0 || cx >= w || cy >= h) return null;
  const reach = Math.max(3, 0.05 * Math.min(w, h));
  const isRed = (p: number): boolean => {
    const i = p * 4;
    return r.data[i] >= 40 && r.data[i] > 1.5 * Math.max(r.data[i + 1], r.data[i + 2]);
  };
  // the red pixel to start from: the click, or the nearest red one within reach
  let seed = -1;
  for (let k = 0; k <= reach && seed < 0; k++) {
    for (let yy = cy - k; yy <= cy + k && seed < 0; yy++) {
      for (let xx = cx - k; xx <= cx + k; xx++) {
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        if (Math.hypot(xx - cx, yy - cy) > reach || !isRed(yy * w + xx)) continue;
        seed = yy * w + xx;
        break;
      }
    }
  }
  if (seed < 0) return null;
  // the red pixels joined to the seed, within reach of the click
  const region = redRegion(w, h, seed, (p) => isRed(p) && Math.hypot((p % w) - cx, Math.floor(p / w) - cy) <= reach);
  const limit = (reach * pupil) / 50;
  const m = newMask(w, h);
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let p = 0; p < w * h; p++) {
    if (!region[p] || Math.hypot((p % w) - cx, Math.floor(p / w) - cy) > limit) continue;
    m.data[p] = 255;
    const px = p % w;
    const py = Math.floor(p / w);
    x0 = Math.min(x0, px);
    y0 = Math.min(y0, py);
    x1 = Math.max(x1, px);
    y1 = Math.max(y1, py);
  }
  if (x1 < 0) return null;
  softenEdge(m);
  const dk = darken / 100;
  const d = raster.data;
  const b = r.data;
  for (let p = 0; p < w * h; p++) {
    if (!m.data[p]) continue;
    let cov = m.data[p] / 255;
    if (mask) cov *= mask.data[p] / 255;
    const i = p * 4;
    const red = b[i];
    const green = b[i + 1];
    const blue = b[i + 2];
    const target = ((green + blue) / 2) * (1 - dk);
    d[i] = b[i] + (target - red) * cov;
    d[i + 1] = b[i + 1] + (green * (1 - dk) - green) * cov;
    d[i + 2] = b[i + 2] + (blue * (1 - dk) - blue) * cov;
    d[i + 3] = b[i + 3];
  }
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** The pixels joined (four ways) to `seed` that `ok` accepts, as a picture-sized 0/1 array. */
function redRegion(w: number, h: number, seed: number, ok: (p: number) => boolean): Uint8Array {
  const out = new Uint8Array(w * h);
  const stack = [seed];
  out[seed] = 1;
  while (stack.length) {
    const p = stack.pop()!;
    const x = p % w;
    const y = Math.floor(p / w);
    for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
      if (q < 0 || out[q] || !ok(q)) continue;
      out[q] = 1;
      stack.push(q);
    }
  }
  return out;
}

/** The picture's mask moved by (ox, oy): a pixel is selected where the one (ox, oy) away was. */
export function movedMask(m: Mask, ox: number, oy: number): Mask {
  if (Number.isInteger(ox) && Number.isInteger(oy) && Number.isInteger(m.width) && m.width > 0 && Number.isInteger(m.height) && m.height > 0 &&
    m.data.length === m.width * m.height) {
    const out = wasm.call(3704, [m.data, m.width, m.height, ox, oy]);
    if (out !== NO_WASM) return { width: m.width, height: m.height, data: new Uint8Array(out as Uint8Array) };
  }
  return movedMaskTs(m, ox, oy);
}

/** movedMask's TypeScript body. */
export function movedMaskTs(m: Mask, ox: number, oy: number): Mask {
  const out = newMask(m.width, m.height);
  for (let y = 0; y < m.height; y++) {
    const sy = y - oy;
    if (sy < 0 || sy >= m.height) continue;
    for (let x = 0; x < m.width; x++) {
      const sx = x - ox;
      if (sx < 0 || sx >= m.width) continue;
      out.data[y * m.width + x] = m.data[sy * m.width + sx];
    }
  }
  return out;
}

/** The picture shifted by (ox0, oy0) whole pixels, the edges repeated (the Patch's source). */
export function shiftedEdge(r: Raster, ox0: number, oy0: number): Raster {
  const ox = Math.round(ox0);
  const oy = Math.round(oy0);
  const { width: w, height: h } = r;
  if (Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0 && r.data.length === w * h * 4 && Number.isFinite(ox) && Number.isFinite(oy)) {
    const bytes = wasm.call(3705, [u8(r.data), w, h, ox, oy]);
    if (bytes !== NO_WASM) {
      const out = newRaster(w, h);
      out.data.set(bytes as Uint8Array);
      return out;
    }
  }
  return shiftedEdgeTs(r, ox0, oy0);
}

/** shiftedEdge's TypeScript body. */
export function shiftedEdgeTs(r: Raster, ox0: number, oy0: number): Raster {
  const ox = Math.round(ox0);
  const oy = Math.round(oy0);
  const out = newRaster(r.width, r.height);
  for (let y = 0; y < r.height; y++) {
    const sy = Math.min(r.height - 1, Math.max(0, y + oy));
    for (let x = 0; x < r.width; x++) {
      const sx = Math.min(r.width - 1, Math.max(0, x + ox));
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
