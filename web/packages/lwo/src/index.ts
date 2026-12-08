// @rodeo.build/lwo: reads LightWave 3D objects (.lwo): LWOB, LWO2 and LWO3 layers, surfaces and UV-mapped pictures.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import { lwoSpec } from "./info.ts";
import { readLwo } from "./read.ts";

export { lwoSpec } from "./info.ts";
export { readLwo } from "./read.ts";

/** The format with its reader: a MeshModel of the file's parts, in its own units and axes. */
export const lwo: FormatLib = {
  ...lwoSpec,
  read: (bytes, options) => readLwo(bytes, options?.name ?? "", options?.files),
};
