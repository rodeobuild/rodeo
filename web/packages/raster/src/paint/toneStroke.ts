// The tone and detail brushes' dab passes: Blur, Sharpen, Smudge, Dodge and Burn, and Sponge (the editor's paint/retouchTone.ts).
// A stroke's dabs go to the module in one call per move or path, over the window they touch (rust/src/paint_tone.rs, module 43,
// ops 4301 to 4305); the ...Ts bodies are the fallback and the check's reference and do the same dab by dab on whole pictures.
// Each keeps its numbers as the editor's settings give them (percentages stay percentages until the pass divides them).
// Blur's blend mode other than Normal, and Smudge's carried colour, go through the same calls. Pure: no DOM, no editor.

import { blendColor, BLEND_MODES, type BlendMode } from "../blend.ts";
import { blendIndexOf, dabsFinite, forDabTs, putBatch, runBatch, windowOfDabs, type PaintStroke } from "./paintBatch.ts";

/** The window a tone's dabs need: the tip's radius and a pixel for the 3 × 3 neighbourhood the blur and sharpen read. */
function padOf(size: number): number {
  return Math.max(0.5, size / 2) + 2;
}

/** The dabs as a Float64Array of x, y pairs (a copy unless they already are one). */
function dabsOf(pts: ArrayLike<number>): Float64Array {
  return pts instanceof Float64Array ? pts : Float64Array.from(pts);
}

/** averageAt (retouchTone.ts): the mean colour of the 3 × 3 square round (px, py) in the picture, clamped to it (0–255 per channel). */
function averageAt(b: Uint8ClampedArray, w: number, h: number, px: number, py: number): number[] {
  let r = 0;
  let g = 0;
  let bl = 0;
  for (let dy = -1; dy <= 1; dy++) {
    const y = Math.min(h - 1, Math.max(0, py + dy));
    for (let dx = -1; dx <= 1; dx++) {
      const x = Math.min(w - 1, Math.max(0, px + dx));
      const i = (y * w + x) * 4;
      r += b[i];
      g += b[i + 1];
      bl += b[i + 2];
    }
  }
  return [r / 9, g / 9, bl / 9];
}

/** mixInto (retouchTone.ts): moves the colour at byte i toward `top` by t (0–1), by the blend mode (Normal is a plain mix). */
function mixInto(d: Uint8ClampedArray, i: number, top: readonly number[], t: number, mode: BlendMode): void {
  if (mode === "normal") {
    for (let k = 0; k < 3; k++) d[i + k] = d[i + k] + (top[k] - d[i + k]) * t;
    return;
  }
  const base = [d[i] / 255, d[i + 1] / 255, d[i + 2] / 255];
  const out = blendColor(mode, base, [top[0] / 255, top[1] / 255, top[2] / 255]);
  for (let k = 0; k < 3; k++) d[i + k] = d[i + k] + (out[k] * 255 - d[i + k]) * t;
}

/** The blur's settings: the tip, Strength (a percentage) and the blend mode's name. */
export interface BlurOpts {
  readonly size: number;
  readonly hardness: number;
  readonly strength: number;
  readonly mode: string;
}

/** Blur: blends each pixel under the tip toward its neighbourhood's average, by Strength and the tip's weight. */
export function blurDabs(s: PaintStroke, pts: ArrayLike<number>, o: BlurOpts): void {
  const idx = blendIndexOf(BLEND_MODES, o.mode);
  if (idx >= 0 && o.mode !== "dissolve" && dabsFinite(pts)) {
    const P = dabsOf(pts);
    const win = windowOfDabs(s.raster, P, padOf(o.size));
    if (!win) return;
    const out = runBatch(4301, s, win, P, null, new Float64Array(0), [o.size, o.hardness, o.strength, idx]);
    if (out) {
      putBatch(s, win, out, null);
      return;
    }
  }
  blurDabsTs(s, pts, o);
}

/** blurDabs's TypeScript body. */
export function blurDabsTs(s: PaintStroke, pts: ArrayLike<number>, o: BlurOpts): void {
  const k = o.strength / 100;
  const mode = o.mode as BlendMode;
  const b = s.before;
  for (let n = 0; n < pts.length; n += 2) {
    forDabTs(s, pts[n], pts[n + 1], o.size, o.hardness, (i, wgt, px, py) => {
      mixInto(s.raster.data, i, averageAt(b.data, b.width, b.height, px, py), k * wgt, mode);
    });
  }
}

/** The sharpen's settings: the tip, Strength (a percentage) and whether Protect Detail is on. */
export interface SharpenOpts {
  readonly size: number;
  readonly hardness: number;
  readonly strength: number;
  readonly protect: boolean;
}

/** Sharpen: pushes each pixel under the tip away from its neighbourhood's average; Protect Detail eases off where it is already strong. */
export function sharpenDabs(s: PaintStroke, pts: ArrayLike<number>, o: SharpenOpts): void {
  if (dabsFinite(pts)) {
    const P = dabsOf(pts);
    const win = windowOfDabs(s.raster, P, padOf(o.size));
    if (!win) return;
    const out = runBatch(4302, s, win, P, null, new Float64Array(0), [o.size, o.hardness, o.strength, o.protect ? 1 : 0]);
    if (out) {
      putBatch(s, win, out, null);
      return;
    }
  }
  sharpenDabsTs(s, pts, o);
}

/** sharpenDabs's TypeScript body. */
export function sharpenDabsTs(s: PaintStroke, pts: ArrayLike<number>, o: SharpenOpts): void {
  const k = o.strength / 100;
  const b = s.before;
  const d = s.raster.data;
  for (let n = 0; n < pts.length; n += 2) {
    forDabTs(s, pts[n], pts[n + 1], o.size, o.hardness, (i, wgt, px, py) => {
      const avg = averageAt(b.data, b.width, b.height, px, py);
      for (let c = 0; c < 3; c++) {
        const diff = d[i + c] - avg[c];
        const gain = (k * wgt * 1.5) / (o.protect ? 1 + Math.abs(diff) / 24 : 1);
        d[i + c] = d[i + c] + diff * gain;
      }
    });
  }
}

/** The smudge's settings: the tip and Strength (a percentage). The carried colour (r, g, b) is passed in and changed in place. */
export interface SmudgeOpts {
  readonly size: number;
  readonly hardness: number;
  readonly strength: number;
}

/** Smudge: the colour under the tip is dragged along the stroke: the carried colour is laid under the tip, then carries on from the picture. */
export function smudgeDabs(s: PaintStroke, pts: ArrayLike<number>, o: SmudgeOpts, carry: number[]): void {
  if (dabsFinite(pts) && carry.length === 3) {
    const P = dabsOf(pts);
    const win = windowOfDabs(s.raster, P, padOf(o.size));
    if (!win) return;
    const out = runBatch(4303, s, win, P, null, Float64Array.from(carry), [o.size, o.hardness, o.strength], undefined, false);
    if (out) {
      putBatch(s, win, out, null);
      carry[0] = out.state[0];
      carry[1] = out.state[1];
      carry[2] = out.state[2];
      return;
    }
  }
  smudgeDabsTs(s, pts, o, carry);
}

/** smudgeDabs's TypeScript body. */
export function smudgeDabsTs(s: PaintStroke, pts: ArrayLike<number>, o: SmudgeOpts, carry: number[]): void {
  const k = o.strength / 100;
  const d = s.raster.data;
  for (let n = 0; n < pts.length; n += 2) {
    let sum0 = 0;
    let sum1 = 0;
    let sum2 = 0;
    let wsum = 0;
    forDabTs(s, pts[n], pts[n + 1], o.size, o.hardness, (i, wgt) => {
      // the picture under the tip is carried on, and the carried colour laid where the tip is
      sum0 += d[i] * wgt;
      sum1 += d[i + 1] * wgt;
      sum2 += d[i + 2] * wgt;
      wsum += wgt;
      const a = k * wgt;
      for (let c = 0; c < 3; c++) d[i + c] = d[i + c] + (carry[c] - d[i + c]) * a;
    });
    if (wsum > 0) {
      const pick = [sum0 / wsum, sum1 / wsum, sum2 / wsum];
      for (let c = 0; c < 3; c++) carry[c] += (pick[c] - carry[c]) * k * 0.5;
    }
  }
}

/** The tonal weight of a Range at luminance `l` (0–1): 1 at the range's middle, 0 far from it. */
function rangeWeight(range: string, l: number): number {
  const unit = (v: number): number => Math.min(1, Math.max(0, v));
  if (range === "shadows") return unit(1 - l / 0.5);
  if (range === "highlights") return unit((l - 0.5) / 0.5);
  return 1 - Math.abs(2 * l - 1);
}

/** Dodge and Burn's settings: the tip, the Range's name, Exposure (a percentage), Protect Tones, and Burn (false: Dodge). */
export interface ToneOpts {
  readonly size: number;
  readonly hardness: number;
  readonly range: string;
  readonly exposure: number;
  readonly protect: boolean;
  readonly burn: boolean;
}

/** The module's number for a Range: 0 Shadows, 2 Highlights, 1 Midtones (and any other name). */
function rangeIndex(range: string): number {
  return range === "shadows" ? 0 : range === "highlights" ? 2 : 1;
}

/** Dodge (lightens) and Burn (darkens) over the Range chosen; Protect Tones keeps each colour's hue while its brightness changes. */
export function toneDabs(s: PaintStroke, pts: ArrayLike<number>, o: ToneOpts): void {
  if (dabsFinite(pts)) {
    const P = dabsOf(pts);
    const win = windowOfDabs(s.raster, P, padOf(o.size));
    if (!win) return;
    const out = runBatch(4304, s, win, P, null, new Float64Array(0), [o.size, o.hardness, rangeIndex(o.range), o.exposure, o.protect ? 1 : 0, o.burn ? 1 : 0], undefined, false);
    if (out) {
      putBatch(s, win, out, null);
      return;
    }
  }
  toneDabsTs(s, pts, o);
}

/** toneDabs's TypeScript body. */
export function toneDabsTs(s: PaintStroke, pts: ArrayLike<number>, o: ToneOpts): void {
  const exposure = o.exposure / 100;
  const d = s.raster.data;
  for (let n = 0; n < pts.length; n += 2) {
    forDabTs(s, pts[n], pts[n + 1], o.size, o.hardness, (i, wgt) => {
      const r = d[i] / 255;
      const g = d[i + 1] / 255;
      const bl = d[i + 2] / 255;
      const l = 0.299 * r + 0.587 * g + 0.114 * bl;
      const step = exposure * wgt * rangeWeight(o.range, l) * 0.5;
      if (o.protect && l > 0.001) {
        const nl = o.burn ? l * (1 - step) : l + (1 - l) * step;
        const ratio = nl / l;
        d[i] = (r * ratio) * 255;
        d[i + 1] = (g * ratio) * 255;
        d[i + 2] = (bl * ratio) * 255;
        return;
      }
      for (const [k, c] of [[0, r], [1, g], [2, bl]] as const) {
        d[i + k] = (o.burn ? c - c * step : c + (1 - c) * step) * 255;
      }
    });
  }
}

/** Sponge's settings: the tip, whether it saturates (false: desaturates), Flow (a percentage) and Vibrance. */
export interface SpongeOpts {
  readonly size: number;
  readonly hardness: number;
  readonly saturate: boolean;
  readonly flow: number;
  readonly vibrance: boolean;
}

/** Sponge: makes the colour under the tip more or less saturated; Vibrance spares the colours already saturated. */
export function spongeDabs(s: PaintStroke, pts: ArrayLike<number>, o: SpongeOpts): void {
  if (dabsFinite(pts)) {
    const P = dabsOf(pts);
    const win = windowOfDabs(s.raster, P, padOf(o.size));
    if (!win) return;
    const out = runBatch(4305, s, win, P, null, new Float64Array(0), [o.size, o.hardness, o.saturate ? 1 : 0, o.flow, o.vibrance ? 1 : 0], undefined, false);
    if (out) {
      putBatch(s, win, out, null);
      return;
    }
  }
  spongeDabsTs(s, pts, o);
}

/** spongeDabs's TypeScript body. */
export function spongeDabsTs(s: PaintStroke, pts: ArrayLike<number>, o: SpongeOpts): void {
  const flow = o.flow / 100;
  const d = s.raster.data;
  for (let n = 0; n < pts.length; n += 2) {
    forDabTs(s, pts[n], pts[n + 1], o.size, o.hardness, (i, wgt) => {
      const r = d[i];
      const g = d[i + 1];
      const bl = d[i + 2];
      const mx = Math.max(r, g, bl);
      const mn = Math.min(r, g, bl);
      const sat = mx > 0 ? (mx - mn) / mx : 0;
      let amt = flow * wgt * 0.5;
      if (o.vibrance && o.saturate) amt *= 1 - sat;
      const factor = o.saturate ? 1 + amt : 1 - amt;
      const l = 0.299 * r + 0.587 * g + 0.114 * bl;
      d[i] = l + (r - l) * factor;
      d[i + 1] = l + (g - l) * factor;
      d[i + 2] = l + (bl - l) * factor;
    });
  }
}
