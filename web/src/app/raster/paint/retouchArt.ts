// Photoshop's Art History Brush: paints many short strokes, each coloured from the earlier picture
// (the History Brush's source) and turned to follow the picture's edges. Pure: see mode.ts.

import { blendPixel } from "@rodeo.build/raster/blend";
import { numberSetting, numOpt, percent, pickOpt, pickSetting, sizeSetting } from "./basicCommon.ts";
import { forDab } from "./dab.ts";
import type { PaintMode, StrokeCtx } from "./mode.ts";
import type { Raster } from "@rodeo.build/raster/types";

/** How long each short stroke is (picture pixels) and how much it turns along its length, by Style. */
const STYLES: Readonly<Record<string, { length: number; turn: number }>> = {
  tightshort: { length: 6, turn: 0 },
  tightmedium: { length: 10, turn: 0 },
  loosemedium: { length: 16, turn: 0 },
  dab: { length: 0, turn: 0 },
  tightcurl: { length: 10, turn: 0.35 },
};

/** A seeded random number in [0, 1) that the stroke keeps in its state. */
function nextRandom(ctx: StrokeCtx): number {
  let s = (ctx.state.seed as number | undefined) ?? 7;
  s = (s * 1103515245 + 12345) & 0x7fffffff;
  ctx.state.seed = s;
  return s / 0x80000000;
}

/** The brightness gradient of `src` at (x, y), as (gx, gy); the edges' direction is its turn. */
function gradientAt(src: Raster, x: number, y: number): [number, number] {
  const lum = (px: number, py: number): number => {
    const cx = Math.min(src.width - 1, Math.max(0, px));
    const cy = Math.min(src.height - 1, Math.max(0, py));
    const i = (cy * src.width + cx) * 4;
    return 0.299 * src.data[i] + 0.587 * src.data[i + 1] + 0.114 * src.data[i + 2];
  };
  return [lum(x + 1, y) - lum(x - 1, y), lum(x, y + 1) - lum(x, y - 1)];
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
  dab(ctx, x, y) {
    const src = (ctx.state.source as Raster | undefined) ?? ctx.before;
    const size = numOpt(ctx.opts, "size", 10);
    const area = numOpt(ctx.opts, "area", 50);
    const style = STYLES[pickOpt(ctx.opts, "style", "tightshort")] ?? STYLES.tightshort;
    const opacity = numOpt(ctx.opts, "opacity", 100) / 100;
    const count = Math.max(2, Math.min(16, Math.round(area / 4)));
    for (let k = 0; k < count; k++) {
      // each stroke starts at a random point within the area, coloured from the source there
      const ang = nextRandom(ctx) * Math.PI * 2;
      const rad = (area / 2) * Math.sqrt(nextRandom(ctx));
      const sx = Math.round(x + Math.cos(ang) * rad);
      const sy = Math.round(y + Math.sin(ang) * rad);
      const cx = Math.min(src.width - 1, Math.max(0, sx));
      const cy = Math.min(src.height - 1, Math.max(0, sy));
      const si = (cy * src.width + cx) * 4;
      const colour = [src.data[si], src.data[si + 1], src.data[si + 2]];
      // the stroke runs across the edge's gradient, so it follows the picture's outline
      const [gx, gy] = gradientAt(src, cx, cy);
      let heading = Math.hypot(gx, gy) > 0 ? Math.atan2(gx, -gy) : 0;
      let px = sx;
      let py = sy;
      const steps = style.length;
      for (let t = 0; t <= steps; t++) {
        heading += style.turn;
        forDab(ctx, px, py, size, 60, (i, w) => {
          // a light paint: the colour laid over what is there, weighted by the tip and Opacity
          if (opacity <= 0) return;
          blendPixel(ctx.raster.data, i, colour[0], colour[1], colour[2], Math.min(1, opacity * w * 0.6));
        });
        px += Math.cos(heading);
        py += Math.sin(heading);
        if (style.length === 0) break;
      }
    }
  },
};
