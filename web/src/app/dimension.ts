// Dimension layout for the editor. The geometry of dimensions and the measurements Object Info shows (length, area,
// perimeter, arc length) are in @rodeo.build/geom (dimensionLayout.ts, geom.wasm module 25); this file re-exports them
// and keeps the one part that needs units: the value a dimension shows, formatted in the document's units.

import { formatLength, unitLabel } from "@rodeo.build/vwx/units";

export * from "@rodeo.build/geom/dimensionLayout";

/**
 * The value a dimension shows, from a length in world millimetres: whole millimetres with no unit
 * for a millimetre document (the default, as Vectorworks writes them), otherwise the length in the
 * document's units, as 12'-0" in a feet document.
 */
export function dimensionValue(length: number, units?: string): string {
  if (unitLabel(units) === "mm") return String(Math.round(length));
  return formatLength(length, units);
}
