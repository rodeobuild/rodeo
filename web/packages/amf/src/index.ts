// @rodeo.build/amf: reads AMF files (Additive Manufacturing File Format, ISO/ASTM 52915), plain or zipped.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun. Its reader is also in Rust
// (amf.wasm), which reads the same model faster once handed to `wasm` (see wasm.ts).

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib, type MeshModel } from "@rodeo.build/format";
import { amfSpec } from "./info.ts";
import { parseAmf as parseAmfTs } from "./read.ts";
import { wasm } from "./wasm.ts";

export { amfSpec } from "./info.ts";
export { wasm } from "./wasm.ts";

/** An AMF file's meshes: read in amf.wasm when `wasm` has the module, else in TypeScript; the same model either way. */
export function parseAmf(bytes: Uint8Array): MeshModel {
  const model = wasm.call(0, [bytes]);
  return model === NO_WASM ? parseAmfTs(bytes) : (flatWasmModel(model as MeshModel));
}

/** The format with its reader: a MeshModel of the file's parts, in its own units and axes. */
export const amf: FormatLib = {
  ...amfSpec,
  read: (bytes) => parseAmf(bytes),
};
