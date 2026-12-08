// @rodeo.build/off: reads OFF meshes (Geomview and the Princeton benchmarks): OFF, COFF, NOFF, STOFF and 4OFF.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import { offSpec } from "./info.ts";
import { readOff } from "./read.ts";

export { offSpec } from "./info.ts";
export { readOff } from "./read.ts";

/** The format with its reader: a MeshModel of the file's parts, in its own units and axes. */
export const off: FormatLib = {
  ...offSpec,
  read: (bytes, options) => readOff(bytes, options?.name ?? ""),
};
