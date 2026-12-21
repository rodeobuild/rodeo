// The erasers' passes (the editor's paint/basicErase.ts): Eraser (round, pencil or block tip; Erase to History), Background
// Eraser (clears what is like the colour under its centre) and Magic Eraser (one click clears a same-colour region). A stroke's
// dabs go to the module in one call per move or path (rust/src/paint_erase.rs, module 40, ops 4001 to 4003); the ...Ts bodies
// are the fallback and the check's reference. Dissolve does not apply to erasing, so there is no routing condition for it.

import { floodMask, near } from "../flood.ts";
import type { Mask, Raster } from "../types.ts";
import { buildUpS, coverOfS, cutOf, dabsFinite, forDabTs, markDirtyRect, putBatch, runBatch, windowOfDabs, type PaintStroke, type Win } from "./paintBatch.ts";

/** The tip of an eraser: round (soft by Hardness), hard (Pencil: whole pixels), or square (Block). */
export type EraseTip = "round" | "hard" | "square";

const TIP_CODE: Record<EraseTip, number> = { round: 0, hard: 1, square: 2 };

/** The Eraser's settings; `history` is the picture to erase back to, or null to erase to nothing (Erase to History off). */
export interface EraserOpts {
  readonly size: number;
  readonly hardness: number;
  readonly opacity: number;
  readonly flow: number;
  readonly tip: EraseTip;
  readonly history: Raster | null;
}

/** Background Eraser's settings. */
export interface BgEraserOpts {
  readonly size: number;
  readonly hardness: number;
  readonly tolerance: number;
  readonly discontiguous: boolean;
  readonly protect: boolean;
  readonly fg: { readonly r: number; readonly g: number; readonly b: number };
}

/** Magic Eraser's settings (a click). */
export interface MagicEraserOpts {
  readonly tolerance: number;
  readonly antiAlias: boolean;
  readonly contiguous: boolean;
  readonly opacity: number;
}

/** The window a batch of erasers' dabs needs: every dab's box and a pixel more. */
function eraseWindow(s: PaintStroke, pts: Float64Array, size: number): Win | null {
  return windowOfDabs(s.raster, pts, Math.max(0.5, size / 2) + 2);
}

/** Eraser: lowers alpha with the brush's build-up, or erases each pixel back to the History. */
export function eraserDabs(s: PaintStroke, pts: ArrayLike<number>, o: EraserOpts): void {
  if (dabsFinite(pts)) {
    const P = pts instanceof Float64Array ? pts : Float64Array.from(pts);
    const win = eraseWindow(s, P, o.size);
    if (!win) return;
    const cover = coverOfS(s);
    const tail = o.history ? cutWindow(o.history, win, s.raster.width) : undefined;
    const out = runBatch(4001, s, win, P, cover, new Float64Array(0), [o.size, o.hardness, o.opacity, o.flow, TIP_CODE[o.tip], o.history ? 1 : 0], tail);
    if (out) {
      putBatch(s, win, out, cover);
      return;
    }
  }
  eraserDabsTs(s, pts, o);
}

/** The window of the History picture, as the module takes it (4 bytes a pixel). */
function cutWindow(r: Raster, win: Win, picW: number): Uint8Array {
  return cutOf(r.data, 4, picW, win, (n) => new Uint8Array(n));
}

/** eraseTo (basicErase.ts): pixel `i` taken back to the before picture with its alpha lowered by `c`, or toward the History. */
function eraseToTs(s: PaintStroke, i: number, c: number, from: Raster | null): void {
  const b = s.before.data;
  const d = s.raster.data;
  if (from) {
    const h = from.data;
    for (let k = 0; k < 4; k++) d[i + k] = b[i + k] + (h[i + k] - b[i + k]) * c;
    return;
  }
  d[i] = b[i];
  d[i + 1] = b[i + 1];
  d[i + 2] = b[i + 2];
  d[i + 3] = b[i + 3] * (1 - c);
}

/** eachTip (basicCommon.ts) on whole arrays: `fn(i, w, p)` for each pixel the tip covers, its byte index, weight and pixel index. */
function eachTipTs(s: PaintStroke, cx: number, cy: number, size: number, hardness: number, tip: EraseTip, fn: (i: number, w: number, p: number) => void): void {
  if (tip === "round") {
    forDabTs(s, cx, cy, size, hardness, (i, w) => fn(i, w, i >> 2));
    return;
  }
  if (tip === "hard") {
    forDabTs(s, Math.floor(cx) + 0.5, Math.floor(cy) + 0.5, size, 100, (i, w) => fn(i, w, i >> 2));
    return;
  }
  const { raster, mask } = s;
  const half = Math.max(0.5, size / 2);
  const x0 = Math.max(0, Math.floor(cx - half));
  const y0 = Math.max(0, Math.floor(cy - half));
  const x1 = Math.min(raster.width - 1, Math.ceil(cx + half));
  const y1 = Math.min(raster.height - 1, Math.ceil(cy + half));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (Math.abs(x + 0.5 - cx) > half || Math.abs(y + 0.5 - cy) > half) continue;
      const p = y * raster.width + x;
      let w = 1;
      if (mask) {
        w = mask.data[p] / 255;
        if (w <= 0) continue;
      }
      fn(p * 4, w, p);
    }
  }
  if (x1 >= x0 && y1 >= y0) markDirtyRect(s, { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
}

/** eraserDabs's TypeScript body. */
export function eraserDabsTs(s: PaintStroke, pts: ArrayLike<number>, o: EraserOpts): void {
  const a = o.opacity / 100;
  const flow = o.flow / 100;
  const cov = coverOfS(s);
  for (let k = 0; k < pts.length; k += 2) {
    eachTipTs(s, pts[k], pts[k + 1], o.size, o.hardness, o.tip, (i, w, p) => {
      eraseToTs(s, i, buildUpS(cov, p, a, flow * w), o.history);
    });
  }
}

/** Background Eraser: clears what is like the colour under its centre, cut to the tip (and to what joins the centre, unless discontiguous). */
export function bgEraserDabs(s: PaintStroke, pts: ArrayLike<number>, o: BgEraserOpts): void {
  if (dabsFinite(pts)) {
    const P = pts instanceof Float64Array ? pts : Float64Array.from(pts);
    const win = eraseWindow(s, P, o.size);
    if (!win) return;
    const cover = coverOfS(s);
    const out = runBatch(4002, s, win, P, cover, new Float64Array(0), [o.size, o.hardness, o.tolerance, o.discontiguous ? 1 : 0, o.protect ? 1 : 0, o.fg.r, o.fg.g, o.fg.b]);
    if (out) {
      putBatch(s, win, out, cover);
      return;
    }
  }
  bgEraserDabsTs(s, pts, o);
}

/** bgEraserDabs's TypeScript body. */
export function bgEraserDabsTs(s: PaintStroke, pts: ArrayLike<number>, o: BgEraserOpts): void {
  const r = s.before;
  const W = r.width;
  const H = r.height;
  const fg: [number, number, number, number] = [o.fg.r, o.fg.g, o.fg.b, 255];
  for (let k = 0; k < pts.length; k += 2) {
    const x = pts[k];
    const y = pts[k + 1];
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    // the colour under the centre, from the picture as it was at the stroke's start
    if (cx < 0 || cy < 0 || cx >= W || cy >= H) continue;
    const sampleI = (cy * W + cx) * 4;
    const sample: [number, number, number, number] = [r.data[sampleI], r.data[sampleI + 1], r.data[sampleI + 2], r.data[sampleI + 3]];
    const tol = o.tolerance * 2.55;
    const centre = cy * W + cx;
    // the tip's pixels that are like the sample (and not the foreground when protected), with their weights
    const tipW = new Map<number, number>();
    eachTipTs(s, x, y, o.size, o.hardness, "round", (i, w, p) => {
      if (!near(r, i, sample, tol)) return;
      if (o.protect && near(r, i, fg, tol)) return;
      tipW.set(p, w);
    });
    const cover = coverOfS(s);
    const clear = (p: number, w: number): void => {
      cover[p] = Math.max(cover[p], w);
      eraseToTs(s, p * 4, cover[p], null);
    };
    if (o.discontiguous) {
      for (const [p, w] of tipW) clear(p, w);
      continue;
    }
    // contiguous: only what joins the centre, through the tip's pixels
    if (!tipW.has(centre)) continue;
    const seen = new Set<number>([centre]);
    const stack = [centre];
    while (stack.length) {
      const p = stack.pop()!;
      clear(p, tipW.get(p) ?? 0);
      const px = p % W;
      const around = [px > 0 ? p - 1 : -1, px < W - 1 ? p + 1 : -1, p >= W ? p - W : -1, p < W * (H - 1) ? p + W : -1];
      for (const n of around) {
        if (n >= 0 && !seen.has(n) && tipW.has(n)) {
          seen.add(n);
          stack.push(n);
        }
      }
    }
  }
}

/** Magic Eraser: a click clears the pixels like the one clicked, cut to the selection; the whole picture is the window. */
export function magicEraserClick(s: PaintStroke, x: number, y: number, o: MagicEraserOpts): void {
  const P = Float64Array.from([x, y]);
  if (dabsFinite(P)) {
    const W = s.raster.width;
    const H = s.raster.height;
    const win = { x: 0, y: 0, w: W, h: H };
    const out = runBatch(4003, s, win, P, null, new Float64Array(0), [o.tolerance, o.antiAlias ? 1 : 0, o.contiguous ? 1 : 0, o.opacity]);
    if (out) {
      putBatch(s, win, out, null);
      return;
    }
  }
  magicEraserClickTs(s, x, y, o);
}

/** magicEraserClick's TypeScript body. */
export function magicEraserClickTs(s: PaintStroke, x: number, y: number, o: MagicEraserOpts): void {
  const r = s.before;
  const m: Mask = floodMask(r, x, y, o.tolerance, o.contiguous, o.antiAlias);
  const a = o.opacity / 100;
  const d = s.raster.data;
  let x0 = r.width;
  let y0 = r.height;
  let x1 = -1;
  let y1 = -1;
  for (let p = 0; p < m.data.length; p++) {
    if (!m.data[p]) continue;
    let e = (m.data[p] / 255) * a;
    if (s.mask) e *= s.mask.data[p] / 255;
    if (e <= 0) continue;
    const i = p * 4;
    d[i + 3] = r.data[i + 3] * (1 - e);
    const px = p % r.width;
    const py = (p - px) / r.width;
    x0 = Math.min(x0, px);
    y0 = Math.min(y0, py);
    x1 = Math.max(x1, px);
    y1 = Math.max(y1, py);
  }
  if (x1 >= 0) markDirtyRect(s, { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
}
