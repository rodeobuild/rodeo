// @rodeo.build/ms3d: reads MilkShape 3D models (.ms3d) with their materials and textures.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun. Its reader is also in Rust
// (ms3d.wasm), which reads the same model faster once handed to `wasm` (see wasm.ts).

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib, type MeshModel } from "@rodeo.build/format";
import { ms3dSpec } from "./info.ts";
import { readMs3d as readMs3dTs } from "./read.ts";
import { wasm } from "./wasm.ts";

export { ms3dSpec } from "./info.ts";
export { wasm } from "./wasm.ts";

/** A MilkShape 3D file's parts: read in ms3d.wasm when `wasm` has the module, else in TypeScript; the same model either way. */
export function readMs3d(bytes: Uint8Array, name: string, files?: ReadonlyMap<string, Uint8Array>): MeshModel {
  const model = wasm.call(0, [bytes, name, files]);
  return model === NO_WASM ? readMs3dTs(bytes, name, files) : (flatWasmModel(model as MeshModel));
}

/** The format with its reader: a MeshModel of the file's parts, in its own units and axes. */
export const ms3d: FormatLib = {
  ...ms3dSpec,
  read: (bytes, options) => readMs3d(bytes, options?.name ?? "", options?.files),
};

