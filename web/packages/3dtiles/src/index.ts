// @rodeo.build/3dtiles: reads OGC 3D Tiles 1.0 and 1.1: a tileset.json (or a tile, or a zip of a tileset's folder) into a mesh
// of its tiles' models and point clouds, each placed by its transform, with glTF content read by @rodeo.build/gltf. No DOM and
// no Node APIs. Its reader is also in Rust (3dtiles.wasm), which reads the same model faster once handed to `wasm` (see wasm.ts).

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { tiles3dSpec } from "./info.ts";
import { readTiles3d as readTiles3dTs, readTiles3dZip as readTiles3dZipTs } from "./read.ts";
import { wasm } from "./wasm.ts";

export { tiles3dSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export { applyPoint, ecefOf, enuMatrix, type Mat } from "./read.ts";

/** A 3D Tiles file's parts (`files`: the tileset's other files, keyed by baseKey of their names), read in 3dtiles.wasm when `wasm` has the module, else in TypeScript; the same model either way. */
export function readTiles3d(bytes: Uint8Array, name: string, files?: ReadonlyMap<string, Uint8Array>): MeshFile {
  const model = wasm.call(0, [bytes, name, files]);
  return model === NO_WASM ? readTiles3dTs(bytes, name, files) : (flatWasmModel(model as MeshFile));
}

/** A zipped tileset folder, read as readTiles3d reads it (in 3dtiles.wasm once `wasm` has the module). */
export function readTiles3dZip(bytes: Uint8Array, name: string): MeshFile {
  const model = wasm.call(1, [bytes, name]);
  return model === NO_WASM ? readTiles3dZipTs(bytes, name) : (flatWasmModel(model as MeshFile));
}

/** 3D Tiles: read to a mesh of its tiles (`files`: the tileset's other files, keyed by baseKey of their names). Nothing is written. */
export const tiles3d: FormatLib<MeshFile> = {
  ...tiles3dSpec,
  read: (bytes, options) => readTiles3d(bytes, options?.name ?? "", options?.files),
};
