// Where a drawing's shapes are: a layer by its id, a point on an arc, a shape's bounds (an arc's round the part it
// draws), what of it a viewport's crop shows, and the union of boxes. The 2D writers (SVG, PDF, DXF, Rhino) share them.

import { arcBounds } from "./geometry.ts";
import type { BBox, LayerInfo, Pt, Shape } from "./types.ts";

/** Layer by stable id; throws for an unknown id. */
export function findLayer(layers: LayerInfo[], id: string): LayerInfo {
  const layer = layers.find((l) => l.id === id);
  if (!layer) throw new Error(`unknown layer id: ${id}`);
  return layer;
}

/** Point on an axis-aligned ellipse; angle in degrees, counter-clockwise from +x. */
export function arcPoint(c: Pt, rx: number, ry: number, deg: number): Pt {
  const a = (deg * Math.PI) / 180;
  return { x: c.x + rx * Math.cos(a), y: c.y + ry * Math.sin(a) };
}

/** Bounds of a shape in document coordinates, or null when it has no geometry. An arc's are round the part it draws, not its whole ellipse. */
export function shapeBounds(s: Shape): BBox | null {
  // a whole circle or ellipse keeps the box its record has
  const arc = s.kind === "arc" && (!s.bbox || Math.abs(s.sweepAngle ?? 360) < 360) ? arcBounds(s) : null;
  if (arc) return arc;
  if (s.bbox) return s.bbox;
  return unionBounds(s.points.map((p) => ({ x0: p.x, y0: p.y, x1: p.x, y1: p.y })));
}

/** Bounds of what a shape shows: its bounds cropped to the viewport box it sits in, or null when nothing shows. */
export function shownBounds(s: Shape, clip: BBox | undefined): BBox | null {
  const b = shapeBounds(s);
  if (!b || !clip) return b;
  const x0 = Math.max(b.x0, clip.x0);
  const y0 = Math.max(b.y0, clip.y0);
  const x1 = Math.min(b.x1, clip.x1);
  const y1 = Math.min(b.y1, clip.y1);
  return x0 <= x1 && y0 <= y1 ? { x0, y0, x1, y1 } : null;
}

/** Union of boxes, or null when there are none. */
export function unionBounds(boxes: BBox[]): BBox | null {
  if (boxes.length === 0) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const b of boxes) {
    x0 = Math.min(x0, b.x0);
    y0 = Math.min(y0, b.y0);
    x1 = Math.max(x1, b.x1);
    y1 = Math.max(y1, b.y1);
  }
  return { x0, y0, x1, y1 };
}
