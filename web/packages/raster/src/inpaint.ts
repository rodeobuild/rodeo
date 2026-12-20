// Repairing pixels from the pixels round them: inpaint fills a hole with patches copied from the
// picture around it (Spot Healing, Remove, Content-Aware Fill) and then matches the fill's colour
// to the edge; healBlend lays a copied patch's detail over the colour round it (Healing Brush,
// Patch). Pure: no DOM. Both work on a picture's straight RGBA pixels (types.ts).

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { cloneRaster, type Mask, type Raster } from "./types.ts";

/** Options of inpaint: the patch size (3–25, odd), the random search's seed, how far round the hole to search (pixels), how many random tries a pixel makes, and texture (a texture made from round the hole, with no edge matching). */
export interface InpaintOpts {
  readonly patch?: number;
  readonly seed?: number;
  readonly reach?: number;
  readonly samples?: number;
  readonly texture?: boolean;
}

/** A seeded random number generator in [0, 1): the same seed gives the same fill every time. */
function randomOf(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Fills the pixels of `r` where `hole` is above 0, in place. The colour comes first, as a smooth
 * fill of the known colour round the hole (harmonic: it meets the edge and follows a ramp). Then,
 * from the edge inward, each hole pixel takes the detail (the colour above that smooth colour) of the
 * best-matching patch found by a random search, with propagation from its neighbours, among the
 * known pixels round the hole.
 */
export function inpaint(r: Raster, hole: Mask, opts: InpaintOpts = {}): void {
  const { width: w, height: h } = r;
  const patch = opts.patch ?? 9;
  const seed = opts.seed ?? 1;
  const reach = opts.reach ?? null;
  const samples = opts.samples ?? 12;
  if (
    r.data instanceof Uint8ClampedArray && hole.data instanceof Uint8Array &&
    Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0 &&
    r.data.length === w * h * 4 && hole.width === w && hole.height === h && hole.data.length === w * h &&
    Number.isInteger(patch) && Number.isFinite(seed) && (reach === null || Number.isInteger(reach)) && Number.isInteger(samples)
  ) {
    const out = wasm.call(301, [new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.length), w, h, hole.data, patch, seed, reach, samples, opts.texture === true]);
    if (out !== NO_WASM) {
      r.data.set(out as Uint8Array);
      return;
    }
  }
  inpaintTs(r, hole, opts);
}

/** The TypeScript inpaint (inpaint's body, kept for the module's fallback and its check). */
export function inpaintTs(r: Raster, hole: Mask, opts: InpaintOpts = {}): void {
  const { width: w, height: h } = r;
  if (hole.width !== w || hole.height !== h) throw new Error("inpaint: the hole and the picture differ in size");
  const n = w * h;
  const d = r.data;
  const inHole = new Uint8Array(n);
  let count = 0;
  let bx0 = w;
  let by0 = h;
  let bx1 = -1;
  let by1 = -1;
  for (let p = 0; p < n; p++) {
    if (hole.data[p] === 0) continue;
    inHole[p] = 1;
    count++;
    const x = p % w;
    const y = (p - x) / w;
    if (x < bx0) bx0 = x;
    if (x > bx1) bx1 = x;
    if (y < by0) by0 = y;
    if (y > by1) by1 = y;
  }
  if (count === 0) return;

  const size = Math.min(25, Math.max(3, 2 * Math.floor((opts.patch ?? 9) / 2) + 1));
  const half = (size - 1) >> 1;
  const reach = Math.max(size, opts.reach ?? size * 4);
  const samples = Math.max(1, Math.min(64, Math.floor(opts.samples ?? 12)));
  const texture = opts.texture === true;
  const rand = randomOf(opts.seed ?? 1);

  // the work area: every pixel this fill reads or writes, the hole's box grown by the search reach
  const pad = reach + half + 2;
  const rx0 = Math.max(0, bx0 - pad);
  const ry0 = Math.max(0, by0 - pad);
  const rw = Math.min(w - 1, bx1 + pad) - rx0 + 1;
  const rh = Math.min(h - 1, by1 + pad) - ry0 + 1;
  const ln = rw * rh;
  const local = (x: number, y: number): number => ((y - ry0) * rw + (x - rx0)) * 3;

  // detail: each known pixel's colour above its own 7 × 7 smooth colour (known pixels only)
  const SMOOTH = 3;
  const res = new Float32Array(ln * 3);
  for (let y = ry0; y < ry0 + rh; y++) {
    for (let x = rx0; x < rx0 + rw; x++) {
      const p = y * w + x;
      if (inHole[p]) continue;
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      let c = 0;
      for (let yy = Math.max(0, y - SMOOTH); yy <= Math.min(h - 1, y + SMOOTH); yy++) {
        for (let xx = Math.max(0, x - SMOOTH); xx <= Math.min(w - 1, x + SMOOTH); xx++) {
          const q = yy * w + xx;
          if (inHole[q]) continue;
          s0 += d[q * 4];
          s1 += d[q * 4 + 1];
          s2 += d[q * 4 + 2];
          c++;
        }
      }
      const L = local(x, y);
      res[L] = d[p * 4] - s0 / c;
      res[L + 1] = d[p * 4 + 1] - s1 / c;
      res[L + 2] = d[p * 4 + 2] - s2 / c;
    }
  }

  // base: the smooth colour of the hole, a harmonic fill from the known pixels round it. It starts
  // from a linear interpolation along each row and column, then relaxes so the hole's edge matches.
  const base = new Float32Array(ln * 3);
  const holePixels = new Int32Array(count);
  let hc = 0;
  for (let p = 0; p < n; p++) if (inHole[p]) holePixels[hc++] = p;
  for (const p of holePixels) {
    const x = p % w;
    const y = (p - x) / w;
    const L = local(x, y);
    let s0 = 0;
    let s1 = 0;
    let s2 = 0;
    let c = 0;
    let l = x - 1;
    while (l >= 0 && inHole[y * w + l]) l--;
    let rt = x + 1;
    while (rt < w && inHole[y * w + rt]) rt++;
    if (l >= 0 && rt < w) {
      const t = (x - l) / (rt - l);
      const a = (y * w + l) * 4;
      const b = (y * w + rt) * 4;
      s0 += d[a] * (1 - t) + d[b] * t;
      s1 += d[a + 1] * (1 - t) + d[b + 1] * t;
      s2 += d[a + 2] * (1 - t) + d[b + 2] * t;
      c++;
    }
    let u = y - 1;
    while (u >= 0 && inHole[u * w + x]) u--;
    let dn = y + 1;
    while (dn < h && inHole[dn * w + x]) dn++;
    if (u >= 0 && dn < h) {
      const t = (y - u) / (dn - u);
      const a = (u * w + x) * 4;
      const b = (dn * w + x) * 4;
      s0 += d[a] * (1 - t) + d[b] * t;
      s1 += d[a + 1] * (1 - t) + d[b + 1] * t;
      s2 += d[a + 2] * (1 - t) + d[b + 2] * t;
      c++;
    }
    if (c === 0) {
      // no known pixel in its row or column: the mean of the known pixels round it
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
        if (q < 0 || inHole[q]) continue;
        s0 += d[q * 4];
        s1 += d[q * 4 + 1];
        s2 += d[q * 4 + 2];
        c++;
      }
      if (c === 0) continue;
    }
    base[L] = s0 / c;
    base[L + 1] = s1 / c;
    base[L + 2] = s2 / c;
  }
  const RELAX = 60;
  for (let it = 0; it < RELAX; it++) {
    for (const p of holePixels) {
      const x = p % w;
      const y = (p - x) / w;
      const L = local(x, y);
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      let c = 0;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
        if (q < 0) continue;
        if (inHole[q]) {
          const M = local(q % w, (q - (q % w)) / w);
          s0 += base[M];
          s1 += base[M + 1];
          s2 += base[M + 2];
        } else {
          s0 += d[q * 4];
          s1 += d[q * 4 + 1];
          s2 += d[q * 4 + 2];
        }
        c++;
      }
      if (c === 0) continue;
      base[L] = s0 / c;
      base[L + 1] = s1 / c;
      base[L + 2] = s2 / c;
    }
  }

  // known: the pixels that hold a picture now (the original ones, then each filled pixel)
  const known = new Uint8Array(n);
  for (let p = 0; p < n; p++) known[p] = inHole[p] ? 0 : 1;
  const srcX = new Int32Array(n);
  const srcY = new Int32Array(n);
  const hasSrc = new Uint8Array(n);

  /** The squared colour difference between the target patch at (tx, ty) and the patch at (cx, cy), over the target's known pixels; Infinity when a source pixel that matches is unknown. */
  const cost = (tx: number, ty: number, cx: number, cy: number): number => {
    let s = 0;
    for (let dy = -half; dy <= half; dy++) {
      const yy = ty + dy;
      const sy = cy + dy;
      if (yy < 0 || yy >= h) continue;
      for (let dx = -half; dx <= half; dx++) {
        const xx = tx + dx;
        if (xx < 0 || xx >= w) continue;
        const tp = yy * w + xx;
        if (!known[tp]) continue;
        const sp = sy * w + cx + dx;
        if (!known[sp]) return Infinity;
        const a = tp * 4;
        const b = sp * 4;
        const e0 = d[a] - d[b];
        const e1 = d[a + 1] - d[b + 1];
        const e2 = d[a + 2] - d[b + 2];
        s += e0 * e0 + e1 * e1 + e2 * e2;
      }
    }
    return s;
  };

  // the hole's pixels in onion order: those touching known pixels first, then inward
  const order = new Int32Array(count);
  const queued = new Uint8Array(n);
  let qt = 0;
  for (const p of holePixels) {
    const x = p % w;
    const y = (p - x) / w;
    const touches = (x > 0 && !inHole[p - 1]) || (x < w - 1 && !inHole[p + 1]) || (y > 0 && !inHole[p - w]) || (y < h - 1 && !inHole[p + w]);
    if (touches) {
      queued[p] = 1;
      order[qt++] = p;
    }
  }
  for (let qi = 0; qi < qt; qi++) {
    const p = order[qi];
    const x = p % w;
    const y = (p - x) / w;
    let best = Infinity;
    let bx = -1;
    let by = -1;
    const tryAt = (cx: number, cy: number): void => {
      if (cx < half || cy < half || cx > w - 1 - half || cy > h - 1 - half) return;
      // a source outside the work area has no detail (res) there: its colour would come out NaN, black
      if (cx < rx0 || cy < ry0 || cx >= rx0 + rw || cy >= ry0 + rh) return;
      if (!known[cy * w + cx]) return;
      const c = cost(x, y, cx, cy);
      if (c < best) {
        best = c;
        bx = cx;
        by = cy;
      }
    };
    // the search window: the hole's box, grown by the reach, kept inside the picture
    const wx0 = Math.max(half, bx0 - reach);
    const wx1 = Math.min(w - 1 - half, bx1 + reach);
    const wy0 = Math.max(half, by0 - reach);
    const wy1 = Math.min(h - 1 - half, by1 + reach);
    if (!texture) {
      // propagation: the sources of the left and upper neighbours, moved one pixel on
      if (x > 0 && hasSrc[p - 1]) tryAt(srcX[p - 1] + 1, srcY[p - 1]);
      if (y > 0 && hasSrc[p - w]) tryAt(srcX[p - w], srcY[p - w] + 1);
    }
    if (wx1 >= wx0 && wy1 >= wy0) {
      for (let k = 0; k < samples; k++) tryAt(wx0 + Math.floor(rand() * (wx1 - wx0 + 1)), wy0 + Math.floor(rand() * (wy1 - wy0 + 1)));
    }
    if (!texture && bx >= 0) {
      // refinement: random tries closer and closer to the best so far
      for (let rad = Math.max(wx1 - wx0, wy1 - wy0) / 2; rad >= 1; rad /= 2) {
        for (let k = 0; k < 2; k++) tryAt(bx + Math.round((rand() * 2 - 1) * rad), by + Math.round((rand() * 2 - 1) * rad));
      }
    }
    if (bx < 0) {
      // nothing in the window: any known place in the picture
      for (let k = 0; k < 64; k++) tryAt(half + Math.floor(rand() * (w - 2 * half)), half + Math.floor(rand() * (h - 2 * half)));
    }
    const a = p * 4;
    const L = local(x, y);
    if (bx >= 0) {
      const q = by * w + bx;
      const M = local(bx, by);
      for (let k = 0; k < 3; k++) {
        res[L + k] = res[M + k];
        d[a + k] = Math.min(255, Math.max(0, Math.round(base[L + k] + res[L + k])));
      }
      d[a + 3] = d[q * 4 + 3];
      srcX[p] = bx;
      srcY[p] = by;
      hasSrc[p] = 1;
    } else {
      for (let k = 0; k < 3; k++) d[a + k] = Math.min(255, Math.max(0, Math.round(base[L + k])));
      d[a + 3] = 255;
    }
    known[p] = 1;
    // the hole pixels next to this one join the queue
    for (const np of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
      if (np >= 0 && inHole[np] && !queued[np]) {
        queued[np] = 1;
        order[qt++] = np;
      }
    }
  }
}

/** A summed-area table of `a` (w × h): entry (x, y) holds the sum of everything above and left of it, one row and column larger. */
function sumTable(a: Float64Array, w: number, h: number): Float64Array {
  const W = w + 1;
  const s = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      s[(y + 1) * W + x + 1] = a[y * w + x] + s[y * W + x + 1] + s[(y + 1) * W + x] - s[y * W + x];
    }
  }
  return s;
}

/** The sum over the square of radius `r` round (x, y), clipped to a w × h picture, and its pixel count. */
function windowSum(s: Float64Array, w: number, h: number, x: number, y: number, r: number): { sum: number; n: number } {
  const x0 = Math.max(0, x - r);
  const y0 = Math.max(0, y - r);
  const x1 = Math.min(w - 1, x + r) + 1;
  const y1 = Math.min(h - 1, y + r) + 1;
  const W = w + 1;
  const sum = s[y1 * W + x1] - s[y0 * W + x1] - s[y1 * W + x0] + s[y0 * W + x0];
  return { sum, n: (x1 - x0) * (y1 - y0) };
}

/**
 * Poisson-like blend: where `mask` is above 0, the result keeps `src`'s detail (src minus its own
 * soft blur) on the colour `dst` has round it (dst's blur over the pixels not masked, so the masked
 * pixels take the colour of their surroundings). The mask's value mixes the blend with `dst`.
 * Returns a new raster the size of `dst`; the picture outside the mask is `dst` unchanged.
 */
export function healBlend(src: Raster, dst: Raster, mask: Mask): Raster {
  const { width: w, height: h } = dst;
  if (
    src.data instanceof Uint8ClampedArray && dst.data instanceof Uint8ClampedArray && mask.data instanceof Uint8Array &&
    Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0 &&
    src.width === w && src.height === h && mask.width === w && mask.height === h &&
    src.data.length === w * h * 4 && dst.data.length === w * h * 4 && mask.data.length === w * h
  ) {
    const out = wasm.call(302, [new Uint8Array(src.data.buffer, src.data.byteOffset, src.data.length), new Uint8Array(dst.data.buffer, dst.data.byteOffset, dst.data.length), mask.data, w, h]);
    if (out !== NO_WASM) {
      const b = out as Uint8Array;
      return { width: w, height: h, data: new Uint8ClampedArray(b.buffer, b.byteOffset, b.length) };
    }
  }
  return healBlendTs(src, dst, mask);
}

/** The TypeScript healBlend (healBlend's body, kept for the module's fallback and its check). */
export function healBlendTs(src: Raster, dst: Raster, mask: Mask): Raster {
  const { width: w, height: h } = dst;
  if (src.width !== w || src.height !== h || mask.width !== w || mask.height !== h) throw new Error("healBlend: the pictures and mask differ in size");
  const out = cloneRaster(dst);
  let bx0 = w;
  let by0 = h;
  let bx1 = -1;
  let by1 = -1;
  for (let p = 0; p < w * h; p++) {
    if (mask.data[p] === 0) continue;
    const x = p % w;
    const y = (p - x) / w;
    if (x < bx0) bx0 = x;
    if (x > bx1) bx1 = x;
    if (y < by0) by0 = y;
    if (y > by1) by1 = y;
  }
  if (bx1 < 0) return out;
  // work on the mask's box, padded so the blurs see the picture round it
  const PAD = 8;
  const x0 = Math.max(0, bx0 - PAD);
  const y0 = Math.max(0, by0 - PAD);
  const cw = Math.min(w - 1, bx1 + PAD) - x0 + 1;
  const ch = Math.min(h - 1, by1 + PAD) - y0 + 1;
  const cn = cw * ch;
  const m = new Float64Array(cn);
  const keep = new Float64Array(cn);
  const inside: number[] = [];
  for (let cy = 0; cy < ch; cy++) {
    for (let cx = 0; cx < cw; cx++) {
      const c = cy * cw + cx;
      m[c] = mask.data[(y0 + cy) * w + x0 + cx] / 255;
      keep[c] = 1 - m[c];
      if (m[c] > 0) inside.push(c);
    }
  }
  const satKeep = sumTable(keep, cw, ch);
  const DETAIL = 3;
  for (let k = 0; k < 3; k++) {
    const sv = new Float64Array(cn);
    const dv = new Float64Array(cn);
    for (let cy = 0; cy < ch; cy++) {
      for (let cx = 0; cx < cw; cx++) {
        const i = ((y0 + cy) * w + x0 + cx) * 4 + k;
        const c = cy * cw + cx;
        sv[c] = src.data[i];
        dv[c] = dst.data[i];
      }
    }
    const satSrc = sumTable(sv, cw, ch);
    const satKnown = sumTable(Float64Array.from(dv, (v, c) => v * keep[c]), cw, ch);
    // dst's colour round the mask: the normalised blur over the unmasked pixels, the radius growing
    // until each masked pixel has some unmasked pixel in reach
    const low = new Float64Array(cn);
    const done = new Uint8Array(cn);
    let open = inside.length;
    for (let rad = 4; open > 0; rad *= 2) {
      for (const c of inside) {
        if (done[c]) continue;
        const cx = c % cw;
        const cy = (c - cx) / cw;
        const den = windowSum(satKeep, cw, ch, cx, cy, rad);
        if (den.sum <= 1e-9) continue;
        low[c] = windowSum(satKnown, cw, ch, cx, cy, rad).sum / den.sum;
        done[c] = 1;
        open--;
      }
      if (rad > Math.max(cw, ch)) break;
    }
    for (const c of inside) if (!done[c]) low[c] = dv[c];
    for (const c of inside) {
      const cx = c % cw;
      const cy = (c - cx) / cw;
      const blur = windowSum(satSrc, cw, ch, cx, cy, DETAIL);
      const detail = sv[c] - blur.sum / blur.n;
      const target = low[c] + detail;
      const v = dv[c] + m[c] * (target - dv[c]);
      out.data[((y0 + cy) * w + x0 + cx) * 4 + k] = Math.min(255, Math.max(0, Math.round(v)));
    }
  }
  return out;
}
