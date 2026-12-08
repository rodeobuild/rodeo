// A model file's 2D object or 3D line as the drawing's attributes: its pen colour, plot weight, line type and fill.
// Shared by the editor's model import (app/meshImport.ts) and the converter (convert/place.ts), so both give a Rhino
// curve, an IFC annotation or a DGN element the same look.

import type { Attributes } from "@rodeo.build/vwx";
import type { NamedDashes } from "@rodeo.build/vwx/dashes";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import type { MeshPart } from "@rodeo.build/format";

/** What a 2D object or a line can carry of its own look. */
export type ShapeLook = Pick<NonNullable<MeshFile["shapes"]>[number], "color" | "fill" | "weight" | "lineType" | "printedLineType">;

/**
 * A 2D object's attributes: the drawing's (`drawAttrs`, none in a conversion), with its pen in the file's colour, its
 * plot weight in mils, its line type as one of the drawing's (`styleOf`, or `printedStyleOf` for dashes printed at paper
 * size whatever the layer's scale), and its fill as the file gives it (a colour fills it solid, null leaves it empty,
 * none keeps the drawing's fill). The drawing's attributes as they are when the object has none of its own.
 */
export function shapeAttrs(
  drawAttrs: Partial<Attributes> | undefined,
  colorOf: (c: NonNullable<MeshPart["color"]>) => number,
  sh: ShapeLook,
  styleOf?: (lt: NamedDashes | null) => number,
  printedStyleOf?: (lt: NamedDashes | null) => number,
): Partial<Attributes> | undefined {
  if (!sh.color && sh.fill === undefined && sh.weight === undefined && !sh.lineType && !sh.printedLineType) return drawAttrs;
  const a: Partial<Attributes> = { ...drawAttrs };
  if (sh.color) a.penFore = colorOf(sh.color);
  // a plot weight on paper, in mils as the drawing keeps it; a dashed line type as the drawing's own
  if (sh.weight !== undefined && sh.weight > 0) a.lineWeight = Math.max(1, Math.round((sh.weight * 1000) / 25.4));
  if (sh.lineType && styleOf) a.lineStyle = styleOf(sh.lineType);
  // printed dashes are paper millimetres whatever the layer's scale
  else if (sh.printedLineType && printedStyleOf) a.lineStyle = printedStyleOf(sh.printedLineType);
  if (sh.fill === null) a.fillPattern = 0;
  else if (sh.fill) {
    const c = colorOf(sh.fill);
    Object.assign(a, { fillPattern: 1, fillFore: c, fillBack: c });
  }
  return a;
}
