// The erasers: Eraser (round, pencil or block tip; Erase to History), Background Eraser (clears
// what is like the colour under its tip) and Magic Eraser (one click clears a same-colour region).
// The pixel passes are in the raster package (paint/eraseStroke.ts, module 40); this file holds
// the settings and the stroke's start. Pure: see mode.ts.

import { bgEraserDabs, eraserDabs, magicEraserClick, type EraseTip, type EraserOpts } from "@rodeo.build/raster/paint/eraseStroke";
import { flagOpt, numOpt, percent, numberSetting, pickOpt, pickSetting, sizeSetting, toggle } from "./basicCommon.ts";
import type { PaintMode, StrokeCtx } from "./mode.ts";

const TIP_OF: Record<string, EraseTip> = { brush: "round", pencil: "hard", block: "square" };

/** The Eraser's settings as its stroke reads them. */
function eraserOpts(ctx: StrokeCtx): EraserOpts {
  const o = ctx.opts;
  return {
    size: numOpt(o, "size", 30),
    hardness: numOpt(o, "hardness", 0),
    opacity: numOpt(o, "opacity", 100),
    flow: numOpt(o, "flow", 100),
    tip: TIP_OF[pickOpt(o, "eraseMode", "brush")] ?? "round",
    history: flagOpt(o, "toHistory", false) ? ctx.history : null,
  };
}

/** Photoshop's Eraser Tool: lowers alpha with the brush's build-up, or erases back to the History. */
export const ERASER: PaintMode = {
  id: "eraser",
  label: "Eraser Tool",
  key: "E",
  kind: "stroke",
  settings: [
    sizeSetting(30),
    percent("hardness", "Hardness", 0),
    percent("opacity", "Opacity", 100),
    percent("flow", "Flow", 100),
    pickSetting("eraseMode", "Mode", "brush", [
      { id: "brush", label: "Brush" },
      { id: "pencil", label: "Pencil" },
      { id: "block", label: "Block" },
    ]),
    toggle("toHistory", "Erase to History", false),
  ],
  begin(ctx) {
    if (flagOpt(ctx.opts, "toHistory", false) && !ctx.history) return "There is no history to erase back to.";
  },
  dabs(ctx, pts) {
    eraserDabs(ctx, pts, eraserOpts(ctx));
  },
  dab(ctx, x, y) {
    eraserDabs(ctx, [x, y], eraserOpts(ctx));
  },
};

/** The Background Eraser's settings as its stroke reads them. */
function bgEraserOpts(ctx: StrokeCtx) {
  const o = ctx.opts;
  return {
    size: numOpt(o, "size", 30),
    hardness: numOpt(o, "hardness", 100),
    tolerance: numOpt(o, "tolerance", 50),
    discontiguous: pickOpt(o, "limits", "contiguous") === "discontiguous",
    protect: flagOpt(o, "protect", false),
    fg: ctx.fg,
  };
}

/** Photoshop's Background Eraser: clears what is like the colour under its centre, and keeps the foreground when Protect is on. */
export const BG_ERASER: PaintMode = {
  id: "bgeraser",
  label: "Background Eraser Tool",
  key: "E",
  kind: "stroke",
  settings: [
    sizeSetting(30),
    percent("hardness", "Hardness", 100),
    percent("tolerance", "Tolerance", 50),
    pickSetting("limits", "Limits", "contiguous", [
      { id: "contiguous", label: "Contiguous" },
      { id: "discontiguous", label: "Discontiguous" },
    ]),
    toggle("protect", "Protect Foreground Color", false),
  ],
  dabs(ctx, pts) {
    bgEraserDabs(ctx, pts, bgEraserOpts(ctx));
  },
  dab(ctx, x, y) {
    bgEraserDabs(ctx, [x, y], bgEraserOpts(ctx));
  },
};

/** Photoshop's Magic Eraser: one click clears the pixels like the one clicked, cut to the selection. */
export const MAGIC_ERASER: PaintMode = {
  id: "magiceraser",
  label: "Magic Eraser Tool",
  key: "E",
  kind: "click",
  settings: [numberSetting("tolerance", "Tolerance", 32, 0, 255), toggle("antiAlias", "Anti-alias", true), toggle("contiguous", "Contiguous", true), percent("opacity", "Opacity", 100)],
  click(ctx, x, y) {
    const o = ctx.opts;
    magicEraserClick(ctx, x, y, {
      tolerance: numOpt(o, "tolerance", 32),
      antiAlias: flagOpt(o, "antiAlias", true),
      contiguous: flagOpt(o, "contiguous", true),
      opacity: numOpt(o, "opacity", 100),
    });
  },
};

/** The erasers in Photoshop's order. */
export const ERASE_MODES: readonly PaintMode[] = [ERASER, BG_ERASER, MAGIC_ERASER];
