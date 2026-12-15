// @rodeo.build/3mf: reads and writes 3MF, the 3D Manufacturing Format slicers and printers use: objects, components and build
// items, colours, base materials, textures and beam lattices; written as core 1.x in millimetres.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib, type MeshModel } from "@rodeo.build/format";
import { threemfSpec } from "./info.ts";
import { parse3mf as parse3mfTs } from "./read.ts";
import { wasm } from "./wasm.ts";
import { export3mf } from "./write.ts";

export { threemfSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export { export3mf } from "./write.ts";

/** A 3MF file's build: read in 3mf.wasm when `wasm` has the module, else in TypeScript; the same model either way. */
export function parse3mf(bytes: Uint8Array): MeshModel {
  const model = wasm.call(0, [bytes]);
  return model === NO_WASM ? parse3mfTs(bytes) : (flatWasmModel(model as MeshModel));
}

/** The format with its reader (a MeshModel of the build, in the file's unit) and writer (a 3MF package from a Model3D). */
export const threemf: FormatLib = {
  ...threemfSpec,
  read: (bytes) => parse3mf(bytes),
  write: (model) => export3mf(model),
};
