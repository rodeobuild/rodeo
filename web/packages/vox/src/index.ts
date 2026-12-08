// @rodeo.build/vox: reads MagicaVoxel models (.vox), versions 150 and 200, placed by their scene graph.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import { voxSpec } from "./info.ts";
import { readVox } from "./read.ts";

export { voxSpec } from "./info.ts";
export { readVox } from "./read.ts";

/** The format with its reader: a MeshModel of the file's parts, in its own units and axes. */
export const vox: FormatLib = {
  ...voxSpec,
  read: (bytes, options) => readVox(bytes, options?.name ?? ""),
};
