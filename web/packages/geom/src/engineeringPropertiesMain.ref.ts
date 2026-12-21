// Check-only: main's engineering properties section maths (polygonSection, ellipseSection, sectionOf), frozen from
// web/src/app/engineeringProperties.ts at HEAD (before the move to geom). The check compares geom.wasm and sectionProperties.ts
// with these. Never imported by the app.

import type { Pt, Shape } from "@rodeo.build/vwx";
import { ellipsePerimeter, pathLength } from "./dimensionLayout.ts";

/** Section properties in millimetres, moments about axes through the centroid. */
export interface Section {
  readonly area: number;
  readonly perimeter: number;
  readonly centroid: Pt;
  readonly ix: number;
  readonly iy: number;
  readonly ixy: number;
  /** how far the shape reaches from the centroid across x (for Sy) and across y (for Sx) */
  readonly reachX: number;
  readonly reachY: number;
}

/** A polygon's section properties by Green's theorem, its corners taken about the first so far drawings keep their precision. */
export function polygonSection(pts: readonly Pt[]): Section | null {
  if (pts.length < 3) return null;
  const o = pts[0];
  let a2 = 0;
  let cx = 0;
  let cy = 0;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (let i = 0; i < pts.length; i++) {
    const x0 = pts[i].x - o.x;
    const y0 = pts[i].y - o.y;
    const x1 = pts[(i + 1) % pts.length].x - o.x;
    const y1 = pts[(i + 1) % pts.length].y - o.y;
    const c = x0 * y1 - x1 * y0;
    a2 += c;
    cx += (x0 + x1) * c;
    cy += (y0 + y1) * c;
    yy += (y0 * y0 + y0 * y1 + y1 * y1) * c;
    xx += (x0 * x0 + x0 * x1 + x1 * x1) * c;
    xy += (x0 * y1 + 2 * x0 * y0 + 2 * x1 * y1 + x1 * y0) * c;
  }
  if (Math.abs(a2) < 1e-12) return null;
  // corners clockwise give every sum the other sign
  const s = Math.sign(a2);
  const area = Math.abs(a2) / 2;
  const gx = cx / (3 * a2);
  const gy = cy / (3 * a2);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x - o.x);
    maxX = Math.max(maxX, p.x - o.x);
    minY = Math.min(minY, p.y - o.y);
    maxY = Math.max(maxY, p.y - o.y);
  }
  return {
    area,
    perimeter: pathLength(pts, true),
    centroid: { x: o.x + gx, y: o.y + gy },
    ix: (s * yy) / 12 - area * gy * gy,
    iy: (s * xx) / 12 - area * gx * gx,
    ixy: (s * xy) / 24 - area * gx * gy,
    reachX: Math.max(maxX - gx, gx - minX),
    reachY: Math.max(maxY - gy, gy - minY),
  };
}

/** An ellipse's (or circle's) section properties, exactly. */
export function ellipseSection(center: Pt, rx: number, ry: number): Section {
  return {
    area: Math.PI * rx * ry,
    perimeter: ellipsePerimeter(rx, ry),
    centroid: center,
    ix: (Math.PI * rx * ry ** 3) / 4,
    iy: (Math.PI * rx ** 3 * ry) / 4,
    ixy: 0,
    reachX: rx,
    reachY: ry,
  };
}

/** The section of a closed 2D shape, or null for one with no area to measure. */
export function sectionOf(shape: Shape): Section | null {
  if (shape.kind === "arc") {
    const { center, rx } = shape;
    const ry = shape.ry ?? rx;
    if (!center || !rx || !ry || Math.abs(shape.sweepAngle ?? 360) < 360) return null;
    return ellipseSection(center, rx, ry);
  }
  if (shape.kind === "rect" || ((shape.kind === "polygon" || shape.kind === "polyline") && shape.closed)) return polygonSection(shape.points);
  return null;
}

