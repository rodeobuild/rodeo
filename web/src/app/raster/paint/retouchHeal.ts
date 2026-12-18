// The repair modes: Spot Healing Brush and Remove (paint the spot, then fill it from round it),
// Healing Brush (a source's texture laid on the colour round the stroke), Patch (the selection
// replaced from, or moved to, another place) and Red Eye. Pure: see mode.ts.

import { softenEdge } from "@rodeo.build/raster/flood";
import { healBlend, inpaint } from "@rodeo.build/raster/inpaint";
import { maskBounds, newMask, type Mask, type PixelRect, type Raster } from "@rodeo.build/raster/types";
import { flagOpt, numOpt, percent, pickOpt, pickSetting, sizeSetting, toggle } from "./basicCommon.ts";
import { forDab, markDirty } from "./dab.ts";
import type { PaintMode, StrokeCtx } from "./mode.ts";
import { altSource, shiftedRaster, sourceOffset, type Offset } from "./retouchStamp.ts";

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
      const hole = holeOf(ctx);
      const d = ctx.raster.data;
      const b = ctx.before.data;
      forDab(ctx, x, y, numOpt(ctx.opts, "size", size), numOpt(ctx.opts, "hardness", 100), (i, w) => {
        const p = i >> 2;
        const c = Math.max(hole[p], Math.round(w * 255));
        hole[p] = c;
        // the spot shows through a dark tint while it is painted
        const k = 1 - 0.5 * (c / 255);
        d[i] = b[i] * k;
        d[i + 1] = b[i + 1] * k;
        d[i + 2] = b[i + 2] * k;
        d[i + 3] = b[i + 3];
      });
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
    const hole = holeOf(ctx);
    const d = ctx.raster.data;
    const b = ctx.before.data;
    const { width: w, height: h } = ctx.before;
    forDab(ctx, x, y, numOpt(ctx.opts, "size", 19), numOpt(ctx.opts, "hardness", 100), (i, cov, px, py) => {
      const p = i >> 2;
      const c = Math.max(hole[p], Math.round(cov * 255));
      hole[p] = c;
      const sx = Math.min(w - 1, Math.max(0, Math.round(px + off.dx)));
      const sy = Math.min(h - 1, Math.max(0, Math.round(py + off.dy)));
      const s = (sy * w + sx) * 4;
      const t = c / 255;
      for (let k = 0; k < 3; k++) d[i + k] = b[i + k] + (b[s + k] - b[i + k]) * t;
      d[i + 3] = b[i + 3];
    });
  },
  end(ctx) {
    const off = ctx.state.offset as Offset | undefined;
    const hole = ctx.state.hole as Uint8Array | undefined;
    if (!off || !hole) return;
    const mask: Mask = { width: ctx.raster.width, height: ctx.raster.height, data: hole };
    const box = maskBounds(mask);
    if (!box) return;
    const out = healBlend(shiftedRaster(ctx.before, off.dx, off.dy), ctx.before, mask);
    ctx.raster.data.set(out.data);
    markDirty(ctx, box);
  },
};

/** The picture's mask moved by (ox, oy): a pixel is selected where the one (ox, oy) away was. */
function movedMask(m: Mask, ox: number, oy: number): Mask {
  const out = newMask(m.width, m.height);
  for (let y = 0; y < m.height; y++) {
    const sy = y - oy;
    if (sy < 0 || sy >= m.height) continue;
    for (let x = 0; x < m.width; x++) {
      const sx = x - ox;
      if (sx < 0 || sx >= m.width) continue;
      out.data[y * m.width + x] = m.data[sy * m.width + sx];
    }
  }
  return out;
}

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
      out = healBlend(shiftedRaster(ctx.before, -dx, -dy), ctx.before, m);
    } else {
      // the selected pixels are replaced by those where the selection was dragged from
      m = mask;
      out = healBlend(shiftedRaster(ctx.before, dx, dy), ctx.before, m);
    }
    ctx.raster.data.set(out.data);
    const box: PixelRect | null = maskBounds(m);
    if (box) markDirty(ctx, box);
  },
};

/** The pixels joined (four ways) to `seed` that `ok` accepts, as a picture-sized 0/1 array. */
function redRegion(w: number, h: number, seed: number, ok: (p: number) => boolean): Uint8Array {
  const out = new Uint8Array(w * h);
  const stack = [seed];
  out[seed] = 1;
  while (stack.length) {
    const p = stack.pop()!;
    const x = p % w;
    const y = Math.floor(p / w);
    for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
      if (q < 0 || out[q] || !ok(q)) continue;
      out[q] = 1;
      stack.push(q);
    }
  }
  return out;
}

/** Photoshop's Red Eye Tool: the red pupil round the click is desaturated and darkened, its edge softened. */
const REDEYE: PaintMode = {
  id: "redeye",
  label: "Red Eye Tool",
  kind: "click",
  settings: [percent("pupil", "Pupil Size", 50), percent("darken", "Darken Amount", 50)],
  click(ctx, x, y) {
    const r = ctx.before;
    const { width: w, height: h } = r;
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    if (cx < 0 || cy < 0 || cx >= w || cy >= h) return;
    const reach = Math.max(3, 0.05 * Math.min(w, h));
    const isRed = (p: number): boolean => {
      const i = p * 4;
      return r.data[i] >= 40 && r.data[i] > 1.5 * Math.max(r.data[i + 1], r.data[i + 2]);
    };
    // the red pixel to start from: the click, or the nearest red one within reach
    let seed = -1;
    for (let k = 0; k <= reach && seed < 0; k++) {
      for (let yy = cy - k; yy <= cy + k && seed < 0; yy++) {
        for (let xx = cx - k; xx <= cx + k; xx++) {
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          if (Math.hypot(xx - cx, yy - cy) > reach || !isRed(yy * w + xx)) continue;
          seed = yy * w + xx;
          break;
        }
      }
    }
    if (seed < 0) return;
    // the red pixels joined to the seed, within reach of the click
    const region = redRegion(w, h, seed, (p) => isRed(p) && Math.hypot((p % w) - cx, Math.floor(p / w) - cy) <= reach);
    const pupil = numOpt(ctx.opts, "pupil", 50);
    const limit = (reach * pupil) / 50;
    const m = newMask(w, h);
    let x0 = w;
    let y0 = h;
    let x1 = -1;
    let y1 = -1;
    for (let p = 0; p < w * h; p++) {
      if (!region[p] || Math.hypot((p % w) - cx, Math.floor(p / w) - cy) > limit) continue;
      m.data[p] = 255;
      const px = p % w;
      const py = Math.floor(p / w);
      x0 = Math.min(x0, px);
      y0 = Math.min(y0, py);
      x1 = Math.max(x1, px);
      y1 = Math.max(y1, py);
    }
    if (x1 < 0) return;
    softenEdge(m);
    const dk = numOpt(ctx.opts, "darken", 50) / 100;
    const d = ctx.raster.data;
    const b = r.data;
    for (let p = 0; p < w * h; p++) {
      if (!m.data[p]) continue;
      let cov = m.data[p] / 255;
      if (ctx.mask) cov *= ctx.mask.data[p] / 255;
      const i = p * 4;
      const red = b[i];
      const green = b[i + 1];
      const blue = b[i + 2];
      const target = ((green + blue) / 2) * (1 - dk);
      d[i] = b[i] + (target - red) * cov;
      d[i + 1] = b[i + 1] + (green * (1 - dk) - green) * cov;
      d[i + 2] = b[i + 2] + (blue * (1 - dk) - blue) * cov;
      d[i + 3] = b[i + 3];
    }
    markDirty(ctx, { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
  },
};

/** The repair modes, in Photoshop's order. */
export const HEAL_MODES: readonly PaintMode[] = [spotMode("spotheal", "Spot Healing Brush Tool", 19, false), spotMode("remove", "Remove Tool", 50, true), HEAL, PATCH, REDEYE];

