// @rodeo.build/max: reads 3ds Max scenes (.max, OLE compound files): editable meshes and poly objects placed by their
// controllers, primitives and spline shapes, and material colours, as a MeshFile of parts. No DOM and no Node APIs: it
// runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { maxSpec } from "./info.ts";
import { readMax } from "./read.ts";

export { maxSpec } from "./info.ts";
export * from "./read.ts";

/** The format with its reader: the scene as a MeshFile of its parts. Refuses bytes that are not a 3ds Max scene. */
export const max: FormatLib<MeshFile> = {
  ...maxSpec,
  read: (bytes, options) => readMax(bytes, options?.name ?? ""),
};
