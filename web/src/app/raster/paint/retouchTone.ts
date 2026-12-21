// The tone and detail brushes: Blur, Sharpen, Smudge, Dodge, Burn and Sponge. Each changes the
// colour under the tip a little per dab, so a stroke builds up its effect. Their dab passes are the
// package's (@rodeo.build/raster/paint/toneStroke, module 43). Pure: see mode.ts.

import { blurDabs, sharpenDabs, smudgeDabs, spongeDabs, toneDabs } from "@rodeo.build/raster/paint/toneStroke";
import { flagOpt, numOpt, percent, pickOpt, pickSetting, pixelIn, sizeSetting, toggle } from "./basicCommon.ts";
import type { PaintMode, StrokeCtx } from "./mode.ts";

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
  dabs(ctx, pts) {
    blurDabsOf(ctx, pts);
  },
  dab(ctx, x, y) {
    blurDabsOf(ctx, [x, y]);
  },
};

function blurDabsOf(ctx: StrokeCtx, pts: number[]): void {
  blurDabs(ctx, pts, { size: numOpt(ctx.opts, "size", 30), hardness: numOpt(ctx.opts, "hardness", 0), strength: numOpt(ctx.opts, "strength", 50), mode: pickOpt(ctx.opts, "mode", "normal") });
}

/** Photoshop's Sharpen Tool: raises the contrast of each pixel against its neighbourhood; Protect Detail eases off where the edge is already strong. */
const SHARPEN: PaintMode = {
  id: "sharpen",
  label: "Sharpen Tool",
  kind: "stroke",
  settings: [sizeSetting(30), percent("hardness", "Hardness", 0), percent("strength", "Strength", 50), toggle("protect", "Protect Detail", true)],
  dabs(ctx, pts) {
    sharpenDabsOf(ctx, pts);
  },
  dab(ctx, x, y) {
    sharpenDabsOf(ctx, [x, y]);
  },
};

function sharpenDabsOf(ctx: StrokeCtx, pts: number[]): void {
  sharpenDabs(ctx, pts, { size: numOpt(ctx.opts, "size", 30), hardness: numOpt(ctx.opts, "hardness", 0), strength: numOpt(ctx.opts, "strength", 50), protect: flagOpt(ctx.opts, "protect", true) });
}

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
  dabs(ctx, pts) {
    smudgeDabsOf(ctx, pts);
  },
  dab(ctx, x, y) {
    smudgeDabsOf(ctx, [x, y]);
  },
};

/** The smudge's carried colour is kept in the stroke's state and changed in place by the package's pass. */
function smudgeDabsOf(ctx: StrokeCtx, pts: number[]): void {
  const carry = (ctx.state.carry as number[] | undefined) ?? [ctx.fg.r, ctx.fg.g, ctx.fg.b];
  smudgeDabs(ctx, pts, { size: numOpt(ctx.opts, "size", 30), hardness: numOpt(ctx.opts, "hardness", 0), strength: numOpt(ctx.opts, "strength", 50) }, carry);
  ctx.state.carry = carry;
}

/** Photoshop's Dodge Tool (lightens) and Burn Tool (darkens) over the Range chosen. Protect Tones keeps each colour's hue while its brightness changes. */
function toneOf(id: string, label: string, burn: boolean): PaintMode {
  const dabsOf = (ctx: StrokeCtx, pts: number[]): void =>
    toneDabs(ctx, pts, {
      size: numOpt(ctx.opts, "size", 30),
      hardness: numOpt(ctx.opts, "hardness", 0),
      range: pickOpt(ctx.opts, "range", "midtones"),
      exposure: numOpt(ctx.opts, "exposure", 50),
      protect: flagOpt(ctx.opts, "protect", true),
      burn,
    });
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
    dabs: dabsOf,
    dab: (ctx, x, y) => dabsOf(ctx, [x, y]),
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
  dabs(ctx, pts) {
    spongeDabsOf(ctx, pts);
  },
  dab(ctx, x, y) {
    spongeDabsOf(ctx, [x, y]);
  },
};

function spongeDabsOf(ctx: StrokeCtx, pts: number[]): void {
  spongeDabs(ctx, pts, {
    size: numOpt(ctx.opts, "size", 30),
    hardness: numOpt(ctx.opts, "hardness", 0),
    saturate: pickOpt(ctx.opts, "spongeMode", "desaturate") === "saturate",
    flow: numOpt(ctx.opts, "flow", 50),
    vibrance: flagOpt(ctx.opts, "vibrance", true),
  });
}

/** The tone and detail modes, in Photoshop's order. */
export const TONE_MODES: readonly PaintMode[] = [BLUR, SHARPEN, SMUDGE, toneOf("dodge", "Dodge Tool", false), toneOf("burn", "Burn Tool", true), SPONGE];
