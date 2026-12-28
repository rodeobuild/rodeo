// The Path2D side of a shape's derived data: its outline as a Path2D in world coordinates, its stroke, and the
// grips and snap points the shape's maths gives (shapes.ts). Built once per shape object and cached by scene.ts.
// Kept apart from shapes.ts, which has no canvas in it, so the maths can move into @rodeo.build/geom.

import type { BBox, Pt, Shape } from "@rodeo.build/vwx";
import { outlineCurves, pieceCubics } from "@rodeo.build/vwx/geometry";
import { degToRad } from "@rodeo.build/geom/geom";
import { arcRadii, bridgeEdges, edgesOf, handlesOf, isClosedShape, shapeBBox } from "@rodeo.build/geom/appShapes";

export interface Geom {
  /** the shape this geometry was built from (identity-checked by the cache) */
  readonly source: Shape;
  /** outline for line/rect/polygon/polyline/arc, what fills and selection use; null for text and images */
  readonly path: Path2D | null;
  /** the outline as drawn: `path` without the edges a polyline hides */
  readonly stroke: Path2D | null;
  readonly bbox: BBox | null;
  /** reshape grips in world coordinates (see reshape()) */
  readonly handles: readonly Pt[];
  /** polygon/polyline edge midpoints: dragging one inserts a vertex (see insertVertex()) */
  readonly edges: readonly Pt[];
}

function buildPath(shape: Shape): Path2D | null {
  if (shape.kind === "arc") {
    const c = shape.center;
    const r = arcRadii(shape);
    if (!c || !r) return null;
    const path = new Path2D();
    const sweep = shape.sweepAngle ?? 360;
    if (Math.abs(sweep) >= 360) {
      path.ellipse(c.x, c.y, r.rx, r.ry, 0, 0, Math.PI * 2, false);
    } else {
      const start = degToRad(shape.startAngle ?? 0);
      path.ellipse(c.x, c.y, r.rx, r.ry, 0, start, start + degToRad(sweep), sweep < 0);
    }
    return path;
  }
  if (shape.kind === "line" || shape.kind === "rect" || shape.kind === "polygon" || shape.kind === "polyline") {
    const pts = shape.points;
    if (pts.length < 2) return null;
    const path = new Path2D();
    const curves = outlineCurves(shape);
    if (curves) {
      let at = curves.from;
      path.moveTo(at.x, at.y);
      for (const piece of curves.pieces) {
        if (piece.quad) path.quadraticCurveTo(piece.quad.x, piece.quad.y, piece.to.x, piece.to.y);
        else if (piece.arc) for (const [a, b, e] of pieceCubics(at, piece)) path.bezierCurveTo(a.x, a.y, b.x, b.y, e.x, e.y);
        else path.lineTo(piece.to.x, piece.to.y);
        at = piece.to;
      }
      if (isClosedShape(shape)) path.closePath();
      return path;
    }
    path.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) path.lineTo(pts[i].x, pts[i].y);
    if (isClosedShape(shape)) path.closePath();
    return path;
  }
  return null;
}

/** The edges of a polyline that are not hidden, as separate runs. */
function visibleEdges(pts: readonly Pt[], hidden: readonly number[], closed: boolean): Path2D {
  const skip = new Set(hidden);
  const path = new Path2D();
  const n = pts.length;
  const segs = closed ? n : n - 1;
  let open = false;
  for (let i = 0; i < segs; i++) {
    if (skip.has(i)) {
      open = false;
      continue;
    }
    const b = pts[(i + 1) % n];
    if (!open) path.moveTo(pts[i].x, pts[i].y);
    path.lineTo(b.x, b.y);
    open = true;
  }
  return path;
}

export function buildGeom(shape: Shape): Geom {
  const bbox = shapeBBox(shape);
  const path = buildPath(shape);
  const bridges = shape.hidden ? null : bridgeEdges(shape);
  const stroke = shape.hidden ? visibleEdges(shape.points, shape.hidden, isClosedShape(shape)) : bridges ? visibleEdges(shape.points, bridges, true) : path;
  return { source: shape, path, stroke, bbox, handles: handlesOf(shape), edges: edgesOf(shape) };
}

