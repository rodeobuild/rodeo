// The Paint tool's stroke geometry: the dabs along a drag, spaced by the tip, with the distance left
// over carried from one move to the next; the 45-degree constraint of a Shift-drag. Pure.

import type { PaintMode, StrokeCtx } from "./mode.ts";

/**
 * Calls `at` each `step` px along the straight line from (x0, y0) to (x1, y1), the first `ahead` px
 * from (x0, y0). Returns the distance from (x1, y1) to the next call's point, for the next segment.
 */
export function walkLine(x0: number, y0: number, x1: number, y1: number, ahead: number, step: number, at: (x: number, y: number) => void): number {
  const len = Math.hypot(x1 - x0, y1 - y0);
  if (len <= 0) return ahead;
  const ux = (x1 - x0) / len;
  const uy = (y1 - y0) / len;
  let d = ahead;
  while (d <= len) {
    at(x0 + ux * d, y0 + uy * d);
    d += step;
  }
  return d - len;
}

/** The point a Shift-drag from (sx, sy) to (x, y) ends at: the same distance, turned to the nearest 45 degrees. */
export function constrain45(sx: number, sy: number, x: number, y: number): { x: number; y: number } {
  const dx = x - sx;
  const dy = y - sy;
  const len = Math.hypot(dx, dy);
  if (len === 0) return { x: sx, y: sy };
  const q = Math.PI / 4;
  const a = Math.round(Math.atan2(dy, dx) / q) * q;
  return { x: sx + Math.cos(a) * len, y: sy + Math.sin(a) * len };
}

/** The distance between dabs, in pixels: `spacing` percent of the tip, at least a pixel. */
export function spacingPx(tip: number, spacing: number): number {
  return Math.max(1, (tip * spacing) / 100);
}

/** The dabs at pts (x, y pairs, in order) on a stroke mode: one call to its dabs when it has them, else its dab for each. */
export function dabAll(mode: PaintMode, ctx: StrokeCtx, pts: number[]): void {
  if (pts.length === 0) return;
  if (mode.dabs) {
    mode.dabs(ctx, pts);
    return;
  }
  for (let k = 0; k < pts.length; k += 2) mode.dab?.(ctx, pts[k], pts[k + 1], 1);
}
