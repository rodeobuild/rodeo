// @rodeo.build/sh3d: reads Sweet Home 3D homes (.sh3d): walls with their openings cut, rooms with their floors and
// ceilings, levels at their heights, and furniture, doors, windows and lights with their models (OBJ, 3DS or Collada).
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { sh3dSpec } from "./info.ts";
import { readSh3d } from "./read.ts";

export { sh3dSpec } from "./info.ts";
export * from "./read.ts";

/** The format with its reader: the home as a MeshFile of its parts, in the file's own unit (metres in the drawing). */
export const sh3d: FormatLib<MeshFile> = {
  ...sh3dSpec,
  read: (bytes, options) => readSh3d(bytes, options?.name ?? ""),
};
