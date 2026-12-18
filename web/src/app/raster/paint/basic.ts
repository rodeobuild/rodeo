// The painting modes: Brush, Pencil, Color Replacement and Mixer Brush. The erasers are in
// basicErase.ts, the Paint Bucket and Gradient in basicFill.ts; BASIC_MODES lists all of them in
// Photoshop's order. Pure: see mode.ts for what a mode is.

import { blendColor, blendPixel, type BlendMode } from "@rodeo.build/raster/blend";
import { near } from "@rodeo.build/raster/flood";
import { forDab } from "./dab.ts";
import { ERASE_MODES } from "./basicErase.ts";
import { FILL_MODES } from "./basicFill.ts";
import { blendOf, blendSetting, buildUp, byte, coverOf, eachTip, flagOpt, laySet, numOpt, percent, pickOpt, pickSetting, pixelIn, sizeSetting, toggle, type Rgba } from "./basicCommon.ts";
import type { PaintMode } from "./mode.ts";
import type { Rgb } from "@rodeo.build/raster/types";

/** Photoshop's Brush Tool: soft or hard round dabs; Opacity caps what a stroke builds up, Flow sets how fast. */
const BRUSH: PaintMode = {
  id: "brush",
  label: "Brush Tool",
  key: "B",
  kind: "stroke",
  settings: [sizeSetting(30), percent("hardness", "Hardness", 0), percent("opacity", "Opacity", 100), percent("flow", "Flow", 100), blendSetting(), percent("spacing", "Spacing", 25, 1, 1000)],
  dab(ctx, x, y) {
    const o = ctx.opts;
    const a = numOpt(o, "opacity", 100) / 100;
    const flow = numOpt(o, "flow", 100) / 100;
    const mode = blendOf(o);
    const cov = coverOf(ctx);
    forDab(ctx, x, y, numOpt(o, "size", 30), numOpt(o, "hardness", 0), (i, w) => {
      laySet(ctx, i, ctx.fg, buildUp(cov, i >> 2, a, flow * w), mode);
    });
  },
};

/** Photoshop's Pencil Tool: hard-edged, no anti-aliasing; Auto Erase paints the background over the foreground. */
const PENCIL: PaintMode = {
  id: "pencil",
  label: "Pencil Tool",
  key: "B",
  kind: "stroke",
  settings: [sizeSetting(1), percent("opacity", "Opacity", 100), blendSetting(), toggle("autoErase", "Auto Erase", false)],
  begin(ctx, x, y) {
    let colour: Rgb = ctx.fg;
    const at = pixelIn(ctx.before, x, y);
    if (flagOpt(ctx.opts, "autoErase", false) && at && at[0] === ctx.fg.r && at[1] === ctx.fg.g && at[2] === ctx.fg.b) colour = ctx.bg;
    ctx.state.colour = colour;
  },
  dab(ctx, x, y) {
    const colour = (ctx.state.colour as Rgb | undefined) ?? ctx.fg;
    const a = numOpt(ctx.opts, "opacity", 100) / 100;
    const mode = blendOf(ctx.opts);
    const cov = coverOf(ctx);
    eachTip(ctx, x, y, numOpt(ctx.opts, "size", 1), 100, "hard", (i, w, p) => {
      laySet(ctx, i, colour, buildUp(cov, p, a, w), mode);
    });
  },
};

const HUE_MODES: readonly BlendMode[] = ["hue", "saturation", "color", "luminosity"];

/** Photoshop's Color Replacement Tool: recolours what is like the colour under the tip's centre at the stroke's start. */
const COLOR_REPLACE: PaintMode = {
  id: "colorreplace",
  label: "Color Replacement Tool",
  key: "B",
  kind: "stroke",
  settings: [
    sizeSetting(30),
    percent("hardness", "Hardness", 100),
    pickSetting("mode", "Mode", "color", [
      { id: "hue", label: "Hue" },
      { id: "saturation", label: "Saturation" },
      { id: "color", label: "Color" },
      { id: "luminosity", label: "Luminosity" },
    ]),
    percent("tolerance", "Tolerance", 30),
  ],
  begin(ctx, x, y) {
    ctx.state.sample = pixelIn(ctx.before, x, y);
  },
  dab(ctx, x, y) {
    const sample = ctx.state.sample as Rgba | null | undefined;
    if (!sample) return;
    const o = ctx.opts;
    const pick = pickOpt(o, "mode", "color");
    const mode = HUE_MODES.find((m) => m === pick) ?? "color";
    const tol = numOpt(o, "tolerance", 30) * 2.55;
    const src = [ctx.fg.r / 255, ctx.fg.g / 255, ctx.fg.b / 255];
    const b = ctx.before.data;
    const d = ctx.raster.data;
    eachTip(ctx, x, y, numOpt(o, "size", 30), numOpt(o, "hardness", 100), "round", (i, w) => {
      if (!near(ctx.before, i, sample, tol)) return;
      const out = blendColor(mode, [b[i] / 255, b[i + 1] / 255, b[i + 2] / 255], src);
      for (let k = 0; k < 3; k++) d[i + k] = byte(b[i + k] + (out[k] * 255 - b[i + k]) * w);
      d[i + 3] = b[i + 3];
    });
  },
};

/** Paint the brush takes off the canvas for each dab's mix; the load runs out by this much a dab. */
const LOAD_USE = 0.02;

/** Photoshop's Mixer Brush: the brush carries a colour that picks up the canvas and paints it on, until its load runs out. */
const MIXER: PaintMode = {
  id: "mixer",
  label: "Mixer Brush Tool",
  key: "B",
  kind: "stroke",
  settings: [sizeSetting(30), percent("hardness", "Hardness", 0), percent("wet", "Wet", 50), percent("load", "Load", 50), percent("mix", "Mix", 50)],
  begin(ctx) {
    ctx.state.carry = [ctx.fg.r, ctx.fg.g, ctx.fg.b];
    ctx.state.paint = numOpt(ctx.opts, "load", 50) / 100;
  },
  dab(ctx, x, y) {
    const carry = (ctx.state.carry as number[] | undefined) ?? [ctx.fg.r, ctx.fg.g, ctx.fg.b];
    const paint = (ctx.state.paint as number | undefined) ?? 1;
    const o = ctx.opts;
    const d = ctx.raster.data;
    // the carried colour takes on the canvas under the tip's centre
    const under = pixelIn(ctx.raster, x, y);
    if (under) {
      const mix = numOpt(o, "mix", 50) / 100;
      for (let k = 0; k < 3; k++) carry[k] += (under[k] - carry[k]) * mix;
    }
    const wet = numOpt(o, "wet", 50) / 100;
    forDab(ctx, x, y, numOpt(o, "size", 30), numOpt(o, "hardness", 0), (i, w) => {
      const a = wet * paint * w;
      if (a > 0) blendPixel(d, i, carry[0], carry[1], carry[2], a);
    });
    ctx.state.paint = Math.max(0, paint - LOAD_USE);
  },
};

/** The painting modes in Photoshop's order (the Mode bar lists them as they come). */
export const BASIC_MODES: readonly PaintMode[] = [BRUSH, PENCIL, COLOR_REPLACE, MIXER, ...ERASE_MODES, ...FILL_MODES];
