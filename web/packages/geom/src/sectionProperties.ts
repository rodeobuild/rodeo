// The editor's engineering properties maths (src/app/engineeringProperties.ts): the section of one closed 2D object, a polygon
// (Green's theorem, its corners taken about the first) or an ellipse (exact), in millimetres, with the moments about the
// centroid, the perimeter and the reach from the centroid (for the section moduli). Pure: no DOM, no words. polygonSection
// and ellipseSection run in geom.wasm (module 27, ops 2702 and 2703, rust/src/engineering.rs) once the module is handed over,
// and in TypeScript (...Ts) until then; both give the same values to the bit. The dialog and the list's words stay in the editor.

import type { Pt, Shape } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { ellipsePerimeter, pathLengthTs } from "./dimensionLayout.ts";
import { wasm } from "./wasm.ts";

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

/** The nine numbers the module answers with, as a Section. */
function sectionOfNums(r: ArrayLike<number>): Section {
  return {
    area: r[0],
    perimeter: r[1],
    centroid: { x: r[2], y: r[3] },
    ix: r[4],
    iy: r[5],
    ixy: r[6],
    reachX: r[7],
    reachY: r[8],
  };
}

/** A polygon's section properties by Green's theorem, its corners taken about the first so far drawings keep their precision. */
// The fast lane's arrays (2026-12-21): the corners' x, y pairs in one kept array (made again only when the corner count changes),
// the nine numbers of the section in one kept array.
let SECTION_IN = new Float64Array(0);
const SECTION_OUT = new Float64Array(9);
export function polygonSection(pts: readonly Pt[]): Section | null {
  if (pts.length < 3) return null;
  const n = pts.length * 2;
  if (SECTION_IN.length !== n) SECTION_IN = new Float64Array(n);
  for (let i = 0; i < pts.length; i++) {
    SECTION_IN[2 * i] = pts[i]!.x;
    SECTION_IN[2 * i + 1] = pts[i]!.y;
  }
  const k = wasm.fastInto(2702, SECTION_IN, SECTION_OUT);
  if (k < 0) return polygonSectionTs(pts);
  return sectionOfNums(SECTION_OUT);
}

/** polygonSection's TypeScript body (the one that runs without geom.wasm). */
export function polygonSectionTs(pts: readonly Pt[]): Section | null {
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
    perimeter: pathLengthTs(pts, true),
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
  const out = wasm.call(2703, [center.x, center.y, rx, ry]);
  return out !== NO_WASM ? sectionOfNums(out as number[]) : ellipseSectionTs(center, rx, ry);
}

/** ellipseSection's TypeScript body (the one that runs without geom.wasm). */
export function ellipseSectionTs(center: Pt, rx: number, ry: number): Section {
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
