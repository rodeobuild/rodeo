// The box a filled text is painted over. Vectorworks fills a text that sits on a layer (not one nested
// in a dimension, a symbol or a plug-in) with its fill when the fill pattern is not 0: its DWG export
// is a WIPEOUT whose four corners are the text's frame, to 1e-12 mm, in each of the three layer texts of
// the rosetta corpus (annotation.text.asym, resource.text_style.applied, document.layer_scale.*). The
// frame is the one readTextFrame gives the record, so the fill and the characters share one box.

import { textCorners, TEXT_LINE_HEIGHT, type TextFrame } from "./geometry.ts";
import type { Pt, Shape } from "./types.ts";

/**
 * The four corners of a text's frame, counter-clockwise from the bottom-left in world coordinates (y up),
 * or null when the shape has no anchor, size or bounds to place it by. The width is what the cached bounds
 * give beyond the line height's share, as readTextFrame takes it from the record.
 */
export function textFillCorners(shape: Shape): Pt[] | null {
  const o = shape.anchor;
  const size = shape.textSize;
  const b = shape.bbox;
  if (!o || !(size !== undefined && size > 0) || !b || shape.kind !== "text") return null;
  const rad = ((shape.textAngle ?? 0) * Math.PI) / 180;
  const u = { x: Math.cos(rad), y: Math.sin(rad) };
  const lines = shape.lines?.length ?? (shape.text ? shape.text.split(/\r\n|\r|\n/).length : 1);
  const h = lines * TEXT_LINE_HEIGHT * size;
  const c = Math.abs(u.x);
  const s = Math.abs(u.y);
  const w = c >= s ? (b.x1 - b.x0 - h * s) / c : (b.y1 - b.y0 - h * c) / s;
  const frame: TextFrame = {
    o,
    u,
    hAlign: shape.hAlign ?? 1,
    vAlign: shape.vAlign ?? 1,
    size,
    lines,
    w: Math.max(0, w),
    h,
  };
  return textCorners(frame);
}

/**
 * True when a text on a layer is painted with a fill: its fill pattern is not 0 and it is not nested in a
 * dimension, symbol or plug-in (their texts carry the same attributes and the DWG draws no fill for them).
 */
export function textIsFilled(fillPattern: number, nested: boolean): boolean {
  return !nested && fillPattern !== 0;
}
