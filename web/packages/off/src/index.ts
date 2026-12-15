// @rodeo.build/off: reads OFF meshes (Geomview and the Princeton benchmarks): OFF, COFF, NOFF, STOFF and 4OFF.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun. Its reader is also in Rust
// (off.wasm), which reads the same model faster once handed to `wasm` (see wasm.ts).

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib, type MeshModel } from "@rodeo.build/format";
import { offSpec } from "./info.ts";
import { readOff as readOffTs } from "./read.ts";
import { wasm } from "./wasm.ts";

export { offSpec } from "./info.ts";
export { wasm } from "./wasm.ts";

/** An OFF file's parts: read in off.wasm when `wasm` has the module, else in TypeScript; the same model either way. */
export function readOff(bytes: Uint8Array, name: string, files?: ReadonlyMap<string, Uint8Array>): MeshModel {
  const model = wasm.call(0, [bytes, name]);
  return model === NO_WASM ? readOffTs(bytes, name, files) : (flatWasmModel(model as MeshModel));
}

/** The format with its reader: a MeshModel of the file's parts, in its own units and axes. */
export const off: FormatLib = {
  ...offSpec,
  read: (bytes, options) => readOff(bytes, options?.name ?? ""),
};
