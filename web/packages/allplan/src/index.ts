// @rodeo.build/allplan: reads Allplan drawing files (.ndw): the 3D bodies of a drawing with their names and element types, its
// macros (furniture, windows, doors, railings) placed as symbols, its 2D lines, arcs and texts, as a MeshFile tree in millimetres,
// z up. The colour table of a project's animation.cfg is read on request. No DOM and no Node APIs: it runs the same in a browser,
// a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { allplanSpec } from "./info.ts";
import { parseAllplan } from "./read.ts";

export { allplanSpec } from "./info.ts";
export * from "./read.ts";
export * from "./allplanColours.ts";

/** The format with its reader: a .ndw as its MeshFile tree of the drawing's bodies, macros and lines. */
export const allplan: FormatLib<MeshFile> = {
  ...allplanSpec,
  read: (bytes) => parseAllplan(bytes),
};
