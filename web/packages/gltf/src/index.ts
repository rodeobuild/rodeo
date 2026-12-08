// @rodeo.build/gltf: reads and writes glTF 2.0 (.glb and .gltf): the scene's meshes placed by their nodes, materials,
// textures, vertex colours, lines and points, lights, cameras, meshopt compression and quantised attributes. Written as
// a binary glTF (.glb) from the drawing's 3D model. No DOM and no Node APIs: it runs the same in a browser, a worker,
// Node, Deno or Bun.

import type { FormatLib, MeshModel } from "@rodeo.build/format";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { gltfSpec } from "./info.ts";
import { parseGltf } from "./read.ts";
import { exportGlb } from "./write.ts";

export { gltfSpec } from "./info.ts";
export { parseGltf } from "./read.ts";
export { exportGlb } from "./write.ts";

/** The format with its reader (a MeshModel of the scene, with its tree of parts and symbols) and writer (every layer of the drawing's 3D model as a .glb). */
export const gltf: FormatLib<MeshModel, VwxDocument> = {
  ...gltfSpec,
  read: (bytes, options) => parseGltf(bytes, options?.files),
  write: (doc) => exportGlb(doc, new Set(doc.layers().map((l) => l.id))),
};
