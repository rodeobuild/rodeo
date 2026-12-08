// @rodeo.build/blend: reads Blender .blend files, from Blender 2.4x to 5.x, plain or compressed (zstd or gzip): meshes with their
// materials, textures, lights and views. No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { blendSpec } from "./info.ts";
import { parseBlend } from "./read.ts";

export { blendSpec } from "./info.ts";
export { blendMaterials, blendUvSums, parseBlend } from "./read.ts";

/** The format with its reader: a MeshFile of the file's mesh objects, their materials and textures. Blender files are not written. */
export const blend: FormatLib<MeshFile> = {
  ...blendSpec,
  read: (bytes) => parseBlend(bytes),
};
