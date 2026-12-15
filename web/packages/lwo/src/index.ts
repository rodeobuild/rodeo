// @rodeo.build/lwo: reads LightWave 3D objects (.lwo): LWOB, LWO2 and LWO3 layers, surfaces and UV-mapped pictures.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun. Its reader is also in Rust
// (lwo.wasm), which reads the same model faster once handed to `wasm` (see wasm.ts).

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib, type MeshModel } from "@rodeo.build/format";
import { lwoSpec } from "./info.ts";
import { readLwo as readLwoTs } from "./read.ts";
import { wasm } from "./wasm.ts";

export { lwoSpec } from "./info.ts";
export { wasm } from "./wasm.ts";

/** A LightWave object's parts: read in lwo.wasm when `wasm` has the module, else in TypeScript; the same model either way. */
export function readLwo(bytes: Uint8Array, name: string, files?: ReadonlyMap<string, Uint8Array>): MeshModel {
  const model = wasm.call(0, [bytes, name, files]);
  return model === NO_WASM ? readLwoTs(bytes, name, files) : (flatWasmModel(model as MeshModel));
}

/** The format with its reader: a MeshModel of the file's parts, in its own units and axes. */
export const lwo: FormatLib = {
  ...lwoSpec,
  read: (bytes, options) => readLwo(bytes, options?.name ?? "", options?.files),
};
