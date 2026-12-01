// The Crop tool's geometry, in drawing units (y up): its eight handles and what a drag does to the
// crop box (resize a side or corner, move the box, draw a new one), with an aspect ratio kept when
// one is chosen. Pure, so cropMath.check.ts covers it; the tool (cropTool.ts) draws and commits.

import type { BBox, Pt } from "../../core/index.ts";

/** The eight handles: corners and the middle of each side. */
export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

/** The ratios the Crop tool's Ratio choice offers, as width over height (null: free). */
export const RATIO_IDS = ["free", "original", "1x1", "4x5", "5x7", "2x3", "16x9"] as const;
export type RatioId = (typeof RATIO_IDS)[number];

/** The width-over-height a ratio choice means; `canvasW`/`canvasH` (pixels) give Original Ratio. */
export function ratioOf(id: RatioId, canvasW: number, canvasH: number): number | null {
  switch (id) {
    case "free":
      return null;
    case "original":
      return canvasH > 0 ? canvasW / canvasH : null;
    case "1x1":
      return 1;
    case "4x5":
      return 4 / 5;
    case "5x7":
      return 5 / 7;
    case "2x3":
      return 2 / 3;
    case "16x9":
      return 16 / 9;
  }
}

/** Where each handle sits on a box, in drawing units. */
export function handlePoints(b: BBox): { readonly id: Handle; readonly x: number; readonly y: number }[] {
  const mx = (b.x0 + b.x1) / 2;
  const my = (b.y0 + b.y1) / 2;
  return [
    { id: "nw", x: b.x0, y: b.y1 },
    { id: "n", x: mx, y: b.y1 },
    { id: "ne", x: b.x1, y: b.y1 },
    { id: "e", x: b.x1, y: my },
    { id: "se", x: b.x1, y: b.y0 },
    { id: "s", x: mx, y: b.y0 },
    { id: "sw", x: b.x0, y: b.y0 },
    { id: "w", x: b.x0, y: my },
  ];
}

/** The handle under `p` (within `tol` drawing units), else "move" inside the box, else null. */
export function handleAt(b: BBox, p: Pt, tol: number): Handle | "move" | null {
  let best: Handle | null = null;
  let bestD = Infinity;
  for (const h of handlePoints(b)) {
    const d = Math.max(Math.abs(h.x - p.x), Math.abs(h.y - p.y));
    if (d <= tol && d < bestD) {
      best = h.id;
      bestD = d;
    }
  }
  if (best) return best;
  return p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1 ? "move" : null;
}

/** A box from two corners, in either order. */
export function boxOf(a: Pt, c: Pt): BBox {
  return { x0: Math.min(a.x, c.x), x1: Math.max(a.x, c.x), y0: Math.min(a.y, c.y), y1: Math.max(a.y, c.y) };
}

/** A box with the aspect `r` (width over height) whose corner `anchor` stays and which reaches toward `p`. */
function ratioCorner(anchor: Pt, p: Pt, r: number): BBox {
  const dx = p.x - anchor.x;
  const dy = p.y - anchor.y;
  const sx = dx < 0 ? -1 : 1;
  const sy = dy < 0 ? -1 : 1;
  let w = Math.abs(dx);
  let h = Math.abs(dy);
  if (w / r > h) h = w / r;
  else w = h * r;
  return boxOf(anchor, { x: anchor.x + sx * w, y: anchor.y + sy * h });
}

/** A new box dragged out from `a` to `p`, with the aspect `ratio` when one is given. */
export function drawBox(a: Pt, p: Pt, ratio: number | null): BBox {
  return ratio ? ratioCorner(a, p, ratio) : boxOf(a, p);
}

/**
 * The box after dragging `handle` to `p`. A corner moves with the box's opposite corner fixed, a side
 * with the opposite side fixed; `ratio` (width over height) keeps the aspect, the corner or side
 * following the pointer and the other side set to match. Dragging past the anchor turns the box over.
 */
export function resizeBox(b: BBox, handle: Handle, p: Pt, ratio: number | null): BBox {
  const mx = (b.x0 + b.x1) / 2;
  const my = (b.y0 + b.y1) / 2;
  const corner = handle.length === 2;
  if (corner) {
    const anchor: Pt = {
      x: handle.includes("w") ? b.x1 : b.x0,
      y: handle.includes("n") ? b.y0 : b.y1,
    };
    if (ratio) return ratioCorner(anchor, p, ratio);
    return boxOf(anchor, p);
  }
  if (handle === "e" || handle === "w") {
    const anchorX = handle === "e" ? b.x0 : b.x1;
    if (ratio) {
      const w = Math.abs(p.x - anchorX);
      const h = w / ratio;
      return { x0: Math.min(anchorX, p.x), x1: Math.max(anchorX, p.x), y0: my - h / 2, y1: my + h / 2 };
    }
    return { x0: Math.min(anchorX, p.x), x1: Math.max(anchorX, p.x), y0: b.y0, y1: b.y1 };
  }
  const anchorY = handle === "n" ? b.y0 : b.y1;
  if (ratio) {
    const h = Math.abs(p.y - anchorY);
    const w = h * ratio;
    return { x0: mx - w / 2, x1: mx + w / 2, y0: Math.min(anchorY, p.y), y1: Math.max(anchorY, p.y) };
  }
  return { x0: b.x0, x1: b.x1, y0: Math.min(anchorY, p.y), y1: Math.max(anchorY, p.y) };
}

/** A box moved by (dx, dy). */
export function moveBox(b: BBox, dx: number, dy: number): BBox {
  return { x0: b.x0 + dx, x1: b.x1 + dx, y0: b.y0 + dy, y1: b.y1 + dy };
}

/** A box given the aspect `r` (width over height) keeping its top-left corner and its width. */
export function fitRatio(b: BBox, r: number): BBox {
  const w = b.x1 - b.x0;
  return { x0: b.x0, x1: b.x1, y1: b.y1, y0: b.y1 - w / r };
}
