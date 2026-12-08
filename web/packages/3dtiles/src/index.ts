// @rodeo.build/3dtiles: reads OGC 3D Tiles 1.0 and 1.1: a tileset.json (or a tile, or a zip of a tileset's folder) into a mesh
// of its tiles' models and point clouds, each placed by its transform, with glTF content read by @rodeo.build/gltf. No DOM and
// no Node APIs.

import type { FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { tiles3dSpec } from "./info.ts";
import { readTiles3d } from "./read.ts";

export { tiles3dSpec } from "./info.ts";
export { applyPoint, ecefOf, enuMatrix, readTiles3d, readTiles3dZip, type Mat } from "./read.ts";

/** 3D Tiles: read to a mesh of its tiles (`files`: the tileset's other files, keyed by baseKey of their names). Nothing is written. */
export const tiles3d: FormatLib<MeshFile> = {
  ...tiles3dSpec,
  read: (bytes, options) => readTiles3d(bytes, options?.name ?? "", options?.files),
};
