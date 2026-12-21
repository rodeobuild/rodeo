// Geometries converted point by point, every point of every geometry in one batch: the shapefile export's unit scale and
// its eastings and northings for a geo export (the editor's shapefileExport.ts hands the batch to scaleXy or to site's
// eastNorthMany). A geometry is rebuilt with the same shape, its points in the same order.

import type { Pt } from "@rodeo.build/vwx";
import type { ShapeGeometry } from "./read.ts";
import { scaleXy } from "./scale.ts";

/** A geometry with every point put through `f`. */
export function mapped(g: ShapeGeometry, f: (p: Pt) => Pt): ShapeGeometry {
  if (g.kind === "point") return { kind: "point", points: g.points.map(f) };
  if (g.kind === "line") return { kind: "line", parts: g.parts.map((p) => p.map(f)) };
  return { kind: "polygon", polygons: g.polygons.map((p) => ({ outer: p.outer.map(f), holes: p.holes.map((r) => r.map(f)) })) };
}

/** Points from millimetres to the unit: every coordinate in one call to shapefile.wasm (scaleXy). */
export function scaledPts(pts: readonly Pt[], mm: number): Pt[] {
  const xy = new Float64Array(2 * pts.length);
  pts.forEach((p, i) => {
    xy[2 * i] = p.x;
    xy[2 * i + 1] = p.y;
  });
  const out = scaleXy(xy, mm);
  return pts.map((_, i) => ({ x: out[2 * i]!, y: out[2 * i + 1]! }));
}

/**
 * Many geometries converted in one go: every point of every geometry (in mapped's order) goes through `convert` as one
 * batch, and each geometry is rebuilt from the answers in that same order.
 */
export function convertAll(gs: readonly ShapeGeometry[], convert: (pts: Pt[]) => Pt[]): ShapeGeometry[] {
  const pts: Pt[] = [];
  for (const g of gs) mapped(g, (p) => (pts.push(p), p));
  const out = convert(pts);
  let i = 0;
  return gs.map((g) => mapped(g, () => out[i++]!));
}
