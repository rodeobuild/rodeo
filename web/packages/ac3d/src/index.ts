// @rodeo.build/ac3d: reads AC3D models (.ac), placed by their object tree, with materials and textures.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import { ac3dSpec } from "./info.ts";
import { readAc3d } from "./read.ts";

export { ac3dSpec } from "./info.ts";
export { readAc3d } from "./read.ts";

/** The format with its reader: a MeshModel of the file's parts, in its own units and axes. */
export const ac3d: FormatLib = {
  ...ac3dSpec,
  read: (bytes, options) => readAc3d(bytes, options?.name ?? "", options?.files),
};
