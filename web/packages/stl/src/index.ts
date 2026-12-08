// @rodeo.build/stl: reads STL, binary or ASCII, with the VisCAM, SolidView and Materialise colours.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import { stlSpec } from "./info.ts";
import { parseStl } from "./read.ts";

export { stlSpec } from "./info.ts";
export { parseStl } from "./read.ts";

/** The format with its reader (a MeshModel of the file's triangles). */
export const stl: FormatLib = {
  ...stlSpec,
  read: (bytes, options) => parseStl(bytes, options?.name ?? ""),
};
