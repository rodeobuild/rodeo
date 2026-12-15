// @rodeo.build/ac3d: reads AC3D models (.ac), placed by their object tree, with materials and textures.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun. Its reader is also in Rust
// (ac3d.wasm), which reads the same model faster once handed to `wasm` (see wasm.ts).

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib, type MeshModel } from "@rodeo.build/format";
import { ac3dSpec } from "./info.ts";
import { readAc3d as readAc3dTs } from "./read.ts";
import { wasm } from "./wasm.ts";

export { ac3dSpec } from "./info.ts";
export { wasm } from "./wasm.ts";

/** An AC3D file's parts: read in ac3d.wasm when `wasm` has the module, else in TypeScript; the same model either way. */
export function readAc3d(bytes: Uint8Array, name: string, files?: ReadonlyMap<string, Uint8Array>): MeshModel {
  const model = wasm.call(0, [bytes, name, files]);
  return model === NO_WASM ? readAc3dTs(bytes, name, files) : (flatWasmModel(model as MeshModel));
}

/** The format with its reader: a MeshModel of the file's parts, in its own units and axes. */
export const ac3d: FormatLib = {
  ...ac3dSpec,
  read: (bytes, options) => readAc3d(bytes, options?.name ?? "", options?.files),
};
