// Photoshop's Art History Brush: paints many short strokes, each coloured from the earlier picture
// (the History Brush's source) and turned to follow the picture's edges. Its dab pass is the package's
// artHistoryDabs (rust/src/paint_retouch.rs, module 42, op 4201). Pure: see mode.ts.

import { artHistoryDabs } from "@rodeo.build/raster/paint/retouchStroke";
import type { Raster } from "@rodeo.build/raster/types";
import { numberSetting, numOpt, percent, pickOpt, pickSetting, sizeSetting } from "./basicCommon.ts";
import type { PaintMode, StrokeCtx } from "./mode.ts";

/** How long each short stroke is (picture pixels) and how much it turns along its length, by Style. */
const STYLES: Readonly<Record<string, { length: number; turn: number }>> = {
  tightshort: { length: 6, turn: 0 },
  tightmedium: { length: 10, turn: 0 },
  loosemedium: { length: 16, turn: 0 },
  dab: { length: 0, turn: 0 },
  tightcurl: { length: 10, turn: 0.35 },
};

/** The Art History dabs of a stroke, from the source the stroke began with (the history, or the picture itself). */
function artDabs(ctx: StrokeCtx, pts: number[]): void {
  const src = (ctx.state.source as Raster | undefined) ?? ctx.before;
  const style = STYLES[pickOpt(ctx.opts, "style", "tightshort")] ?? STYLES.tightshort;
  artHistoryDabs(ctx, src, pts, {
    size: numOpt(ctx.opts, "size", 10),
    area: numOpt(ctx.opts, "area", 50),
    opacity: numOpt(ctx.opts, "opacity", 100) / 100,
    length: style.length,
    turn: style.turn,
  });
}

/** Photoshop's Art History Brush: several short coloured strokes per dab, laid along the picture's edges. */
export const ART_HISTORY: PaintMode = {
  id: "arthistory",
  label: "Art History Brush Tool",
  key: "Y",
  kind: "stroke",
  settings: [
    sizeSetting(10),
    percent("opacity", "Opacity", 100),
    pickSetting("style", "Style", "tightshort", [
      { id: "tightshort", label: "Tight Short" },
      { id: "tightmedium", label: "Tight Medium" },
      { id: "loosemedium", label: "Loose Medium" },
      { id: "dab", label: "Dab" },
      { id: "tightcurl", label: "Tight Curl" },
    ]),
    numberSetting("area", "Area", 50, 1, 1000, "px"),
  ],
  begin(ctx: StrokeCtx) {
    if (!ctx.history) ctx.state.source = ctx.before;
    else ctx.state.source = ctx.history;
    ctx.state.seed = 7;
  },
  dabs(ctx, pts) {
    artDabs(ctx, pts);
  },
  dab(ctx, x, y) {
    artDabs(ctx, [x, y]);
  },
};
