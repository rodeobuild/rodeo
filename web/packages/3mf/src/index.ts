// @rodeo.build/3mf: reads and writes 3MF, the 3D Manufacturing Format slicers and printers use: objects, components and build
// items, colours, base materials, textures and beam lattices; written as core 1.x in millimetres.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import { threemfSpec } from "./info.ts";
import { parse3mf } from "./read.ts";
import { export3mf } from "./write.ts";

export { threemfSpec } from "./info.ts";
export { parse3mf } from "./read.ts";
export { export3mf } from "./write.ts";

/** The format with its reader (a MeshModel of the build, in the file's unit) and writer (a 3MF package from a Model3D). */
export const threemf: FormatLib = {
  ...threemfSpec,
  read: (bytes) => parse3mf(bytes),
  write: (model) => export3mf(model),
};
