// Where a picture (a DXF or DWG IMAGE, an SVG <image>) goes on a drawing, from its corners and clip: shared by
// the app's import (app/dxfImport.ts) and the converter's placer (convert/place.ts).
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

import type { Pt } from "./types.ts";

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
 * y (Rodeo's image is square to the axes), "clipped away" when its clip leaves none of it. An inverted clip
 * (`inverted`: clip mode 1, "inside mode", which hides the part inside the boundary) is a picture with a hole,
 * so it is never cut to a rectangle: it is `wholeForClip`, and `show` is the whole picture's box.
 */
export function pictureFit(corners: readonly Pt[], clip: readonly Pt[] | null, inverted = false): PictureFit | "turned" | "clipped away" {
  const out = wasm.call(1270, [corners, clip, inverted]);
  return out === NO_WASM ? pictureFitTs(corners, clip, inverted) : (out as PictureFit | "turned" | "clipped away");
}

export function pictureFitTs(corners: readonly Pt[], clip: readonly Pt[] | null, inverted = false): PictureFit | "turned" | "clipped away" {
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
    if (inverted || !cb) wholeForClip = true;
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

/** A rectangle in drawing units: its low and high x and y. */
export interface PictureBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Most pixels a redrawn picture's canvas may have on a side (a larger one is scaled down to fit). */
export const CANVAS_MAX_SIDE = 4096;
/** Most pixels a redrawn picture's canvas may have in all (about 4096 by 4096); a larger one is scaled down. */
export const CANVAS_MAX_PIXELS = 16_000_000;

/**
 * A picture redrawn on a canvas: for one that is turned, or whose clip isn't an axis rectangle, since the image object
 * can only be square to the axes and placed whole or cut to a rectangle. The canvas covers `show`, the drawing rectangle
 * the picture is placed as; canvas pixels run from its top-left, y down, and `perUnit` gives how many of them go to
 * a drawing unit across and up.
 */
export interface PictureCanvas {
  /** the placed rectangle: the axis box of the picture's corners, cut to the box of its clip */
  show: PictureBox;
  /** the canvas size in pixels */
  width: number;
  height: number;
  /** canvas pixels per drawing unit across (x) and up (y) */
  perUnit: { x: number; y: number };
  /**
   * the picture's pixels to the canvas's, as CanvasRenderingContext2D.setTransform takes them: a picture pixel
   * (px, py), counted from its top-left, lands at (a·px + c·py + e, b·px + d·py + f)
   */
  affine: [number, number, number, number, number, number];
  /** the clip polygon in canvas pixels, or null when there is no clip */
  clip: Pt[] | null;
  /** true for an inverted clip: the picture shows outside the clip polygon and is hidden inside it */
  inverted: boolean;
  /** canvas pixels per picture pixel along the denser of the picture's two directions: 1 when the canvas keeps the picture's density, less when it was capped */
  scale: number;
  /** true when the canvas was scaled down to the size caps */
  capped: boolean;
}

/** True when a picture has to be redrawn on a canvas: it is turned, or its clip isn't an axis rectangle. */
export function needsCanvas(corners: readonly Pt[], clip: readonly Pt[] | null, inverted = false): boolean {
  const out = wasm.call(1271, [corners, clip, inverted]);
  return out === NO_WASM ? needsCanvasTs(corners, clip, inverted) : (out as boolean);
}

export function needsCanvasTs(corners: readonly Pt[], clip: readonly Pt[] | null, inverted = false): boolean {
  const fit = pictureFit(corners, clip, inverted);
  return fit === "turned" || (typeof fit === "object" && fit.wholeForClip);
}

/**
 * The opacity a picture is drawn at for an IMAGE's fade (group 283, 0 to 100): 100 less the fade, as an underlay's
 * opacity is (underlayFrame.ts `fadeOpacity`). Over the paper this is the picture mixed toward the background. The
 * picture's pixels are kept as they are: the image object is given this opacity (its "Photoshop Layer" record, as a
 * see-through PDF picture is), so it can be changed after.
 */
export function pictureOpacity(fade: number): number {
  const out = wasm.call(1272, [fade]);
  return out === NO_WASM ? pictureOpacityTs(fade) : (out as number);
}

export function pictureOpacityTs(fade: number): number {
  return Math.max(0, Math.min(100, 100 - fade)) / 100;
}

/**
 * The rectangle a picture is placed as when it is redrawn on a canvas: the axis box of its corners, cut to the box of
 * its clip. "clipped away" when the clip and the picture don't overlap, or leave a sliver with no width or height.
 */
export function pictureShow(corners: readonly Pt[], clip: readonly Pt[] | null, inverted = false): PictureBox | "clipped away" {
  const box = boundsOf(corners);
  if (!clip) return box;
  if (inverted) {
    // a hole in the picture is no cut: the picture keeps its whole box, unless its corners all lie inside the boundary
    // (the hole covers it), which is taken as clipped away; an edge that crosses the box between its corners is not
    // looked for, so such a picture is placed whole with the hole drawn through it
    const cornerPts = [{ x: box.x0, y: box.y0 }, { x: box.x1, y: box.y0 }, { x: box.x1, y: box.y1 }, { x: box.x0, y: box.y1 }];
    return cornerPts.every((p) => insideEvenOdd(p, clip)) ? "clipped away" : box;
  }
  if (!polygonsOverlap(corners, clip)) return "clipped away";
  const cb = boundsOf(clip);
  const show = { x0: Math.max(box.x0, cb.x0), y0: Math.max(box.y0, cb.y0), x1: Math.min(box.x1, cb.x1), y1: Math.min(box.y1, cb.y1) };
  const tol = 1e-9 * Math.max(1, box.x1 - box.x0, box.y1 - box.y0);
  if (!(show.x1 - show.x0 > tol && show.y1 - show.y0 > tol)) return "clipped away";
  return show;
}

/**
 * The canvas a picture is redrawn on, from its corners, its clip and its size in pixels (`pixelsWide` by
 * `pixelsHigh`, the picture's own grid). The corners are as the reader gives them: corner 0 is the picture's
 * bottom-left, corner 1 its bottom-right (along its rows), corner 2 the far corner and corner 3 its top-left (up
 * its columns). So the picture's pixel corners (0, 0), (W, 0), (W, H) and (0, H), top-left first, land on corners
 * 3, 2, 1 and 0. A mirrored picture has a negative determinant, and its affine flips it the same way.
 *
 * The canvas has one pixel per picture pixel in the denser direction, so the picture is neither blurred nor
 * drawn larger than it needs, and is scaled down when it would pass `maxSide` on a side or `maxPixels` in all.
 * "clipped away" when the clip leaves nothing; null when the picture has no size or its corners give no area.
 */
export function pictureCanvas(
  corners: readonly Pt[],
  clip: readonly Pt[] | null,
  pixelsWide: number,
  pixelsHigh: number,
  maxSide = CANVAS_MAX_SIDE,
  maxPixels = CANVAS_MAX_PIXELS,
  inverted = false,
): PictureCanvas | "clipped away" | null {
  if (!(pixelsWide >= 1 && pixelsHigh >= 1)) return null;
  const show = pictureShow(corners, clip, inverted);
  if (show === "clipped away") return show;
  const [c0, c1, , c3] = corners;
  const U = { x: c1.x - c0.x, y: c1.y - c0.y };
  const V = { x: c3.x - c0.x, y: c3.y - c0.y };
  const lu = Math.hypot(U.x, U.y);
  const lv = Math.hypot(V.x, V.y);
  if (!(lu > 0 && lv > 0)) return null;
  const w0 = show.x1 - show.x0;
  const h0 = show.y1 - show.y0;
  // picture pixels per drawing unit along its rows and along its columns; the canvas takes the denser of the two
  const dense = Math.max(pixelsWide / lu, pixelsHigh / lv);
  const f = Math.min(1, maxSide / (Math.max(w0, h0) * dense), Math.sqrt(maxPixels / (w0 * h0 * dense * dense)));
  const capped = f < 1;
  const k = dense * f;
  const width = Math.max(1, Math.round(w0 * k));
  const height = Math.max(1, Math.round(h0 * k));
  const sx = width / w0;
  const sy = height / h0;
  const W = pixelsWide;
  const H = pixelsHigh;
  const affine: [number, number, number, number, number, number] = [
    (sx * U.x) / W,
    (-sy * U.y) / W,
    (-sx * V.x) / H,
    (sy * V.y) / H,
    sx * (c0.x + V.x - show.x0),
    sy * (show.y1 - c0.y - V.y),
  ];
  const toCanvas = (p: Pt): Pt => ({ x: sx * (p.x - show.x0), y: sy * (show.y1 - p.y) });
  return {
    show,
    width,
    height,
    perUnit: { x: sx, y: sy },
    affine,
    clip: clip ? clip.map(toCanvas) : null,
    inverted,
    scale: f,
    capped,
  };
}

/** The low and high corners of the box round some points. */
function boundsOf(points: readonly Pt[]): PictureBox {
  return {
    x0: Math.min(...points.map((p) => p.x)),
    y0: Math.min(...points.map((p) => p.y)),
    x1: Math.max(...points.map((p) => p.x)),
    y1: Math.max(...points.map((p) => p.y)),
  };
}

/**
 * True when two polygons share some area. Two edges that cross properly, a vertex or an edge's middle inside the
 * other, or one's centre inside the other: that covers a clip inside the picture, a picture inside the clip, and
 * two that cross, with or without a corner in the other. Edges that only touch do not count.
 */
function polygonsOverlap(a: readonly Pt[], b: readonly Pt[]): boolean {
  const cross = (p: Pt, q: Pt, r: Pt): number => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  for (let i = 0; i < a.length; i++) {
    const p1 = a[i];
    const p2 = a[(i + 1) % a.length];
    for (let j = 0; j < b.length; j++) {
      const q1 = b[j];
      const q2 = b[(j + 1) % b.length];
      const d1 = cross(q1, q2, p1);
      const d2 = cross(q1, q2, p2);
      const d3 = cross(p1, p2, q1);
      const d4 = cross(p1, p2, q2);
      if (d1 * d2 < 0 && d3 * d4 < 0) return true;
    }
  }
  const probes = (poly: readonly Pt[]): Pt[] => {
    const out: Pt[] = [...poly];
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      out.push({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
    }
    const n = poly.length;
    out.push({ x: poly.reduce((s, p) => s + p.x, 0) / n, y: poly.reduce((s, p) => s + p.y, 0) / n });
    return out;
  };
  return probes(a).some((p) => insideEvenOdd(p, b)) || probes(b).some((p) => insideEvenOdd(p, a));
}

/** Even-odd containment of a point in a polygon (a point exactly on an edge may go either way). */
function insideEvenOdd(p: Pt, poly: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
