// Whole-number drawing: a corner placed by eye lands a round distance from the last one (or from the
// origin), so a wall drawn with the mouse is 3500 long rather than 3487.42. The step follows the
// zoom and is never more than a few pixels, so the shape stays under the pointer; zoomed in, it is
// finer. Pure, so a Node check can load it (roundPoint.check.ts); tools.ts says when it applies.

import type { Pt } from "@rodeo.build/vwx";

/** the most a step may span on the screen (CSS px): a corner is then at most half that from the pointer, along each axis */
const MOST_PX = 4;
const INCH = 25.4;
/** the steps lengths in feet and inches are drawn to, in inches */
const INCHES = [1 / 16, 1 / 8, 1 / 4, 1 / 2, 1, 2, 3, 6, 12, 24, 60, 120, 240, 600, 1200];

/** The step (mm) corners are drawn to at `scale` (CSS px per mm), in inches where the drawing is `imperial`; 0 when even the finest is too coarse. */
export function drawStep(scale: number, imperial: boolean): number {
  if (!(scale > 0)) return 0;
  const most = MOST_PX / scale;
  if (imperial) return (INCHES.filter((i) => i * INCH <= most).at(-1) ?? 0) * INCH;
  let step = 0;
  for (let exp = -2; exp <= 6; exp++) {
    for (const m of [1, 2, 5]) {
      const s = Number((m * 10 ** exp).toPrecision(12));
      if (s > most) return step;
      step = s;
    }
  }
  return step;
}

/** `p` moved so that it is a whole number of steps from `from` across and up. */
export function roundFrom(p: Pt, from: Pt, step: number): Pt {
  if (!(step > 0)) return p;
  const round = (v: number, o: number): number => o + Number((Math.round((v - o) / step) * step).toPrecision(12));
  return { x: round(p.x, from.x), y: round(p.y, from.y) };
}
