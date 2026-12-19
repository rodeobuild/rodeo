// Draws a figure's geometry into a transparent picture: head units to pixels, then the lines in the
// figure's colour. The mapping is pure (node checks use it); only renderFigure touches the canvas.

import type { Raster } from "@rodeo.build/raster/types";
import { SOLE, type FigureGeometry } from "@rodeo.build/raster/figure/geometry";

/** Where the figure goes: pixels per head unit, and where its middle (half its height) falls. */
export interface FigureMapping {
  readonly scale: number;
  readonly cx: number;
  readonly cy: number;
}

/**
 * The mapping for a picture `width` × `height` px: the figure `heightPct` % of its height, centred
 * on `center` (the picture's middle when not given).
 */
export function figureMapping(width: number, height: number, heightPct: number, center?: { readonly x: number; readonly y: number }): FigureMapping {
  return {
    scale: (height * heightPct) / 100 / SOLE,
    cx: center?.x ?? width / 2,
    cy: center?.y ?? height / 2,
  };
}

/** A head-unit point in pixels. */
export function toPixels(m: FigureMapping, p: { readonly x: number; readonly y: number }): { x: number; y: number } {
  return { x: m.cx + p.x * m.scale, y: m.cy + (p.y - SOLE / 2) * m.scale };
}

/** The landmarks in pixels, by the same mapping the lines use. */
export function landmarkPixels(landmarks: FigureGeometry["landmarks"], m: FigureMapping): Record<string, { x: number; y: number }> {
  const out: Record<string, { x: number; y: number }> = {};
  for (const [name, p] of Object.entries(landmarks)) out[name] = toPixels(m, p);
  return out;
}

/** Draws `geo` in `color` ("#rrggbb") into a clear picture `width` × `height`. */
export function renderFigure(geo: FigureGeometry, m: FigureMapping, width: number, height: number, color: string): Raster {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2D canvas");
  // the line is the figure's height / 500, at least 2 px; the guides are thinner and paler
  const line = Math.max(2, (SOLE * m.scale) / 500);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = color;
  for (const path of geo.paths) {
    const pts = path.points.map((p) => toPixels(m, p));
    if (pts.length < 2) continue;
    const guide = path.kind === "guide";
    ctx.globalAlpha = guide ? 0.45 : 1;
    ctx.lineWidth = guide ? Math.max(1, line * 0.6) : line;
    ctx.setLineDash(guide ? [line * 4, line * 3] : []);
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    if (path.closed) ctx.closePath();
    ctx.stroke();
  }
  const data = ctx.getImageData(0, 0, width, height);
  return { width, height, data: data.data };
}
