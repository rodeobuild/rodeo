// The fill modes: Paint Bucket (fills what is like the clicked colour) and Gradient (a drag from
// the foreground colour to the background, in five shapes). Pure: see mode.ts.

import { floodMask } from "@rodeo.build/raster/flood";
import { markDirty } from "./dab.ts";
import { blendOf, blendSetting, flagOpt, laySet, numOpt, percent, pickOpt, pickSetting, toggle, numberSetting } from "./basicCommon.ts";
import type { PaintMode, StrokeCtx } from "./mode.ts";
import type { Rgb } from "@rodeo.build/raster/types";

/** Photoshop's Paint Bucket: fills the region like the clicked pixel with the foreground colour. */
const BUCKET: PaintMode = {
  id: "bucket",
  label: "Paint Bucket Tool",
  key: "G",
  kind: "click",
  settings: [blendSetting(), percent("opacity", "Opacity", 100), numberSetting("tolerance", "Tolerance", 32, 0, 255), toggle("antiAlias", "Anti-alias", true), toggle("contiguous", "Contiguous", true)],
  click(ctx, x, y) {
    const o = ctx.opts;
    const r = ctx.before;
    const m = floodMask(r, x, y, numOpt(o, "tolerance", 32), flagOpt(o, "contiguous", true), flagOpt(o, "antiAlias", true));
    const a = numOpt(o, "opacity", 100) / 100;
    const mode = blendOf(o);
    let x0 = r.width;
    let y0 = r.height;
    let x1 = -1;
    let y1 = -1;
    for (let p = 0; p < m.data.length; p++) {
      if (!m.data[p]) continue;
      let e = (m.data[p] / 255) * a;
      if (ctx.mask) e *= ctx.mask.data[p] / 255;
      if (e <= 0) continue;
      laySet(ctx, p * 4, ctx.fg, e, mode);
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

/** A fixed-looking hash of a pixel, 0–1, for Dither (the same picture dithers the same way each time). */
function hash01(x: number, y: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/** The spectrum colour at t (0–1): a full-saturation hue wheel. */
function spectrum(t: number): Rgb {
  const hp = (t * 360) / 60;
  const x = 1 - Math.abs((hp % 2) - 1);
  const sector = Math.floor(hp) % 6;
  const [r, g, b] = [
    [1, x, 0],
    [x, 1, 0],
    [0, 1, x],
    [0, x, 1],
    [x, 0, 1],
    [1, 0, x],
  ][sector];
  return { r: r * 255, g: g * 255, b: b * 255 };
}

/** The gradient's shape at pixel centre (px, py) from the start (0, 0), for the drag vector (dx, dy) of length `len`: t from 0 to 1. */
function shapeT(shape: string, px: number, py: number, dx: number, dy: number, len: number): number {
  const along = (px * dx + py * dy) / (len * len);
  switch (shape) {
    case "radial":
      return Math.hypot(px, py) / len;
    case "angle": {
      const delta = Math.atan2(py, px) - Math.atan2(dy, dx);
      return Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta))) / Math.PI;
    }
    case "reflected":
      return 1 - Math.abs(2 * Math.min(1, Math.max(0, along)) - 1);
    case "diamond": {
      const proj = (px * dx + py * dy) / len;
      const perp = (-px * dy + py * dx) / len;
      return (Math.abs(proj) + Math.abs(perp)) / len;
    }
    default:
      return along;
  }
}

/** The colour and its opacity (0–1) at t of the gradient `colors` names. */
function stop(colors: string, t: number, ctx: StrokeCtx): { c: Rgb; a: number } {
  const lerp = (p: Rgb, q: Rgb): Rgb => ({ r: p.r + (q.r - p.r) * t, g: p.g + (q.g - p.g) * t, b: p.b + (q.b - p.b) * t });
  switch (colors) {
    case "fgclear":
      return { c: ctx.fg, a: 1 - t };
    case "bw":
      return { c: lerp({ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 }), a: 1 };
    case "spectrum":
      return { c: spectrum(t), a: 1 };
    default:
      return { c: lerp(ctx.fg, ctx.bg), a: 1 };
  }
}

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
  drag(ctx: StrokeCtx, x0: number, y0: number, x1: number, y1: number) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len <= 0) return;
    const o = ctx.opts;
    const shape = pickOpt(o, "gradType", "linear");
    const colors = pickOpt(o, "colors", "fgbg");
    const reverse = flagOpt(o, "reverse", false);
    const dither = flagOpt(o, "dither", true);
    const a = numOpt(o, "opacity", 100) / 100;
    const mode = blendOf(o);
    const { width: W, height: H } = ctx.raster;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const p = y * W + x;
        const mw = ctx.mask ? ctx.mask.data[p] / 255 : 1;
        if (mw <= 0) continue;
        // pixel centres, measured from the drag's start
        let t = Math.min(1, Math.max(0, shapeT(shape, x + 0.5 - x0, y + 0.5 - y0, dx, dy, len)));
        if (reverse) t = 1 - t;
        const s = stop(colors, t, ctx);
        const n = dither ? hash01(x, y) - 0.5 : 0;
        const c = { r: s.c.r + n, g: s.c.g + n, b: s.c.b + n };
        laySet(ctx, p * 4, c, s.a * a * mw, mode);
      }
    }
    markDirty(ctx, { x: 0, y: 0, w: W, h: H });
  },
};

/** The fill modes in Photoshop's order. */
export const FILL_MODES: readonly PaintMode[] = [BUCKET, GRADIENT];
