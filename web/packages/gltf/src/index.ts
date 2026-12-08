// @rodeo.build/gltf: reads glTF 2.0 (.glb and .gltf): the scene's meshes placed by their nodes, materials, textures,
// vertex colours, lines and points, lights, cameras, meshopt compression and quantised attributes.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import { gltfSpec } from "./info.ts";
import { parseGltf } from "./read.ts";

export { gltfSpec } from "./info.ts";
export { parseGltf } from "./read.ts";

/** The format with its reader (a MeshModel of the scene, with its tree of parts and symbols). */
export const gltf: FormatLib = {
  ...gltfSpec,
  read: (bytes, options) => parseGltf(bytes, options?.files),
};
