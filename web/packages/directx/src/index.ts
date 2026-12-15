// @rodeo.build/directx: reads DirectX .x meshes, text and binary, with their frames, materials and textures.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun. Its reader is also in Rust
// (directx.wasm), which reads the same model faster once handed to `wasm` (see wasm.ts).

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib, type MeshModel } from "@rodeo.build/format";
import { directxSpec } from "./info.ts";
import { readDirectX as readDirectXTs } from "./read.ts";
import { wasm } from "./wasm.ts";

export { directxSpec } from "./info.ts";
export { wasm } from "./wasm.ts";

/** A DirectX .x file's parts: read in directx.wasm when `wasm` has the module, else in TypeScript; the same model either way. */
export function readDirectX(bytes: Uint8Array, name: string, files?: ReadonlyMap<string, Uint8Array>): MeshModel {
  const model = wasm.call(0, [bytes, name, files]);
  return model === NO_WASM ? readDirectXTs(bytes, name, files) : (flatWasmModel(model as MeshModel));
}

/** The format with its reader: a MeshModel of the file's parts, in its own units and axes. */
export const directx: FormatLib = {
  ...directxSpec,
  read: (bytes, options) => readDirectX(bytes, options?.name ?? "", options?.files),
};
