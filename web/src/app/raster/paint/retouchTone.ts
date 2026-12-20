// The tone and detail brushes: Blur, Sharpen, Smudge, Dodge, Burn and Sponge. Each changes the
// colour under the tip a little per dab, so a stroke builds up its effect. Pure: see mode.ts.

import { blendColor, type BlendMode } from "@rodeo.build/raster/blend";
import { flagOpt, numOpt, percent, pickOpt, pickSetting, pixelIn, sizeSetting, toggle } from "./basicCommon.ts";
import { forDab } from "./dab.ts";
import type { PaintMode, StrokeCtx } from "./mode.ts";

/** The average colour of the 3 × 3 square round (px, py) in the picture `b` (0–255 per channel). */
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

/** Moves the colour at byte `i` toward `top` by `t` (0–1), by the blend mode (Normal is a plain mix). */
function mixInto(d: Uint8ClampedArray, i: number, top: readonly number[], t: number, mode: BlendMode): void {
  if (mode === "normal") {
    for (let k = 0; k < 3; k++) d[i + k] = d[i + k] + (top[k] - d[i + k]) * t;
    return;
  }
  const base = [d[i] / 255, d[i + 1] / 255, d[i + 2] / 255];
  const out = blendColor(mode, base, [top[0] / 255, top[1] / 255, top[2] / 255]);
  for (let k = 0; k < 3; k++) d[i + k] = d[i + k] + (out[k] * 255 - d[i + k]) * t;
}

/** A value clamped to 0–255. */
function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

const BLUR_MODES = [
  { id: "normal", label: "Normal" },
  { id: "darken", label: "Darken" },
  { id: "lighten", label: "Lighten" },
  { id: "hue", label: "Hue" },
  { id: "saturation", label: "Saturation" },
  { id: "color", label: "Color" },
  { id: "luminosity", label: "Luminosity" },
];

/** Photoshop's Blur Tool: softens the edges under the tip by blending each pixel toward its neighbourhood's average. */
const BLUR: PaintMode = {
  id: "blur",
  label: "Blur Tool",
  kind: "stroke",
  settings: [sizeSetting(30), percent("hardness", "Hardness", 0), percent("strength", "Strength", 50), pickSetting("mode", "Mode", "normal", BLUR_MODES)],
  dab(ctx, x, y) {
    const k = numOpt(ctx.opts, "strength", 50) / 100;
    const mode = pickOpt(ctx.opts, "mode", "normal") as BlendMode;
    const b = ctx.before;
    forDab(ctx, x, y, numOpt(ctx.opts, "size", 30), numOpt(ctx.opts, "hardness", 0), (i, wgt, px, py) => {
      mixInto(ctx.raster.data, i, averageAt(b.data, b.width, b.height, px, py), k * wgt, mode);
    });
  },
};

/** Photoshop's Sharpen Tool: raises the contrast of each pixel against its neighbourhood; Protect Detail eases off where the edge is already strong. */
const SHARPEN: PaintMode = {
  id: "sharpen",
  label: "Sharpen Tool",
  kind: "stroke",
  settings: [sizeSetting(30), percent("hardness", "Hardness", 0), percent("strength", "Strength", 50), toggle("protect", "Protect Detail", true)],
  dab(ctx, x, y) {
    const k = numOpt(ctx.opts, "strength", 50) / 100;
    const protect = flagOpt(ctx.opts, "protect", true);
    const b = ctx.before;
    const d = ctx.raster.data;
    forDab(ctx, x, y, numOpt(ctx.opts, "size", 30), numOpt(ctx.opts, "hardness", 0), (i, wgt, px, py) => {
      const avg = averageAt(b.data, b.width, b.height, px, py);
      for (let c = 0; c < 3; c++) {
        const diff = d[i + c] - avg[c];
        const gain = k * wgt * 1.5 / (protect ? 1 + Math.abs(diff) / 24 : 1);
        d[i + c] = clampByte(d[i + c] + diff * gain);
      }
    });
  },
};

/** Photoshop's Smudge Tool: drags the colour under the tip along the stroke, from the colour under the first dab (or the foreground with Finger Painting). */
const SMUDGE: PaintMode = {
  id: "smudge",
  label: "Smudge Tool",
  kind: "stroke",
  settings: [sizeSetting(30), percent("hardness", "Hardness", 0), percent("strength", "Strength", 50), toggle("finger", "Finger Painting", false)],
  begin(ctx: StrokeCtx, x, y) {
    const at = flagOpt(ctx.opts, "finger", false) ? null : pixelIn(ctx.before, x, y);
    const c = at ?? [ctx.fg.r, ctx.fg.g, ctx.fg.b, 255];
    ctx.state.carry = [c[0], c[1], c[2]];
  },
  dab(ctx, x, y) {
    const carry = (ctx.state.carry as number[] | undefined) ?? [ctx.fg.r, ctx.fg.g, ctx.fg.b];
    const k = numOpt(ctx.opts, "strength", 50) / 100;
    const d = ctx.raster.data;
    let sum0 = 0;
    let sum1 = 0;
    let sum2 = 0;
    let wsum = 0;
    forDab(ctx, x, y, numOpt(ctx.opts, "size", 30), numOpt(ctx.opts, "hardness", 0), (i, wgt) => {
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
    ctx.state.carry = carry;
  },
};

/** The tonal weight of a Range at luminance `l` (0–1): 1 at the range's middle, 0 far from it. */
function rangeWeight(range: string, l: number): number {
  const unit = (v: number): number => Math.min(1, Math.max(0, v));
  if (range === "shadows") return unit(1 - l / 0.5);
  if (range === "highlights") return unit((l - 0.5) / 0.5);
  return 1 - Math.abs(2 * l - 1);
}

/** Photoshop's Dodge Tool (lightens) and Burn Tool (darkens) over the Range chosen. Protect Tones keeps each colour's hue while its brightness changes. */
function toneOf(id: string, label: string, burn: boolean): PaintMode {
  return {
    id,
    label,
    key: "O",
    kind: "stroke",
    settings: [
      sizeSetting(30),
      percent("hardness", "Hardness", 0),
      pickSetting("range", "Range", "midtones", [
        { id: "shadows", label: "Shadows" },
        { id: "midtones", label: "Midtones" },
        { id: "highlights", label: "Highlights" },
      ]),
      percent("exposure", "Exposure", 50),
      toggle("protect", "Protect Tones", true),
    ],
    dab(ctx, x, y) {
      const range = pickOpt(ctx.opts, "range", "midtones");
      const exposure = numOpt(ctx.opts, "exposure", 50) / 100;
      const protect = flagOpt(ctx.opts, "protect", true);
      const d = ctx.raster.data;
      forDab(ctx, x, y, numOpt(ctx.opts, "size", 30), numOpt(ctx.opts, "hardness", 0), (i, wgt) => {
        const r = d[i] / 255;
        const g = d[i + 1] / 255;
        const bl = d[i + 2] / 255;
        const l = 0.299 * r + 0.587 * g + 0.114 * bl;
        const step = exposure * wgt * rangeWeight(range, l) * 0.5;
        if (protect && l > 0.001) {
          const nl = burn ? l * (1 - step) : l + (1 - l) * step;
          const ratio = nl / l;
          d[i] = clampByte(r * ratio * 255);
          d[i + 1] = clampByte(g * ratio * 255);
          d[i + 2] = clampByte(bl * ratio * 255);
          return;
        }
        for (const [k, c] of [[0, r], [1, g], [2, bl]] as const) {
          d[i + k] = clampByte((burn ? c - c * step : c + (1 - c) * step) * 255);
        }
      });
    },
  };
}

/** Photoshop's Sponge Tool: makes the colour under the tip more or less saturated; Vibrance spares the colours already saturated. */
const SPONGE: PaintMode = {
  id: "sponge",
  label: "Sponge Tool",
  key: "O",
  kind: "stroke",
  settings: [
    sizeSetting(30),
    percent("hardness", "Hardness", 0),
    pickSetting("spongeMode", "Mode", "desaturate", [
      { id: "desaturate", label: "Desaturate" },
      { id: "saturate", label: "Saturate" },
    ]),
    percent("flow", "Flow", 50),
    toggle("vibrance", "Vibrance", true),
  ],
  dab(ctx, x, y) {
    const saturate = pickOpt(ctx.opts, "spongeMode", "desaturate") === "saturate";
    const flow = numOpt(ctx.opts, "flow", 50) / 100;
    const vibrance = flagOpt(ctx.opts, "vibrance", true);
    const d = ctx.raster.data;
    forDab(ctx, x, y, numOpt(ctx.opts, "size", 30), numOpt(ctx.opts, "hardness", 0), (i, wgt) => {
      const r = d[i];
      const g = d[i + 1];
      const bl = d[i + 2];
      const mx = Math.max(r, g, bl);
      const mn = Math.min(r, g, bl);
      const sat = mx > 0 ? (mx - mn) / mx : 0;
      let amt = flow * wgt * 0.5;
      if (vibrance && saturate) amt *= 1 - sat;
      const factor = saturate ? 1 + amt : 1 - amt;
      const l = 0.299 * r + 0.587 * g + 0.114 * bl;
      d[i] = clampByte(l + (r - l) * factor);
      d[i + 1] = clampByte(l + (g - l) * factor);
      d[i + 2] = clampByte(l + (bl - l) * factor);
    });
  },
};

/** The tone and detail modes, in Photoshop's order. */
export const TONE_MODES: readonly PaintMode[] = [BLUR, SHARPEN, SMUDGE, toneOf("dodge", "Dodge Tool", false), toneOf("burn", "Burn Tool", true), SPONGE];
