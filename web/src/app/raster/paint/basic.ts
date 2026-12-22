// The painting modes: Brush, Pencil, Color Replacement and Mixer Brush. The erasers are in
// basicErase.ts, the Paint Bucket and Gradient in basicFill.ts; BASIC_MODES lists all of them in
// Photoshop's order. Pure: see mode.ts for what a mode is.

import type { BlendMode } from "@rodeo.build/raster/blend";
import { brushDabs, colourReplaceDabs, mixerDabs, pencilDabs, type BrushOpts, type MixerState } from "@rodeo.build/raster/paint/basicStroke";
import { heldStrokeEnd } from "@rodeo.build/raster/paint/heldStroke";
import { ERASE_MODES } from "./basicErase.ts";
import { FILL_MODES } from "./basicFill.ts";
import { blendOf, blendSetting, flagOpt, numOpt, percent, pickOpt, pickSetting, pixelIn, sizeSetting, toggle, type Rgba } from "./basicCommon.ts";
import type { PaintMode, StrokeCtx } from "./mode.ts";
import type { Rgb } from "@rodeo.build/raster/types";

/** The Brush's settings as its stroke reads them (the package's dab pass takes them as numbers). */
function brushOpts(ctx: StrokeCtx): BrushOpts {
  const o = ctx.opts;
  return { size: numOpt(o, "size", 30), hardness: numOpt(o, "hardness", 0), opacity: numOpt(o, "opacity", 100), flow: numOpt(o, "flow", 100), mode: blendOf(o), fg: ctx.fg };
}

/** The Mixer's carried colour and paint, kept across a stroke's moves, go through the package's dab pass and are kept again. */
function mixerDabsOf(ctx: StrokeCtx, pts: number[]): void {
  const o = ctx.opts;
  const m: MixerState = { carry: (ctx.state.carry as number[] | undefined) ?? [ctx.fg.r, ctx.fg.g, ctx.fg.b], paint: (ctx.state.paint as number | undefined) ?? 1 };
  mixerDabs(ctx, pts, { size: numOpt(o, "size", 30), hardness: numOpt(o, "hardness", 0), wet: numOpt(o, "wet", 50), mix: numOpt(o, "mix", 50) }, m);
  ctx.state.carry = m.carry;
  ctx.state.paint = m.paint;
}

/** The colours Color Replacement lays, from the sample its press took (none when the press took none: nothing is painted). */
function colourReplaceDabsOf(ctx: StrokeCtx, pts: number[]): void {
  const sample = ctx.state.sample as Rgba | null | undefined;
  if (!sample) return;
  const o = ctx.opts;
  const pick = pickOpt(o, "mode", "color");
  const mode: BlendMode = HUE_MODES.find((m) => m === pick) ?? "color";
  colourReplaceDabs(ctx, pts, { size: numOpt(o, "size", 30), hardness: numOpt(o, "hardness", 100), tolerance: numOpt(o, "tolerance", 30), mode, fg: ctx.fg, sample });
}

/** Photoshop's Brush Tool: soft or hard round dabs; Opacity caps what a stroke builds up, Flow sets how fast. */
const BRUSH: PaintMode = {
  id: "brush",
  label: "Brush Tool",
  end(ctx) {
    heldStrokeEnd(ctx);
  },
  key: "B",
  kind: "stroke",
  settings: [sizeSetting(30), percent("hardness", "Hardness", 0), percent("opacity", "Opacity", 100), percent("flow", "Flow", 100), blendSetting(), percent("spacing", "Spacing", 25, 1, 1000)],
  dabs(ctx, pts) {
    brushDabs(ctx, pts, brushOpts(ctx));
  },
  dab(ctx, x, y) {
    brushDabs(ctx, [x, y], brushOpts(ctx));
  },
};

/** Photoshop's Pencil Tool: hard-edged, no anti-aliasing; Auto Erase paints the background over the foreground. */
const PENCIL: PaintMode = {
  id: "pencil",
  label: "Pencil Tool",
  end(ctx) {
    heldStrokeEnd(ctx);
  },
  key: "B",
  kind: "stroke",
  settings: [sizeSetting(1), percent("opacity", "Opacity", 100), blendSetting(), toggle("autoErase", "Auto Erase", false)],
  begin(ctx, x, y) {
    let colour: Rgb = ctx.fg;
    const at = pixelIn(ctx.before, x, y);
    if (flagOpt(ctx.opts, "autoErase", false) && at && at[0] === ctx.fg.r && at[1] === ctx.fg.g && at[2] === ctx.fg.b) colour = ctx.bg;
    ctx.state.colour = colour;
  },
  dabs(ctx, pts) {
    pencilDabs(ctx, pts, pencilOpts(ctx));
  },
  dab(ctx, x, y) {
    pencilDabs(ctx, [x, y], pencilOpts(ctx));
  },
};

/** The Pencil's settings for its stroke: the colour is the one its press chose (Auto Erase may have picked the background). */
function pencilOpts(ctx: StrokeCtx): { size: number; opacity: number; mode: string; colour: Rgb } {
  return { size: numOpt(ctx.opts, "size", 1), opacity: numOpt(ctx.opts, "opacity", 100), mode: blendOf(ctx.opts), colour: (ctx.state.colour as Rgb | undefined) ?? ctx.fg };
}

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
  dabs(ctx, pts) {
    colourReplaceDabsOf(ctx, pts);
  },
  dab(ctx, x, y) {
    colourReplaceDabsOf(ctx, [x, y]);
  },
};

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
  dabs(ctx, pts) {
    mixerDabsOf(ctx, pts);
  },
  dab(ctx, x, y) {
    mixerDabsOf(ctx, [x, y]);
  },
};

/** The painting modes in Photoshop's order (the Mode bar lists them as they come). */
export const BASIC_MODES: readonly PaintMode[] = [BRUSH, PENCIL, COLOR_REPLACE, MIXER, ...ERASE_MODES, ...FILL_MODES];
