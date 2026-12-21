// The totals Object Info shows for a selection of several objects: the area and perimeter of the
// closed shapes among them, and the length of the open ones (lines, open chains and arcs). Pure:
// no document or DOM access, so measureTotals.check.ts can run it under Node. The per-object
// numbers are measureShapes' (dimension.ts, one call for all the objects); this only adds them up and counts what was measured.

import type { Shape } from "@rodeo.build/vwx";
import { measureShapes } from "../dimension.ts";

export interface MeasureTotals {
  /** the selected objects, measured or not */
  readonly total: number;
  /** the objects measureShape could measure: text, symbols and pictures are not among them */
  readonly measured: number;
  /** summed area of the closed shapes (null when none is closed) */
  readonly area: number | null;
  /** summed perimeter of the closed shapes (null when none is closed) */
  readonly perimeter: number | null;
  /** summed length of the open shapes and arcs (null when none is open or an arc) */
  readonly length: number | null;
}

/**
 * Totals over `shapes` (null or undefined for an object with no shape counts as not measured). A
 * closed shape adds its area and perimeter; a line, an open chain or an arc adds its length.
 */
export function measureTotals(shapes: readonly (Shape | null | undefined)[]): MeasureTotals {
  // every shape there is goes to the module in one call (measureShapes), then the sums run in the list's order
  const present: Shape[] = [];
  for (const shape of shapes) if (shape) present.push(shape);
  const measures = measureShapes(present);
  let measured = 0;
  let area = 0;
  let perimeter = 0;
  let length = 0;
  let closed = 0;
  let open = 0;
  let next = 0;
  for (const shape of shapes) {
    const m = shape ? measures[next++] : null;
    if (!m) continue;
    measured++;
    if (m.kind === "closed") {
      closed++;
      area += m.area;
      perimeter += m.perimeter;
    } else {
      open++;
      length += m.length;
    }
  }
  return {
    total: shapes.length,
    measured,
    area: closed > 0 ? area : null,
    perimeter: closed > 0 ? perimeter : null,
    length: open > 0 ? length : null,
  };
}
