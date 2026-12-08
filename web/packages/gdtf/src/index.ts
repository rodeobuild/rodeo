// @rodeo.build/gdtf: reads GDTF lighting fixture files (.gdtf): the fixture's modes, DMX channels, geometry, beams, power
// and weight, and its 3D look from the 3DS and glTF models it names; writes the GDTF an MVR export carries (the writer's
// functions are exported, the format's FormatLib has no writer since no version is written on its own). No DOM and no
// Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { gdtfSpec } from "./info.ts";
import { parseGdtf } from "./read.ts";

export { gdtfSpec } from "./info.ts";
export * from "./read.ts";
export * from "./write.ts";

/** The format with its reader: the fixture's mesh (its 3D look), the file read in full by `parseGdtf`. */
export const gdtf: FormatLib<MeshFile> = {
  ...gdtfSpec,
  read: (bytes) => parseGdtf(bytes).mesh,
};
