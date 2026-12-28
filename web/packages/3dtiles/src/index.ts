// @rodeo.build/3dtiles: reads OGC 3D Tiles 1.0 and 1.1: a tileset.json (or a tile, or a zip of a tileset's folder) into a mesh
// of its tiles' models and point clouds, each placed by its transform, with glTF content read by @rodeo.build/gltf. No DOM and
// no Node APIs. Its reader is also in Rust (3dtiles.wasm), which reads the same model faster once handed to `wasm` (see wasm.ts).

import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { loadDraco } from "@rodeo.build/gltf";
import { tiles3dSpec } from "./info.ts";
import { readTiles3d as readTiles3dTs, readTiles3dZip as readTiles3dZipTs } from "./read.ts";
import { wasm } from "./wasm.ts";

export { tiles3dSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export { applyPoint, ecefOf, enuMatrix, type Mat } from "./read.ts";

/** A 3D Tiles file's parts (`files`: the tileset's other files, keyed by baseKey of their names), read in 3dtiles.wasm when `wasm` has the module, else in TypeScript; the same model either way. */
export function readTiles3d(bytes: Uint8Array, name: string, files?: ReadonlyMap<string, Uint8Array>): MeshFile {
  const model = wasm.call(0, [bytes, name, files]);
  return model === NO_WASM ? readTiles3dTs(bytes, name, files) : model as MeshFile;
}

/** A zipped tileset folder, read as readTiles3d reads it (in 3dtiles.wasm once `wasm` has the module). */
export function readTiles3dZip(bytes: Uint8Array, name: string): MeshFile {
  const model = wasm.call(1, [bytes, name]);
  return model === NO_WASM ? readTiles3dZipTs(bytes, name) : model as MeshFile;
}

/**
 * A tileset, a tile or a zip of a tileset's folder; one with Draco geometry is read again with the Draco decoder started:
 * `draco` is where a browser program serves draco3d's draco_decoder.wasm (its URL), and is left out under Node.
 */
export async function readTiles3dFile(bytes: Uint8Array, name: string, files?: ReadonlyMap<string, Uint8Array>, draco?: string): Promise<MeshFile> {
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const DRACO = /draco/i;
  try {
    const first = zip ? readTiles3dZip(bytes, name) : readTiles3d(bytes, name, files);
    if (![...(first.warnings ?? []), ...Object.keys(first.skipped ?? {})].some((w) => DRACO.test(w))) return first;
  } catch (e) {
    if (!(e instanceof Error) || !DRACO.test(e.message)) throw e;
  }
  await loadDraco(draco);
  return zip ? readTiles3dZipTs(bytes, name) : readTiles3dTs(bytes, name, files);
}

/** 3D Tiles: read to a mesh of its tiles (`files`: the tileset's other files, keyed by baseKey of their names). Nothing is written. */
export const tiles3d: FormatLib<MeshFile> = {
  ...tiles3dSpec,
  read: (bytes, options) => readTiles3d(bytes, options?.name ?? "", options?.files),
};
