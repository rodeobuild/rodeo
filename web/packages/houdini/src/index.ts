// @rodeo.build/houdini: reads Houdini geometry (.geo JSON text, .bgeo binary JSON, and their .gz forms) from Houdini 13 on:
// points, polygons, primitive groups, material names and colours.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import { houdiniSpec } from "./info.ts";
import { readHoudiniGeo } from "./read.ts";

export { houdiniSpec } from "./info.ts";
export { readHoudiniGeo } from "./read.ts";

/** The format with its reader (a MeshModel of the geometry's polygons and open polylines). */
export const houdini: FormatLib = {
  ...houdiniSpec,
  read: (bytes, options) => readHoudiniGeo(bytes, options?.name ?? ""),
};
