// Outlines of closed shapes and the area of several outlines together: the pure part of surfaces.ts, with no
// editor state, so the Node checks can load it (viewportCrop.ts uses it for a crop's outline).

import polygonClipping, { type MultiPolygon, type Pair, type Polygon } from "polygon-clipping";
import type { Pt, Shape } from "@rodeo.build/vwx";
import { ellipsePoints } from "./geom.ts";
import { arcRadii, isClosedShape } from "./shapes.ts";

/** Points per full turn when a circle or ellipse becomes an outline. */
const TURN_STEPS = 96;
/** Coordinates and cross products closer to zero than this are zero. */
const EPS = 1e-7;

// ---- outlines -------------------------------------------------------------------

/**
 * The outline of a closed shape as polygon points, without a repeated closing point. A full
 * circle or ellipse is sampled at TURN_STEPS points. Null for open shapes and for outlines
 * with fewer than three distinct points.
 */
export function closedOutline(shape: Shape): Pt[] | null {
  if (!isClosedShape(shape)) return null;
  let pts: Pt[];
  if (shape.kind === "arc") {
    const radii = arcRadii(shape);
    if (!radii || !shape.center) return null;
    // the sample at the end of the turn repeats the first one
    pts = ellipsePoints(shape.center, radii.rx, radii.ry, shape.startAngle ?? 0, 360, TURN_STEPS).slice(0, -1);
  } else {
    pts = shape.points;
  }
  const ring = dropRepeats(pts);
  return ring.length >= 3 ? ring : null;
}

function samePoint(a: Pt, b: Pt): boolean {
  return Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;
}

/** Copies of the points without repeats in a row, and without a last point that repeats the first. */
export function dropRepeats(pts: readonly Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || !samePoint(last, p)) out.push({ x: p.x, y: p.y });
  }
  while (out.length > 1 && samePoint(out[0], out[out.length - 1])) out.pop();
  return out;
}

// ---- booleans -------------------------------------------------------------------

export function region(outline: readonly Pt[]): Polygon {
  return [outline.map((p): Pair => [p.x, p.y])];
}

/** The area covered by any of the outlines. */
export function unionOf(outlines: readonly Pt[][]): MultiPolygon {
  if (outlines.length === 0) return [];
  const [first, ...rest] = outlines.map(region);
  return polygonClipping.union(first, ...rest);
}

/** The area covered by all of the outlines. */
export function intersectionOf(outlines: readonly Pt[][]): MultiPolygon {
  if (outlines.length === 0) return [];
  const [first, ...rest] = outlines.map(region);
  return polygonClipping.intersection(first, ...rest);
}
