// @rodeo.build/jt: reads Siemens JT (.jt) files, versions 8 to 10: the scene graph with its transforms, names and colours, and the
// tri-strip shapes, plain or packed. No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { jtSpec } from "./info.ts";
import { parseJt } from "./read.ts";

export { jtSpec } from "./info.ts";
export * from "./read.ts";

/** The format with its reader: the scene as a MeshFile of its parts. Refuses a file it cannot walk, naming its version. */
export const jt: FormatLib<MeshFile> = {
  ...jtSpec,
  read: (bytes) => parseJt(bytes),
};
