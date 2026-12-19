// The Frame tool's maths, pure so frameMath.check.ts covers it: what a frame's shape holds (a
// rectangle or an ellipse), where a point falls in one, how a picture is scaled to fill a frame
// (cover, centred, proportions kept) and the clip that leaves only the shape's pixels.

import type { BBox, Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { u8 } from "./adjust/color.ts";
import { matApply, type Mat3 } from "./perspectiveMath.ts";
import { wasm } from "./wasm.ts";
import type { Raster } from "./types.ts";

/** The two shapes a frame can be. */
export type FrameShape = "rect" | "ellipse";
export const FRAME_SHAPES: readonly FrameShape[] = ["rect", "ellipse"];

/** True when drawing point `p` is inside a frame of `shape` over `box`. */
export function pointInFrame(shape: FrameShape, box: BBox, p: Pt): boolean {
  if (p.x < box.x0 || p.x > box.x1 || p.y < box.y0 || p.y > box.y1) return false;
  if (shape === "rect") return true;
  const rx = (box.x1 - box.x0) / 2;
  const ry = (box.y1 - box.y0) / 2;
  const nx = (p.x - (box.x0 + rx)) / rx;
  const ny = (p.y - (box.y0 + ry)) / ry;
  return nx * nx + ny * ny <= 1;
}

/**
 * The matrix taking a pixel of a `fw` × `fh` frame to a pixel of a `pw` × `ph` picture when the
 * picture covers the frame: scaled up until both sides are covered, kept in proportion, centred.
 */
export function coverMatrix(pw: number, ph: number, fw: number, fh: number): Mat3 {
  const s = Math.max(fw / pw, fh / ph);
  // the picture's pixel (x, y) lands at (s·x + dx, s·y + dy) in the frame
  const dx = (fw - pw * s) / 2;
  const dy = (fh - ph * s) / 2;
  return [1 / s, 0, -dx / s, 0, 1 / s, -dy / s, 0, 0, 1];
}

/**
 * How much of frame pixel (x, y) the shape covers, 0 to 1: the whole rectangle, or the ellipse
 * inscribed in it, with its edge softened over about a pixel.
 */
export function shapeCoverage(shape: FrameShape, fw: number, fh: number, x: number, y: number): number {
  if (shape === "rect") return 1;
  const rx = fw / 2;
  const ry = fh / 2;
  const nx = (x + 0.5 - rx) / rx;
  const ny = (y + 0.5 - ry) / ry;
  const radius = Math.sqrt(nx * nx + ny * ny);
  // the distance from the edge in pixels, about: negative inside
  const inside = (1 - radius) * Math.min(rx, ry);
  return Math.min(1, Math.max(0, inside + 0.5));
}

/** Clips `r` to the shape: each pixel's alpha is multiplied by the shape's coverage there. */
export function clipToShape(r: Raster, shape: FrameShape): Raster {
  if (shape === "rect") return r;
  // one call to the module for the whole picture (rust/src/frame.rs, op 1601), for the ellipse
  if (shape === "ellipse" && Number.isInteger(r.width) && r.width >= 0 && Number.isInteger(r.height) && r.height >= 0 && r.data.length === r.width * r.height * 4) {
    const bytes = wasm.call(1601, [u8(r.data), r.width, r.height]);
    if (bytes !== NO_WASM) {
      const out = { width: r.width, height: r.height, data: new Uint8ClampedArray(r.width * r.height * 4) };
      out.data.set(bytes as Uint8Array);
      return out;
    }
  }
  return clipToShapeTs(r, shape);
}

/** clipToShape's TypeScript body. */
export function clipToShapeTs(r: Raster, shape: FrameShape): Raster {
  if (shape === "rect") return r;
  const data = new Uint8ClampedArray(r.data);
  for (let y = 0; y < r.height; y++) {
    for (let x = 0; x < r.width; x++) {
      const i = (y * r.width + x) * 4;
      data[i + 3] = Math.round(data[i + 3] * shapeCoverage(shape, r.width, r.height, x, y));
    }
  }
  return { width: r.width, height: r.height, data };
}

/** The point a matrix maps (x, y) to, for callers that only need the coordinates. */
export function mapPoint(m: Mat3, x: number, y: number): Pt {
  return matApply(m, x, y);
}
