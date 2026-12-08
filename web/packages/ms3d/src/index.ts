// @rodeo.build/ms3d: reads MilkShape 3D models (.ms3d) with their materials and textures.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import { ms3dSpec } from "./info.ts";
import { readMs3d } from "./read.ts";

export { ms3dSpec } from "./info.ts";
export { readMs3d } from "./read.ts";

/** The format with its reader: a MeshModel of the file's parts, in its own units and axes. */
export const ms3d: FormatLib = {
  ...ms3dSpec,
  read: (bytes, options) => readMs3d(bytes, options?.name ?? "", options?.files),
};
