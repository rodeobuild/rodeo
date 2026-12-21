// Outlines of closed shapes and the area of several outlines together: the pure part of surfaces.ts, with no
// editor state, so the Node checks can load it (viewportCrop.ts uses it for a crop's outline).

import type { MultiPolygon, Pair, Polygon } from "polygon-clipping";
import { booleanRaw } from "@rodeo.build/geom/surfaceBooleans";
import type { Pt, Shape } from "@rodeo.build/vwx";
import { ellipsePoints } from "@rodeo.build/geom/geom";
import { arcRadii, isClosedShape } from "@rodeo.build/geom/appShapes";
import { dropRepeats } from "@rodeo.build/geom/outlinePoints";

/** Points per full turn when a circle or ellipse becomes an outline. */
const TURN_STEPS = 96;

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


// ---- booleans -------------------------------------------------------------------

export function region(outline: readonly Pt[]): Polygon {
  return [outline.map((p): Pair => [p.x, p.y])];
}

/** The area covered by any of the outlines. */
export function unionOf(outlines: readonly Pt[][]): MultiPolygon {
  return booleanRaw("union", outlines);
}

/** The area covered by all of the outlines. */
export function intersectionOf(outlines: readonly Pt[][]): MultiPolygon {
  return booleanRaw("intersection", outlines);
}
