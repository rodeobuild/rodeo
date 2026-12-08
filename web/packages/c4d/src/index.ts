// @rodeo.build/c4d: reads Cinema 4D scenes (.c4d): polygon objects, and the cubes, spheres, cylinders, cones, tori and
// planes built from their parameters, in centimetres, y up, with their materials' colours. No DOM and no Node APIs: it
// runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { c4dSpec } from "./info.ts";
import { readC4d } from "./read.ts";

export { c4dSpec } from "./info.ts";
export * from "./read.ts";

/** The format with its reader: the scene as a MeshFile of its parts. Refuses a file it cannot walk, naming its release. */
export const c4d: FormatLib<MeshFile> = {
  ...c4dSpec,
  read: (bytes, options) => readC4d(bytes, options?.name ?? ""),
};
