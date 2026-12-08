// @rodeo.build/stl: reads and writes STL, binary or ASCII, with the VisCAM, SolidView and Materialise colours.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib, MeshModel } from "@rodeo.build/format";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { stlSpec } from "./info.ts";
import { parseStl } from "./read.ts";
import { exportStlAscii, exportStlBinary, stlMeshes } from "./write.ts";

export { stlSpec } from "./info.ts";
export { parseStl } from "./read.ts";
export { exportStlAscii, exportStlAsciiParts, exportStlBinary, stlMeshes, stlTriangleCount } from "./write.ts";

/**
 * The format with its reader (a MeshModel of the file's triangles) and writer (every layer of the drawing's 3D model,
 * binary by default, ASCII with `version: "ascii"`).
 */
export const stl: FormatLib<MeshModel, VwxDocument> = {
  ...stlSpec,
  read: (bytes, options) => parseStl(bytes, options?.name ?? ""),
  write: (doc, options) => {
    const meshes = stlMeshes(doc, new Set(doc.layers().map((l) => l.id)));
    return options?.version === "ascii" ? new TextEncoder().encode(exportStlAscii(meshes, "Rodeo")) : exportStlBinary(meshes);
  },
};
