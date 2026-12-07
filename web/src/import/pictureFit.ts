// Where a picture (a DXF or DWG IMAGE, an SVG <image>) goes on a drawing, from its corners and clip: shared by
// the app's import (app/dxfImport.ts) and the converter's placer (convert/place.ts).

import type { Pt } from "../core/types.ts";

/** Where an IMAGE's picture goes on the drawing and which part of the picture shows there. */
export interface PictureFit {
  /** the part of the drawing the picture covers: its rectangle, cut to its clip */
  show: { x0: number; y0: number; x1: number; y1: number };
  /** the part of the picture that shows, as fractions across from its left and down from its top */
  part: { left: number; top: number; right: number; bottom: number };
  /** its rows run towards -x, or its columns towards -y: the picture is mirrored that way */
  flipX: boolean;
  flipY: boolean;
  /** its clip isn't a rectangle along the axes, so the picture is placed whole */
  wholeForClip: boolean;
}

/**
 * How an IMAGE's picture is placed from its corners (pixel (0, 0) first, then along its rows, then the far
 * corner, then along its columns) and its clip: "turned" when its rows don't run along x or its columns along
 * y (Rodeo's image is square to the axes), "clipped away" when its clip leaves none of it.
 */
export function pictureFit(corners: readonly Pt[], clip: readonly Pt[] | null): PictureFit | "turned" | "clipped away" {
  const [c0, c1, , c3] = corners;
  const u = { x: c1.x - c0.x, y: c1.y - c0.y };
  const v = { x: c3.x - c0.x, y: c3.y - c0.y };
  const tol = 1e-6 * Math.max(1, Math.hypot(u.x, u.y), Math.hypot(v.x, v.y));
  if (Math.abs(u.y) > tol || Math.abs(v.x) > tol || Math.abs(u.x) <= tol || Math.abs(v.y) <= tol) return "turned";
  const box = axisBox(corners);
  if (!box) return "turned";
  const flipX = u.x < 0;
  const flipY = v.y < 0;
  let show = box;
  let wholeForClip = false;
  if (clip) {
    const cb = clip.length === 4 ? axisBox(clip) : null;
    if (!cb) wholeForClip = true;
    else {
      show = { x0: Math.max(box.x0, cb.x0), y0: Math.max(box.y0, cb.y0), x1: Math.min(box.x1, cb.x1), y1: Math.min(box.y1, cb.y1) };
      if (!(show.x1 - show.x0 > tol && show.y1 - show.y0 > tol)) return "clipped away";
    }
  }
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  // across from the picture's left, down from its top: its top row is at the far end of its columns
  const fx = (x: number): number => (flipX ? box.x1 - x : x - box.x0) / w;
  const fy = (y: number): number => (flipY ? y - box.y0 : box.y1 - y) / h;
  const part = {
    left: Math.min(fx(show.x0), fx(show.x1)),
    right: Math.max(fx(show.x0), fx(show.x1)),
    top: Math.min(fy(show.y0), fy(show.y1)),
    bottom: Math.max(fy(show.y0), fy(show.y1)),
  };
  return { show, part, flipX, flipY, wholeForClip };
}

/** The box of four corners when its sides run along the axes, else null (a turned picture). */
function axisBox(corners: readonly Pt[]): { x0: number; y0: number; x1: number; y1: number } | null {
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  const tol = 1e-6 * Math.max(1, x1 - x0, y1 - y0);
  const onEdge = corners.every((p) => (Math.abs(p.x - x0) <= tol || Math.abs(p.x - x1) <= tol) && (Math.abs(p.y - y0) <= tol || Math.abs(p.y - y1) <= tol));
  return onEdge && x1 - x0 > tol && y1 - y0 > tol ? { x0, y0, x1, y1 } : null;
}
