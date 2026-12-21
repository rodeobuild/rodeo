// The fill modes: Paint Bucket (fills what is like the clicked colour) and Gradient (a drag from
// the foreground colour to the background, in five shapes). The pixel passes are in the raster
// package (paint/fillStroke.ts, module 41); this file holds the settings. Pure: see mode.ts.

import { bucketClick, gradientDrag, type GradientColours, type GradientShape } from "@rodeo.build/raster/paint/fillStroke";
import { blendOf, blendSetting, flagOpt, numOpt, percent, pickOpt, pickSetting, toggle, numberSetting } from "./basicCommon.ts";
import type { PaintMode } from "./mode.ts";

/** Photoshop's Paint Bucket: fills the region like the clicked pixel with the foreground colour. */
const BUCKET: PaintMode = {
  id: "bucket",
  label: "Paint Bucket Tool",
  key: "G",
  kind: "click",
  settings: [blendSetting(), percent("opacity", "Opacity", 100), numberSetting("tolerance", "Tolerance", 32, 0, 255), toggle("antiAlias", "Anti-alias", true), toggle("contiguous", "Contiguous", true)],
  click(ctx, x, y) {
    const o = ctx.opts;
    bucketClick(ctx, x, y, {
      tolerance: numOpt(o, "tolerance", 32),
      antiAlias: flagOpt(o, "antiAlias", true),
      contiguous: flagOpt(o, "contiguous", true),
      opacity: numOpt(o, "opacity", 100),
      mode: blendOf(o),
      fg: ctx.fg,
    });
  },
};

/** Photoshop's Gradient Tool: the drag runs from the foreground colour to the background, or to transparency or a spectrum. */
const GRADIENT: PaintMode = {
  id: "gradient",
  label: "Gradient Tool",
  key: "G",
  kind: "drag",
  settings: [
    pickSetting("gradType", "Type", "linear", [
      { id: "linear", label: "Linear" },
      { id: "radial", label: "Radial" },
      { id: "angle", label: "Angle" },
      { id: "reflected", label: "Reflected" },
      { id: "diamond", label: "Diamond" },
    ]),
    pickSetting("colors", "Gradient", "fgbg", [
      { id: "fgbg", label: "Foreground to Background" },
      { id: "fgclear", label: "Foreground to Transparent" },
      { id: "bw", label: "Black, White" },
      { id: "spectrum", label: "Spectrum" },
    ]),
    toggle("reverse", "Reverse", false),
    toggle("dither", "Dither", true),
    blendSetting(),
    percent("opacity", "Opacity", 100),
  ],
  drag(ctx, x0, y0, x1, y1) {
    const o = ctx.opts;
    gradientDrag(ctx, x0, y0, x1, y1, {
      shape: pickOpt(o, "gradType", "linear") as GradientShape,
      colours: pickOpt(o, "colors", "fgbg") as GradientColours,
      reverse: flagOpt(o, "reverse", false),
      dither: flagOpt(o, "dither", true),
      opacity: numOpt(o, "opacity", 100),
      mode: blendOf(o),
      fg: ctx.fg,
      bg: ctx.bg,
    });
  },
};

/** The fill modes in Photoshop's order. */
export const FILL_MODES: readonly PaintMode[] = [BUCKET, GRADIENT];
