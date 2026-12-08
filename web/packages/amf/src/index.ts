// @rodeo.build/amf: reads AMF files (Additive Manufacturing File Format, ISO/ASTM 52915), plain or zipped.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import { amfSpec } from "./info.ts";
import { parseAmf } from "./read.ts";

export { amfSpec } from "./info.ts";
export { parseAmf } from "./read.ts";

/** The format with its reader: a MeshModel of the file's parts, in its own units and axes. */
export const amf: FormatLib = {
  ...amfSpec,
  read: (bytes) => parseAmf(bytes),
};
