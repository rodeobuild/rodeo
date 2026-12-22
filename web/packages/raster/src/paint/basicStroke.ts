// The painting modes' dab passes: Brush, Pencil, Color Replacement and Mixer Brush (the editor's paint/basic.ts). A stroke's
// dabs go to the module in one call per move or path (rust/src/paint_basic.rs, module 39, ops 3901 to 3904), over the window
// they touch; the ...Ts bodies are the fallback (and the check's reference) and do the same dab by dab on whole pictures.
// Dissolve keeps or drops colour at random, so it always runs in TypeScript.

import { blendColor, blendPixel, BLEND_MODES, type BlendMode } from "../blend.ts";
import { near } from "../flood.ts";
import type { Rgb } from "../types.ts";
import { blendIndexOf, buildUpS, coverOfS, dabsFinite, forDabTs, putBatch, runBatch, windowOfDabs, type PaintStroke } from "./paintBatch.ts";
import { BRUSH_OP, closeHeldStroke, heldStrokeDabs, PENCIL_OP } from "./heldStroke.ts";

/** Photoshop's Mixer Brush's load used up by each dab. */
const LOAD_USE = 0.02;

/** byte (basicCommon.ts): clamp to 0–255 and round, as a store keeps it. */
function byteOf(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/** The window a batch of tips of `size` needs around its dabs: the tip's radius and a pixel for the edge. */
function padOf(size: number): number {
  return Math.max(0.5, size / 2) + 2;
}

/** The dabs as a Float64Array of x, y pairs (a copy unless they already are one). */
function dabsOf(pts: ArrayLike<number>): Float64Array {
  return pts instanceof Float64Array ? pts : Float64Array.from(pts);
}

/** The Brush's settings, as the Mode bar gives them (the number settings as they are, before the division by 100). */
export interface BrushOpts {
  readonly size: number;
  readonly hardness: number;
  readonly opacity: number;
  readonly flow: number;
  readonly mode: string;
  readonly fg: Rgb;
}

/** Brush: dabs of the foreground colour, Opacity capping what a stroke builds up and Flow setting how fast. */
export function brushDabs(s: PaintStroke, pts: ArrayLike<number>, o: BrushOpts): void {
  if (o.mode !== "dissolve" && dabsFinite(pts)) {
    const P = dabsOf(pts);
    if (heldStrokeDabs(BRUSH_OP, s, P, [o.size, o.hardness, o.opacity, o.flow, blendIndexOf(BLEND_MODES, o.mode), o.fg.r, o.fg.g, o.fg.b])) return;
    const win = windowOfDabs(s.raster, P, padOf(o.size));
    if (!win) return;
    const cover = coverOfS(s);
    const out = runBatch(3901, s, win, P, cover, new Float64Array(0), [o.size, o.hardness, o.opacity, o.flow, blendIndexOf(BLEND_MODES, o.mode), o.fg.r, o.fg.g, o.fg.b]);
    if (out) {
      putBatch(s, win, out, cover);
      return;
    }
  }
  closeHeldStroke(s);
  brushDabsTs(s, pts, o);
}

/** brushDabs's TypeScript body. */
export function brushDabsTs(s: PaintStroke, pts: ArrayLike<number>, o: BrushOpts): void {
  const a = o.opacity / 100;
  const flow = o.flow / 100;
  const cov = coverOfS(s);
  const d = s.raster.data;
  const b = s.before.data;
  for (let k = 0; k < pts.length; k += 2) {
    forDabTs(s, pts[k], pts[k + 1], o.size, o.hardness, (i, w) => {
      const c = buildUpS(cov, i >> 2, a, flow * w);
      d[i] = b[i];
      d[i + 1] = b[i + 1];
      d[i + 2] = b[i + 2];
      d[i + 3] = b[i + 3];
      blendPixel(d, i, o.fg.r, o.fg.g, o.fg.b, c, o.mode as BlendMode);
    });
  }
}

/** The Pencil's settings: a hard tip of `size` pixels in `colour` (Auto Erase's choice made by the caller) at Opacity. */
export interface PencilOpts {
  readonly size: number;
  readonly opacity: number;
  readonly mode: string;
  readonly colour: Rgb;
}

/** Pencil: whole pixels, no edge, in one colour; Opacity caps the build-up as for the brush. */
export function pencilDabs(s: PaintStroke, pts: ArrayLike<number>, o: PencilOpts): void {
  if (o.mode !== "dissolve" && dabsFinite(pts)) {
    const P = dabsOf(pts);
    if (heldStrokeDabs(PENCIL_OP, s, P, [o.size, o.opacity, blendIndexOf(BLEND_MODES, o.mode), o.colour.r, o.colour.g, o.colour.b])) return;
    const win = windowOfDabs(s.raster, P, padOf(o.size));
    if (!win) return;
    const cover = coverOfS(s);
    const out = runBatch(3902, s, win, P, cover, new Float64Array(0), [o.size, o.opacity, blendIndexOf(BLEND_MODES, o.mode), o.colour.r, o.colour.g, o.colour.b]);
    if (out) {
      putBatch(s, win, out, cover);
      return;
    }
  }
  closeHeldStroke(s);
  pencilDabsTs(s, pts, o);
}

/** pencilDabs's TypeScript body. */
export function pencilDabsTs(s: PaintStroke, pts: ArrayLike<number>, o: PencilOpts): void {
  const a = o.opacity / 100;
  const cov = coverOfS(s);
  const d = s.raster.data;
  const b = s.before.data;
  for (let k = 0; k < pts.length; k += 2) {
    forDabTs(s, Math.floor(pts[k]) + 0.5, Math.floor(pts[k + 1]) + 0.5, o.size, 100, (i, w) => {
      const c = buildUpS(cov, i >> 2, a, w);
      d[i] = b[i];
      d[i + 1] = b[i + 1];
      d[i + 2] = b[i + 2];
      d[i + 3] = b[i + 3];
      blendPixel(d, i, o.colour.r, o.colour.g, o.colour.b, c, o.mode as BlendMode);
    });
  }
}

/** Color Replacement's settings; `sample` is the pixel the stroke began on (r, g, b, a), and `mode` a hue mode. */
export interface ColourReplaceOpts {
  readonly size: number;
  readonly hardness: number;
  readonly tolerance: number;
  readonly mode: BlendMode;
  readonly fg: Rgb;
  readonly sample: readonly [number, number, number, number];
}

/** Color Replacement: recolours the pixels like the sample under each dab's tip, in the chosen blend's hue, saturation, colour or luminosity. */
export function colourReplaceDabs(s: PaintStroke, pts: ArrayLike<number>, o: ColourReplaceOpts): void {
  if (dabsFinite(pts)) {
    const P = dabsOf(pts);
    const win = windowOfDabs(s.raster, P, padOf(o.size));
    if (!win) return;
    const out = runBatch(3903, s, win, P, null, new Float64Array(0), [
      o.size,
      o.hardness,
      o.tolerance,
      blendIndexOf(BLEND_MODES, o.mode),
      o.fg.r,
      o.fg.g,
      o.fg.b,
      o.sample[0],
      o.sample[1],
      o.sample[2],
      o.sample[3],
    ]);
    if (out) {
      putBatch(s, win, out, null);
      return;
    }
  }
  colourReplaceDabsTs(s, pts, o);
}

/** colourReplaceDabs's TypeScript body. */
export function colourReplaceDabsTs(s: PaintStroke, pts: ArrayLike<number>, o: ColourReplaceOpts): void {
  const tol = o.tolerance * 2.55;
  const src = [o.fg.r / 255, o.fg.g / 255, o.fg.b / 255];
  const b = s.before.data;
  const d = s.raster.data;
  for (let k = 0; k < pts.length; k += 2) {
    forDabTs(s, pts[k], pts[k + 1], o.size, o.hardness, (i, w) => {
      if (!near(s.before, i, o.sample, tol)) return;
      const out = blendColor(o.mode, [b[i] / 255, b[i + 1] / 255, b[i + 2] / 255], src);
      for (let c = 0; c < 3; c++) d[i + c] = byteOf(b[i + c] + (out[c] * 255 - b[i + c]) * w);
      d[i + 3] = b[i + 3];
    });
  }
}

/** Mixer Brush's settings (the percentages as the Mode bar gives them). */
export interface MixerOpts {
  readonly size: number;
  readonly hardness: number;
  readonly wet: number;
  readonly mix: number;
}

/** The mixer's state across a stroke: the colour it carries and the paint it has left. */
export interface MixerState {
  carry: number[];
  paint: number;
}

/** Mixer Brush: the carried colour picks up the canvas under the tip's centre and paints it on, until its load runs out. */
export function mixerDabs(s: PaintStroke, pts: ArrayLike<number>, o: MixerOpts, m: MixerState): void {
  if (dabsFinite(pts)) {
    const P = dabsOf(pts);
    const win = windowOfDabs(s.raster, P, padOf(o.size));
    if (!win) return;
    const out = runBatch(3904, s, win, P, null, Float64Array.from([m.carry[0], m.carry[1], m.carry[2], m.paint]), [o.size, o.hardness, o.wet, o.mix], undefined, false);
    if (out) {
      putBatch(s, win, out, null);
      m.carry = [out.state[0], out.state[1], out.state[2]];
      m.paint = out.state[3];
      return;
    }
  }
  mixerDabsTs(s, pts, o, m);
}

/** mixerDabs's TypeScript body. */
export function mixerDabsTs(s: PaintStroke, pts: ArrayLike<number>, o: MixerOpts, m: MixerState): void {
  const d = s.raster.data;
  const wet = o.wet / 100;
  const mix = o.mix / 100;
  for (let k = 0; k < pts.length; k += 2) {
    const x = pts[k];
    const y = pts[k + 1];
    const px = Math.floor(x);
    const py = Math.floor(y);
    if (px >= 0 && py >= 0 && px < s.raster.width && py < s.raster.height) {
      const u = (py * s.raster.width + px) * 4;
      for (let c = 0; c < 3; c++) m.carry[c] += (d[u + c] - m.carry[c]) * mix;
    }
    const paint = m.paint;
    forDabTs(s, x, y, o.size, o.hardness, (i, w) => {
      const a = wet * paint * w;
      if (a > 0) blendPixel(d, i, m.carry[0], m.carry[1], m.carry[2], a);
    });
    m.paint = Math.max(0, paint - LOAD_USE);
  }
}
