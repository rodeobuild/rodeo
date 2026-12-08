// @rodeo.build/navisworks: reads Autodesk Navisworks cache files (.nwc, .nwd): the model tree with its names and groups, its triangles
// with their colours and property tabs. A .nwf federation opens no geometry of its own and is refused, naming the models it lists.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { navisworksSpec } from "./info.ts";
import { navisworksModel } from "./read.ts";

export { navisworksSpec } from "./info.ts";
export * from "./read.ts";

/** The format with its reader: a .nwc or .nwd as its MeshFile of parts. */
export const navisworks: FormatLib<MeshFile> = {
  ...navisworksSpec,
  read: (bytes, options) => navisworksModel(bytes, options?.name ?? ""),
};
