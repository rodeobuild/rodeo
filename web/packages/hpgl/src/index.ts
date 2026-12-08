// Public entry point of the HP-GL package. `hpgl` is its FormatLib: it reads an HP-GL or HP-GL/2 plot file (the HP-GL/2 part of a PCL
// file too) into the DxfDrawing the editor places, each pen a layer, in plotter units. No writer. The readers below are the
// package's functions by their own names.

import type { DxfDrawing } from "@rodeo.build/dxf";
import type { FormatLib } from "@rodeo.build/format";
import { hpglSpec } from "./info.ts";
import { parseHpgl } from "./read.ts";

export { hpglSpec } from "./info.ts";
export { parseHpgl, hpglCommands } from "./read.ts";

/** HP-GL and HP-GL/2: read into a DxfDrawing. */
export const hpgl: FormatLib<DxfDrawing> = {
  ...hpglSpec,
  read: (bytes) => parseHpgl(bytes),
};
