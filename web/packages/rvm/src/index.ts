// @rodeo.build/rvm: reads AVEVA RVM (.rvm) plant models from PDMS, E3D and Review, and the .att attribute file beside one.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { rvmSpec } from "./info.ts";
import { readRvm } from "./read.ts";

export { rvmSpec } from "./info.ts";
export * from "./read.ts";

/** The format with its reader: the model as a MeshFile of its parts, with its groups and primitives. */
export const rvm: FormatLib<MeshFile> = {
  ...rvmSpec,
  read: (bytes, options) => readRvm(bytes, options?.name ?? ""),
};
