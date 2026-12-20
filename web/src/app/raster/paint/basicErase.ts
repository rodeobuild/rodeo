// The erasers: Eraser (round, pencil or block tip; Erase to History), Background Eraser (clears
// what is like the colour under its tip) and Magic Eraser (one click clears a same-colour region).
// Pure: see mode.ts.

import { floodMask, near } from "@rodeo.build/raster/flood";
import { markDirty } from "./dab.ts";
import { buildUp, coverOf, eachTip, flagOpt, numOpt, percent, numberSetting, pickOpt, pickSetting, pixelIn, sizeSetting, toggle, type Rgba, type Tip } from "./basicCommon.ts";
import type { PaintMode, StrokeCtx } from "./mode.ts";
import type { Raster } from "@rodeo.build/raster/types";

/**
 * Takes pixel `i` back to what it was at the stroke's start with its alpha lowered by `c` (0–1);
 * when `from` is given (Erase to History) it moves that far toward the same pixel of `from` instead.
 */
function eraseTo(ctx: StrokeCtx, i: number, c: number, from: Raster | null): void {
  const b = ctx.before.data;
  const d = ctx.raster.data;
  if (from) {
    const h = from.data;
    for (let k = 0; k < 4; k++) d[i + k] = b[i + k] + (h[i + k] - b[i + k]) * c;
    return;
  }
  d[i] = b[i];
  d[i + 1] = b[i + 1];
  d[i + 2] = b[i + 2];
  d[i + 3] = b[i + 3] * (1 - c);
}

const TIP_OF: Record<string, Tip> = { brush: "round", pencil: "hard", block: "square" };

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
  dab(ctx, x, y) {
    const o = ctx.opts;
    const tip = TIP_OF[pickOpt(o, "eraseMode", "brush")] ?? "round";
    const fromHistory = flagOpt(o, "toHistory", false) ? ctx.history : null;
    const a = numOpt(o, "opacity", 100) / 100;
    const flow = numOpt(o, "flow", 100) / 100;
    const cov = coverOf(ctx);
    eachTip(ctx, x, y, numOpt(o, "size", 30), numOpt(o, "hardness", 0), tip, (i, w, p) => {
      eraseTo(ctx, i, buildUp(cov, p, a, flow * w), fromHistory);
    });
  },
};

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
  dab(ctx, x, y) {
    const o = ctx.opts;
    const r = ctx.before;
    const W = r.width;
    const H = r.height;
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    // the colour under the centre, from the picture as it was at the stroke's start
    const sample = pixelIn(r, cx, cy);
    if (!sample) return;
    const tol = numOpt(o, "tolerance", 50) * 2.55;
    const protect = flagOpt(o, "protect", false);
    const fg: Rgba = [ctx.fg.r, ctx.fg.g, ctx.fg.b, 255];
    const centre = cy * W + cx;
    // the tip's pixels that are like the sample (and not the foreground when protected), with their weights
    const tipW = new Map<number, number>();
    eachTip(ctx, x, y, numOpt(o, "size", 30), numOpt(o, "hardness", 100), "round", (i, w, p) => {
      if (!near(r, i, sample, tol)) return;
      if (protect && near(r, i, fg, tol)) return;
      tipW.set(p, w);
    });
    const cover = coverOf(ctx);
    const clear = (p: number, w: number): void => {
      cover[p] = Math.max(cover[p], w);
      eraseTo(ctx, p * 4, cover[p], null);
    };
    if (pickOpt(o, "limits", "contiguous") === "discontiguous") {
      for (const [p, w] of tipW) clear(p, w);
      return;
    }
    // contiguous: only what joins the centre, through the tip's pixels
    if (!tipW.has(centre)) return;
    const seen = new Set<number>([centre]);
    const stack = [centre];
    while (stack.length) {
      const p = stack.pop()!;
      clear(p, tipW.get(p) ?? 0);
      const px = p % W;
      const around = [px > 0 ? p - 1 : -1, px < W - 1 ? p + 1 : -1, p >= W ? p - W : -1, p < W * (H - 1) ? p + W : -1];
      for (const n of around) {
        if (n >= 0 && !seen.has(n) && tipW.has(n)) {
          seen.add(n);
          stack.push(n);
        }
      }
    }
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
    const r = ctx.before;
    const m = floodMask(r, x, y, numOpt(o, "tolerance", 32), flagOpt(o, "contiguous", true), flagOpt(o, "antiAlias", true));
    const a = numOpt(o, "opacity", 100) / 100;
    const d = ctx.raster.data;
    let x0 = r.width;
    let y0 = r.height;
    let x1 = -1;
    let y1 = -1;
    for (let p = 0; p < m.data.length; p++) {
      if (!m.data[p]) continue;
      let e = (m.data[p] / 255) * a;
      if (ctx.mask) e *= ctx.mask.data[p] / 255;
      if (e <= 0) continue;
      const i = p * 4;
      d[i + 3] = r.data[i + 3] * (1 - e);
      const px = p % r.width;
      const py = (p - px) / r.width;
      x0 = Math.min(x0, px);
      y0 = Math.min(y0, py);
      x1 = Math.max(x1, px);
      y1 = Math.max(y1, py);
    }
    if (x1 >= 0) markDirty(ctx, { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
  },
};

/** The erasers in Photoshop's order. */
export const ERASE_MODES: readonly PaintMode[] = [ERASER, BG_ERASER, MAGIC_ERASER];
