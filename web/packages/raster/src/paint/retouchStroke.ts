// The retouch brushes' passes that copy colour: the Art History Brush (artHistoryDabs, module 42 op 4201) and the stamps
// (stampDabs, op 4202: Clone Stamp, Pattern Stamp and History Brush). A stroke's dabs go to the module in one call per move
// or path, over the window of the picture they touch and the window of the source they read; the ...Ts bodies are the
// fallback (and the check's reference) and do the same dab by dab on whole pictures. Pure: no DOM, no editor.
// The Pattern Stamp's tile is made by the editor (retouchPatterns.ts) once per stroke, not per dab.

import { BLEND_MODES, blendPixel, type BlendMode } from "../blend.ts";
import type { Raster } from "../types.ts";
import { blendIndexOf, buildUpS, coverOfS, cutOf, dabsFinite, forDabTs, putBatch, runBatch, windowOfDabs, type PaintStroke, type Win } from "./paintBatch.ts";

/** A dab's box pad: the tip's radius and a pixel for the edge (basicStroke.ts's padOf). */
function padOf(size: number): number {
  return Math.max(0.5, size / 2) + 2;
}

/** The dabs as a Float64Array of x, y pairs (a copy unless they already are one). */
function dabsOf(pts: ArrayLike<number>): Float64Array {
  return pts instanceof Float64Array ? pts : Float64Array.from(pts);
}

/** A small hash of two integers, 0–1, the same for the same pair (the stamp's Impressionist jitter). */
export function hash01(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/** The stamp's settings: the tip, its Opacity and Flow (0–100), and the blend mode's name. */
export interface StampOpts {
  readonly size: number;
  readonly hardness: number;
  readonly opacity: number;
  readonly flow: number;
  readonly mode: string;
}

/** A stamp's source: its picture, the offset each dab reads it at, whether it repeats (a pattern), and the Impressionist jitter. */
export interface StampSource {
  readonly raster: Raster;
  readonly dx: number;
  readonly dy: number;
  readonly wrap: boolean;
  /** when set, each dab reads a pixel up to this far from the offset point (Impressionist) */
  readonly jitter?: number;
}

/** The stamp's source window: the pixels of the source the dabs can read, as a window of the source picture. */
function sourceWindow(src: StampSource, pts: Float64Array, pad: number): Win {
  const sr = src.raster;
  if (src.wrap) return { x: 0, y: 0, w: sr.width, h: sr.height };
  const shifted = new Float64Array(pts.length);
  for (let k = 0; k < pts.length; k += 2) {
    shifted[k] = pts[k] + src.dx;
    shifted[k + 1] = pts[k + 1] + src.dy;
  }
  return windowOfDabs(sr, shifted, pad + (src.jitter ?? 0)) ?? { x: 0, y: 0, w: 0, h: 0 };
}

/** Stamp dabs (stampDab in retouchStamp's TypeScript, dab by dab): each pixel under the tip takes the source's colour at its offset point. */
export function stampDabs(s: PaintStroke, pts: ArrayLike<number>, src: StampSource, o: StampOpts): void {
  const idx = blendIndexOf(BLEND_MODES, o.mode);
  if (idx >= 0 && o.mode !== "dissolve" && dabsFinite(pts) && Number.isFinite(src.dx) && Number.isFinite(src.dy)) {
    const P = dabsOf(pts);
    const win = windowOfDabs(s.raster, P, padOf(o.size));
    if (!win) return;
    const sr = src.raster;
    const sw = sourceWindow(src, P, padOf(o.size));
    const tail = cutOf(sr.data, 4, sr.width, sw, (n) => new Uint8Array(n));
    const cover = coverOfS(s);
    const out = runBatch(4202, s, win, P, cover, new Float64Array(0), [o.size, o.hardness, o.opacity, o.flow, idx, src.dx, src.dy, src.wrap ? 1 : 0, src.jitter ?? 0, sw.x, sw.y, sw.w, sw.h, sr.width, sr.height], tail);
    if (out) {
      putBatch(s, win, out, cover);
      return;
    }
  }
  stampDabsTs(s, pts, src, o);
}

/** stampDabs's TypeScript body. */
export function stampDabsTs(s: PaintStroke, pts: ArrayLike<number>, src: StampSource, o: StampOpts): void {
  const cov = coverOfS(s);
  const d = s.raster.data;
  const b = s.before.data;
  const a = o.opacity / 100;
  const flow = o.flow / 100;
  const sr = src.raster;
  const mode = o.mode as BlendMode;
  for (let k = 0; k < pts.length; k += 2) {
    forDabTs(s, pts[k], pts[k + 1], o.size, o.hardness, (i, w, px, py) => {
      let sx = Math.round(px + src.dx);
      let sy = Math.round(py + src.dy);
      if (src.jitter) {
        sx += Math.round((hash01(px, py) * 2 - 1) * src.jitter);
        sy += Math.round((hash01(py, px) * 2 - 1) * src.jitter);
      }
      if (src.wrap) {
        sx = ((sx % sr.width) + sr.width) % sr.width;
        sy = ((sy % sr.height) + sr.height) % sr.height;
      } else if (sx < 0 || sy < 0 || sx >= sr.width || sy >= sr.height) {
        return;
      }
      const si = (sy * sr.width + sx) * 4;
      const c = buildUpS(cov, i >> 2, a, flow * w);
      d[i] = b[i];
      d[i + 1] = b[i + 1];
      d[i + 2] = b[i + 2];
      d[i + 3] = b[i + 3];
      blendPixel(d, i, sr.data[si], sr.data[si + 1], sr.data[si + 2], c, mode);
    });
  }
}

/** The Art History Brush's settings: the tip, the area the strokes start in, Opacity (a fraction) and the style's length and turn. */
export interface ArtOpts {
  readonly size: number;
  readonly area: number;
  readonly opacity: number;
  readonly length: number;
  readonly turn: number;
}

/** The window the Art History Brush's dabs can touch: the area its strokes start in, the strokes' length and the tip. */
function artPad(o: ArtOpts): number {
  return Math.max(0.5, o.size / 2) + o.area / 2 + 22;
}

/** The picture's luminance at (x, y), its edges clamped (gradientAt's lum). */
function lumAt(src: Raster, x: number, y: number): number {
  const cx = Math.min(src.width - 1, Math.max(0, x));
  const cy = Math.min(src.height - 1, Math.max(0, y));
  const i = (cy * src.width + cx) * 4;
  return 0.299 * src.data[i] + 0.587 * src.data[i + 1] + 0.114 * src.data[i + 2];
}

/** The brightness gradient of `src` at (x, y), as (gx, gy); the edges' direction is its turn. */
function gradientAt(src: Raster, x: number, y: number): [number, number] {
  return [lumAt(src, x + 1, y) - lumAt(src, x - 1, y), lumAt(src, x, y + 1) - lumAt(src, x, y - 1)];
}

/** The seeded random number in [0, 1) that the stroke keeps in its state (state.seed): s = (s × 1103515245 + 12345) & 0x7fffffff. */
function nextRandom(s: PaintStroke): number {
  let seed = (s.state.seed as number | undefined) ?? 7;
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  s.state.seed = seed;
  return seed / 0x80000000;
}

/** Art History dabs: the module's call for a batch of dabs, over the window they touch, with the source window as the tail. */
export function artHistoryDabs(s: PaintStroke, src: Raster, pts: ArrayLike<number>, o: ArtOpts): void {
  if (src.width === s.raster.width && src.height === s.raster.height && dabsFinite(pts)) {
    const P = dabsOf(pts);
    const win = windowOfDabs(s.raster, P, artPad(o));
    // no window means the dabs touch no pixel, but each still draws its random numbers: the TypeScript keeps the seed right
    if (win) {
      const seed = Float64Array.from([(s.state.seed as number | undefined) ?? 7]);
      const tail = cutOf(src.data, 4, src.width, win, (n) => new Uint8Array(n));
      const out = runBatch(4201, s, win, P, null, seed, [o.size, o.area, o.opacity, o.length, o.turn], tail);
      if (out) {
        putBatch(s, win, out, null);
        s.state.seed = out.state[0];
        return;
      }
    }
  }
  artHistoryDabsTs(s, src, pts, o);
}

/** artHistoryDabs's TypeScript body. */
export function artHistoryDabsTs(s: PaintStroke, src: Raster, pts: ArrayLike<number>, o: ArtOpts): void {
  for (let k = 0; k < pts.length; k += 2) artDabTs(s, src, pts[k], pts[k + 1], o);
}

/** One Art History dab: `count` short strokes from random points within the area, each coloured from the source there. */
function artDabTs(s: PaintStroke, src: Raster, x: number, y: number, o: ArtOpts): void {
  const count = Math.max(2, Math.min(16, Math.round(o.area / 4)));
  for (let k = 0; k < count; k++) {
    const ang = nextRandom(s) * Math.PI * 2;
    const rad = (o.area / 2) * Math.sqrt(nextRandom(s));
    const sx = Math.round(x + Math.cos(ang) * rad);
    const sy = Math.round(y + Math.sin(ang) * rad);
    const cx = Math.min(src.width - 1, Math.max(0, sx));
    const cy = Math.min(src.height - 1, Math.max(0, sy));
    const si = (cy * src.width + cx) * 4;
    const colour = [src.data[si], src.data[si + 1], src.data[si + 2]];
    // the stroke runs across the edge's gradient, so it follows the picture's outline
    const [gx, gy] = gradientAt(src, cx, cy);
    let heading = Math.hypot(gx, gy) > 0 ? Math.atan2(gx, -gy) : 0;
    let px = sx;
    let py = sy;
    const steps = o.length;
    for (let t = 0; t <= steps; t++) {
      heading += o.turn;
      forDabTs(s, px, py, o.size, 60, (i, w) => {
        // a light paint: the colour laid over what is there, weighted by the tip and Opacity
        if (o.opacity <= 0) return;
        blendPixel(s.raster.data, i, colour[0], colour[1], colour[2], Math.min(1, o.opacity * w * 0.6));
      });
      px += Math.cos(heading);
      py += Math.sin(heading);
      if (steps === 0) break;
    }
  }
}
