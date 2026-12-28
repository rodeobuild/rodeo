// Where viewports go on a sheet's page, and the scale they're drawn at. Pure: no DOM, no session.
// Used by Create Multiple Viewports (multipleViewports.ts, which picks the largest usual scale the
// set fits at), and by the placing of a new viewport (sectionViewport.ts nextSpot), which takes the
// first free spot on the page once the spot right of what's there runs off it.
// Checked by sheetFit.check.ts.

import type { BBox, Pt } from "@rodeo.build/vwx";

/** the usual drawing scales, 1:n, metric */
export const METRIC_SCALES: readonly number[] = [1, 2, 5, 10, 20, 25, 50, 75, 100, 125, 150, 200, 250, 500, 1000, 2500, 5000];
/** the usual architectural scales, 1:n, for a drawing in feet and inches (1" = 1'-0" is 1:12, 1/8" = 1'-0" is 1:96, …) */
export const IMPERIAL_SCALES: readonly number[] = [4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 384];

/** the scales to try for a drawing: metric, plus the architectural ones when it is in feet and inches; ascending (the largest drawing first) */
export function usualScales(feetAndInches: boolean): number[] {
  const all = feetAndInches ? [...METRIC_SCALES, ...IMPERIAL_SCALES] : [...METRIC_SCALES];
  return [...new Set(all)].sort((a, b) => a - b);
}

/**
 * The largest drawing (smallest 1:n) in `scales` that `fits` accepts, where a bigger n is never a
 * bigger drawing. `fits` is true for every n from some point up, so the first that fits is it.
 * Null when none fits.
 */
export function largestFittingScale(scales: readonly number[], fits: (n: number) => boolean): number | null {
  const sorted = [...scales].sort((a, b) => a - b);
  for (const n of sorted) if (fits(n)) return n;
  return null;
}

/** A paper size, mm, centred on the sheet's origin. */
export interface PaperSize {
  readonly width: number;
  readonly height: number;
}

/** Whether a rectangle centred at `c` with half sizes fits the paper centred at the origin. */
export function fitsPaper(c: Pt, halfW: number, halfH: number, paper: PaperSize): boolean {
  return Math.abs(c.x) + halfW <= paper.width / 2 + 1e-6 && Math.abs(c.y) + halfH <= paper.height / 2 + 1e-6;
}

/** The parse of a typed scale: "50" or "1:50" to 50, anything else (blank included) to null, so the scale is found to fit. */
export function typedScale(text: string): number | null {
  const m = /^\s*(?:1\s*:\s*)?(\d+(?:\.\d+)?)\s*$/.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 ? n : null;
}

/** How much of the page's width and height something that isn't a viewport spans to be a border or title block round it. */
const BORDER_SPAN = 0.7;
/** How far inside a border's edge its line, or the page's own margin, keeps a viewport, mm. */
const BORDER_MM = 10;

/**
 * Where a new viewport of these half sizes goes among what a sheet `held`: right of it all with the tops level, else the
 * first free spot on the page, else right of it all even so. The page's middle when it holds nothing but its border.
 */
export function spotOnSheet(paper: PaperSize, held: readonly { readonly box: BBox; readonly viewport: boolean }[], halfW: number, halfH: number, gap: number): Pt {
  const border = (b: BBox): boolean => b.x1 - b.x0 >= BORDER_SPAN * paper.width && b.y1 - b.y0 >= BORDER_SPAN * paper.height;
  const boxes = held.filter((h) => h.viewport || !border(h.box)).map((h) => h.box);
  if (!boxes.length) return { x: 0, y: 0 };
  const inside = boxes.length < held.length ? { width: paper.width - 2 * BORDER_MM, height: paper.height - 2 * BORDER_MM } : paper;
  const x1 = boxes.reduce((x, b) => Math.max(x, b.x1), -Infinity);
  const y1 = boxes.reduce((y, b) => Math.max(y, b.y1), -Infinity);
  const right = { x: x1 + gap + halfW, y: y1 - halfH };
  return firstFreeSpot(inside, boxes, halfW, halfH, gap, right) ?? right;
}

/** Whether two rectangles overlap once `a` is grown by `gap` on every side. */
function overlapsWithGap(a: BBox, b: BBox, gap: number): boolean {
  return a.x0 - gap < b.x1 && b.x0 < a.x1 + gap && a.y0 - gap < b.y1 && b.y0 < a.y1 + gap;
}

/**
 * The first centre, from the top left of the paper, where a box of these half sizes fits on the
 * paper and is `gap` clear of every box in `occupied`; `prefer` is tried first. Null when the
 * paper has no room left. Steps of `step` mm (default: the gap, at least 1 mm).
 */
export function firstFreeSpot(paper: PaperSize, occupied: readonly BBox[], halfW: number, halfH: number, gap: number, prefer: Pt, step?: number): Pt | null {
  const clear = (c: Pt): boolean => {
    if (!fitsPaper(c, halfW, halfH, paper)) return false;
    const box: BBox = { x0: c.x - halfW, y0: c.y - halfH, x1: c.x + halfW, y1: c.y + halfH };
    return !occupied.some((o) => overlapsWithGap(box, o, gap));
  };
  if (clear(prefer)) return prefer;
  const s = Math.max(1, step ?? gap);
  const left = -paper.width / 2 + halfW;
  const right = paper.width / 2 - halfW;
  const top = paper.height / 2 - halfH;
  const bottom = -paper.height / 2 + halfH;
  for (let y = top; y >= bottom - 1e-6; y -= s)
    for (let x = left; x <= right + 1e-6; x += s) {
      const c = { x, y };
      if (clear(c)) return c;
    }
  return null;
}
