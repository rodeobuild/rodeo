// A linear Vectorworks dimension as an AutoCAD DIMENSION entity. AutoCAD draws a DIMENSION from its anonymous
// block (named *D1, *D2 ...), which holds the lines, arrowheads and text the dimension is drawn with, and keeps
// its definition points, its measurement and its type beside it, so the dimension can be edited, restyled and
// re-measured. This file lays out the DIMENSION's groups from a dimension's measured points, which the document
// gives (Model.dimensionOf, from core/vwxDimension.ts's linearDimensionFacts); dxf.ts writes the block and the
// entity. Angular and radial dimensions are not given points, so they go out as their lines and text.

import type { Pt } from "../core/types.ts";
import type { DimensionFacts } from "../core/vwxDimension.ts";
import { preciseNum } from "./dxfBlocks.ts";

export type { DimensionFacts };

/** Anything the DXF writer can ask for a dimension's facts: a document that gives them (null for one it does not read). */
export interface DimensionSource {
  dimensionOf(id: string): DimensionFacts | null;
}

/** The DIMENSION type bit (70, 32): the block is the dimension's own, as Vectorworks' dimensions are. */
const OWN_BLOCK = 32;

/** A DIMENSION's groups worked out from its facts: where its dimension line and text are, and what it measures. */
export interface DimensionLayout {
  /** the measured points, the second further along the line */
  a: Pt;
  b: Pt;
  /** a point on the dimension line (the definition point 10): `a` moved `offset` along the normal of the line */
  line: Pt;
  /** the middle of the text (group 11) */
  text: Pt;
  /** the length measured along the dimension line (group 42): a to b's distance, or its projection on the line when rotated */
  length: number;
  /** true when the dimension line runs along the two points (an aligned dimension, type 1); else rotated (type 0) */
  aligned: boolean;
  /** the angle of the dimension line in degrees, from 0 up to 360 (group 50, for a rotated one) */
  angle: number;
}

/**
 * The layout of a dimension from its facts. `text` is where the value's text sits (the middle of its drawn
 * text), or null to put it at the middle of the dimension line.
 */
export function dimensionLayout(f: DimensionFacts, text: Pt | null): DimensionLayout {
  const n = { x: -f.u.y, y: f.u.x };
  const line = { x: f.a.x + n.x * f.offset, y: f.a.y + n.y * f.offset };
  const dx = f.b.x - f.a.x;
  const dy = f.b.y - f.a.y;
  // a linear dimension measures along its own direction: the points' distance along `u` (their whole distance when
  // the points run along it, which makes it aligned)
  const length = dx * f.u.x + dy * f.u.y;
  const span = Math.hypot(dx, dy);
  // the points run along the line when the cross product of the line's direction and the points' is nil
  const aligned = Math.abs(f.u.x * dy - f.u.y * dx) <= 1e-9 * Math.max(1, span);
  const angle = (((Math.atan2(f.u.y, f.u.x) * 180) / Math.PI) % 360 + 360) % 360;
  const mid = { x: line.x + (f.u.x * length) / 2, y: line.y + (f.u.y * length) / 2 };
  return { a: f.a, b: f.b, line, text: text ?? mid, length, aligned, angle };
}

/**
 * The group code and value pairs of a DIMENSION after its common groups (layer, handle and owner, written by the
 * caller). `block` is the name of its anonymous block. `modern` is a file of AutoCAD 2000 or later, which also has
 * the subclass markers; R12 has none. Points and numbers are written as preciseNum writes them.
 */
export function dimensionPairs(l: DimensionLayout, block: string, modern: boolean): [number, string][] {
  const out: [number, string][] = [];
  const point = (code: number, p: Pt): void => {
    out.push([code, preciseNum(p.x)], [code + 10, preciseNum(p.y)], [code + 20, "0"]);
  };
  if (modern) out.push([100, "AcDbDimension"]);
  out.push([2, block]);
  point(10, l.line);
  point(11, l.text);
  out.push([70, String((l.aligned ? 1 : 0) | OWN_BLOCK)], [3, "Standard"], [42, preciseNum(l.length)]);
  if (modern) out.push([100, l.aligned ? "AcDbAlignedDimension" : "AcDbRotatedDimension"]);
  // the second measured point is group 13 and the first is group 14, the order Vectorworks' DWG export writes them in
  point(13, l.b);
  point(14, l.a);
  if (!l.aligned) out.push([50, preciseNum(l.angle)]);
  return out;
}
