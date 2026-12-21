// Check-only: main's freehand stroke maths (simplifyPath and strokeShape), frozen from web/src/app/tools/freehand.ts at HEAD (before
// the move to geom). The check compares geom.wasm and freehand.ts with these. Never imported by the app.

import type { NewShape, Pt } from "@rodeo.build/vwx";
import { dist, distToSegment } from "./geom.ts";

type Smoothing = "none" | "low" | "medium" | "high";

/** how far (CSS px) the simplified stroke may stray from the pointer path, for each smoothing */
const SIMPLIFY_PX: Readonly<Record<Smoothing, number>> = { none: 1.5, low: 3, medium: 6, high: 12 };

/** how close (CSS px) the end of a stroke must come to its start to close it */
const CLOSE_PX = 6;
/** pointer travel (CSS px) that counts as a drag rather than a click */
const CLICK_PX = 4;

/**
 * Ramer-Douglas-Peucker: drops the points that lie within `tolerance` (document
 * units) of the path through their neighbours. The first and last points are kept.
 */
export function simplifyPath(pts: readonly Pt[], tolerance: number): Pt[] {
  if (pts.length < 3) return pts.slice();
  const keep = new Array<boolean>(pts.length).fill(false);
  keep[0] = true;
  keep[pts.length - 1] = true;
  const spans: Array<[number, number]> = [[0, pts.length - 1]];
  for (let span = spans.pop(); span; span = spans.pop()) {
    const [i, j] = span;
    let worst = -1;
    let worstDist = tolerance;
    for (let k = i + 1; k < j; k++) {
      const d = distToSegment(pts[k], pts[i], pts[j]);
      if (d > worstDist) {
        worst = k;
        worstDist = d;
      }
    }
    if (worst >= 0) {
      keep[worst] = true;
      spans.push([i, worst], [worst, j]);
    }
  }
  return pts.filter((_, k) => keep[k]);
}

/**
 * The shape a stroke makes: an open polyline, or a closed polygon when the end
 * lands within CLOSE_PX of the start; smooth (its vertices bezier control points)
 * unless `smoothing` is none. Null when fewer than two points survive. `scale` is
 * CSS pixels per document unit.
 */
export function strokeShape(raw: readonly Pt[], scale: number, smoothing: Smoothing = "none"): NewShape | null {
  const pts = simplifyPath(raw, SIMPLIFY_PX[smoothing] / scale);
  const smooth = smoothing === "none" ? {} : { smooth: true };
  // a press that never travelled far enough is a click, not a stroke
  if (pts.length < 2 || pts.every((p) => dist(p, pts[0]) * scale <= CLICK_PX)) return null;
  // the repeated end point is dropped when closing; a polygon needs three vertices left
  if (pts.length >= 4 && dist(pts[0], pts[pts.length - 1]) * scale <= CLOSE_PX) {
    return { kind: "polyline", points: pts.slice(0, -1), closed: true, ...smooth };
  }
  return { kind: "polyline", points: pts, closed: false, ...smooth };
}
