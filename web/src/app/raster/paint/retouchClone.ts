// The stamp modes that copy colour: Photoshop's Clone Stamp (from a source point set by Alt-click),
// Pattern Stamp (a generated pattern) and History Brush (the picture as it was before its strokes).
// Their dab passes are the package's stampDabs (rust/src/paint_retouch.rs, module 42). Pure: see mode.ts.

import { stampDabs } from "@rodeo.build/raster/paint/retouchStroke";
import type { Raster } from "@rodeo.build/raster/types";
import { blendSetting, flagOpt, percent, pickOpt, pickSetting, sizeSetting, toggle } from "./basicCommon.ts";
import { patternTile, PATTERN_IDS } from "./retouchPatterns.ts";
import { altSource, sourceOffset, stampOpts, type Offset } from "./retouchStamp.ts";
import type { PaintMode, StrokeCtx } from "./mode.ts";

/** The Clone Stamp's dabs: what is at the source point, moved by the same offset as the stroke. */
function cloneDabs(ctx: StrokeCtx, pts: number[]): void {
  const off = ctx.state.offset as Offset;
  stampDabs(ctx, pts, { raster: ctx.before, dx: off.dx, dy: off.dy, wrap: false }, stampOpts(ctx.opts));
}

/** Photoshop's Clone Stamp Tool: paints what is at the source point, moved by the same offset as the stroke. */
const CLONE: PaintMode = {
  id: "clone",
  label: "Clone Stamp Tool",
  key: "S",
  kind: "stroke",
  settings: [sizeSetting(30), percent("hardness", "Hardness", 0), percent("opacity", "Opacity", 100), percent("flow", "Flow", 100), blendSetting(), toggle("aligned", "Aligned", true)],
  begin(ctx, x, y) {
    if (altSource(ctx, x, y)) return "";
    const off = sourceOffset(ctx, x, y, flagOpt(ctx.opts, "aligned", true));
    if (!off) return "Alt-click to set where to clone from first.";
    ctx.state.offset = off;
  },
  dabs(ctx, pts) {
    cloneDabs(ctx, pts);
  },
  dab(ctx, x, y) {
    cloneDabs(ctx, [x, y]);
  },
};

/** The Pattern Stamp's dabs: the tile, read at the stroke's offset, repeating (Impressionist jitters each read). */
function patternDabs(ctx: StrokeCtx, pts: number[]): void {
  const off = ctx.state.offset as Offset;
  const tile = ctx.state.tile as Raster;
  const jitter = flagOpt(ctx.opts, "impressionist", false) ? 3 : undefined;
  stampDabs(ctx, pts, { raster: tile, dx: off.dx, dy: off.dy, wrap: true, jitter }, stampOpts(ctx.opts));
}

/** Photoshop's Pattern Stamp Tool: paints a pattern in the foreground and background colours. */
const PATTERN: PaintMode = {
  id: "pattern",
  label: "Pattern Stamp Tool",
  key: "S",
  kind: "stroke",
  settings: [
    sizeSetting(30),
    percent("hardness", "Hardness", 0),
    percent("opacity", "Opacity", 100),
    percent("flow", "Flow", 100),
    blendSetting(),
    pickSetting("pattern", "Pattern", "checker", [
      { id: "checker", label: "Checkerboard" },
      { id: "stripes", label: "Stripes" },
      { id: "dots", label: "Dots" },
      { id: "bricks", label: "Bricks" },
      { id: "noise", label: "Noise" },
    ]),
    toggle("aligned", "Aligned", true),
    toggle("impressionist", "Impressionist", false),
  ],
  begin(ctx, x, y) {
    const pick = PATTERN_IDS.find((p) => p === pickOpt(ctx.opts, "pattern", "checker")) ?? "checker";
    const aligned = flagOpt(ctx.opts, "aligned", true);
    ctx.state.tile = patternTile(pick, ctx.fg, ctx.bg);
    // aligned: the pattern stays put on the picture; otherwise it starts again at each stroke
    ctx.state.offset = aligned ? { dx: 0, dy: 0 } : { dx: -x, dy: -y };
  },
  dabs(ctx, pts) {
    patternDabs(ctx, pts);
  },
  dab(ctx, x, y) {
    patternDabs(ctx, [x, y]);
  },
};

/** The History Brush's dabs: the picture as it was when first painted on this session (none: nothing is painted). */
function historyDabs(ctx: StrokeCtx, pts: number[]): void {
  if (!ctx.history) return;
  stampDabs(ctx, pts, { raster: ctx.history, dx: 0, dy: 0, wrap: false }, stampOpts(ctx.opts));
}

/** Photoshop's History Brush: paints the picture as it was when first painted on this session. */
const HISTORY: PaintMode = {
  id: "history",
  label: "History Brush Tool",
  key: "Y",
  kind: "stroke",
  settings: [sizeSetting(30), percent("hardness", "Hardness", 0), percent("opacity", "Opacity", 100), percent("flow", "Flow", 100), blendSetting()],
  begin(ctx) {
    if (!ctx.history) return "There is no earlier state of this picture to paint from.";
  },
  dabs(ctx, pts) {
    historyDabs(ctx, pts);
  },
  dab(ctx, x, y) {
    historyDabs(ctx, [x, y]);
  },
};

/** The copying stamp modes, in Photoshop's order. */
export const CLONE_MODES: readonly PaintMode[] = [CLONE, PATTERN, HISTORY];
