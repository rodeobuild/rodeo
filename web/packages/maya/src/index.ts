// @rodeo.build/maya: reads Autodesk Maya scenes, .ma (ASCII) and .mb (binary): polygon meshes and primitives with their
// transforms, instances and shading colours, as a MeshFile of parts. No DOM and no Node APIs: it runs the same in a
// browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { mayaSpec } from "./info.ts";
import { parseMaya } from "./read.ts";

export { mayaSpec } from "./info.ts";
export * from "./read.ts";

/** The format with its reader: the scene as a MeshFile of its parts, read from either form by its first bytes. */
export const maya: FormatLib<MeshFile> = {
  ...mayaSpec,
  read: (bytes, options) => parseMaya(bytes, options?.name ?? ""),
};
