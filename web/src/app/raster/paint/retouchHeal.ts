// The repair modes: Spot Healing Brush and Remove (paint the spot, then fill it from round it),
// Healing Brush (a source's texture laid on the colour round the stroke), Patch (the selection
// replaced from, or moved to, another place) and Red Eye. Pure: see mode.ts.

import { healBlend, inpaint } from "@rodeo.build/raster/inpaint";
import { healDab, movedMask, redEye, shiftedEdge, spotDab } from "@rodeo.build/raster/paint/retouchHeal";
import { maskBounds, type Mask, type PixelRect, type Raster } from "@rodeo.build/raster/types";
import { flagOpt, numOpt, percent, pickOpt, pickSetting, sizeSetting, toggle } from "./basicCommon.ts";
import { markDirty } from "./dab.ts";
import type { PaintMode, StrokeCtx } from "./mode.ts";
import { altSource, sourceOffset, type Offset } from "./retouchStamp.ts";

const HEAL_TYPES = [
  { id: "contentaware", label: "Content-Aware" },
  { id: "texture", label: "Create Texture" },
  { id: "proximity", label: "Proximity Match" },
];

/** The spot a stroke has painted, as a picture-sized mask (its coverage 0–255). */
function holeOf(ctx: StrokeCtx): Uint8Array {
  const have = ctx.state.hole;
  if (have instanceof Uint8Array) return have;
  const fresh = new Uint8Array(ctx.raster.width * ctx.raster.height);
  ctx.state.hole = fresh;
  return fresh;
}

/** Spot Healing Brush and Remove: paint the spot (shown tinted), then fill it when the stroke ends. */
function spotMode(id: string, label: string, size: number, remove: boolean): PaintMode {
  const settings = remove
    ? [sizeSetting(size), percent("hardness", "Hardness", 100)]
    : [sizeSetting(size), percent("hardness", "Hardness", 100), pickSetting("healType", "Type", "contentaware", HEAL_TYPES)];
  return {
    id,
    label,
    key: "J",
    kind: "stroke",
    settings,
    begin(ctx) {
      ctx.state.hole = new Uint8Array(ctx.raster.width * ctx.raster.height);
    },
    dab(ctx, x, y) {
      const box = spotDab(ctx.raster, ctx.before, holeOf(ctx), ctx.mask, x, y, numOpt(ctx.opts, "size", size), numOpt(ctx.opts, "hardness", 100));
      if (box) markDirty(ctx, box);
    },
    end(ctx) {
      const hole = ctx.state.hole as Uint8Array | undefined;
      if (!hole) return;
      const mask: Mask = { width: ctx.raster.width, height: ctx.raster.height, data: hole };
      const box = maskBounds(mask);
      if (!box) return;
      ctx.raster.data.set(ctx.before.data);
      const type = remove ? "contentaware" : pickOpt(ctx.opts, "healType", "contentaware");
      const reach = type === "proximity" ? Math.max(9, Math.round(numOpt(ctx.opts, "size", size) / 2)) : undefined;
      inpaint(ctx.raster, mask, { texture: type === "texture", reach, samples: remove ? 32 : undefined });
      markDirty(ctx, box);
    },
  };
}

/** Photoshop's Healing Brush: lays the texture at the source offset on the colour round the stroke, blended so the colour matches. */
const HEAL: PaintMode = {
  id: "heal",
  label: "Healing Brush Tool",
  key: "J",
  kind: "stroke",
  settings: [sizeSetting(19), percent("hardness", "Hardness", 100), toggle("aligned", "Aligned", true)],
  begin(ctx, x, y) {
    if (altSource(ctx, x, y)) return "";
    const off = sourceOffset(ctx, x, y, flagOpt(ctx.opts, "aligned", true));
    if (!off) return "Alt-click to set where to heal from first.";
    ctx.state.offset = off;
    ctx.state.hole = new Uint8Array(ctx.raster.width * ctx.raster.height);
  },
  dab(ctx, x, y) {
    const off = ctx.state.offset as Offset;
    const box = healDab(ctx.raster, ctx.before, holeOf(ctx), ctx.mask, x, y, numOpt(ctx.opts, "size", 19), numOpt(ctx.opts, "hardness", 100), off.dx, off.dy);
    if (box) markDirty(ctx, box);
  },
  end(ctx) {
    const off = ctx.state.offset as Offset | undefined;
    const hole = ctx.state.hole as Uint8Array | undefined;
    if (!off || !hole) return;
    const mask: Mask = { width: ctx.raster.width, height: ctx.raster.height, data: hole };
    const box = maskBounds(mask);
    if (!box) return;
    const out = healBlend(shiftedEdge(ctx.before, off.dx, off.dy), ctx.before, mask);
    ctx.raster.data.set(out.data);
    markDirty(ctx, box);
  },
};

/** Photoshop's Patch Tool: the selection is replaced from where it is dragged to (Source), or copied to where it is dragged (Destination), blended to the colour round it. */
const PATCH: PaintMode = {
  id: "patch",
  label: "Patch Tool",
  key: "J",
  kind: "drag",
  settings: [pickSetting("patchMode", "Patch", "source", [{ id: "source", label: "Source" }, { id: "destination", label: "Destination" }])],
  begin(ctx) {
    if (!ctx.mask) return "Make a selection to patch first.";
  },
  drag(ctx: StrokeCtx, x0: number, y0: number, x1: number, y1: number) {
    const mask = ctx.mask;
    if (!mask) return;
    const dx = Math.round(x1 - x0);
    const dy = Math.round(y1 - y0);
    if (dx === 0 && dy === 0) return;
    let out: Raster;
    let m: Mask;
    if (pickOpt(ctx.opts, "patchMode", "source") === "destination") {
      // the selected pixels are copied to where the selection was dragged to
      m = movedMask(mask, dx, dy);
      out = healBlend(shiftedEdge(ctx.before, -dx, -dy), ctx.before, m);
    } else {
      // the selected pixels are replaced by those where the selection was dragged from
      m = mask;
      out = healBlend(shiftedEdge(ctx.before, dx, dy), ctx.before, m);
    }
    ctx.raster.data.set(out.data);
    const box: PixelRect | null = maskBounds(m);
    if (box) markDirty(ctx, box);
  },
};

/** Photoshop's Red Eye Tool: the red pupil round the click is desaturated and darkened, its edge softened. */
const REDEYE: PaintMode = {
  id: "redeye",
  label: "Red Eye Tool",
  kind: "click",
  settings: [percent("pupil", "Pupil Size", 50), percent("darken", "Darken Amount", 50)],
  click(ctx, x, y) {
    const box = redEye(ctx.before, ctx.raster, ctx.mask, x, y, numOpt(ctx.opts, "pupil", 50), numOpt(ctx.opts, "darken", 50));
    if (box) markDirty(ctx, box);
  },
};

/** The repair modes, in Photoshop's order. */
export const HEAL_MODES: readonly PaintMode[] = [spotMode("spotheal", "Spot Healing Brush Tool", 19, false), spotMode("remove", "Remove Tool", 50, true), HEAL, PATCH, REDEYE];

