// @rodeo.build/vrml: reads VRML 1.0 and 97 and X3D (XML and classic text), gzipped or not: shapes placed through their
// transforms, colours, textures, lines and points, PROTOs expanded and Inline files read when given.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun. Its reader is also in Rust
// (vrml.wasm), which reads the same model faster once handed to `wasm` (see wasm.ts).

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib, type MeshModel } from "@rodeo.build/format";
import { vrmlSpec } from "./info.ts";
import { parseVrml as parseVrmlTs } from "./read.ts";
import { wasm } from "./wasm.ts";

export { vrmlSpec } from "./info.ts";
export { wasm } from "./wasm.ts";

/** A VRML or X3D file's meshes, lines and points: read in vrml.wasm when `wasm` has the module, else in TypeScript; the same model either way. */
export function parseVrml(bytes: Uint8Array, files?: ReadonlyMap<string, Uint8Array>, name = ""): MeshModel {
  const model = wasm.call(0, [bytes, files, name]);
  return model === NO_WASM ? parseVrmlTs(bytes, files, name) : (flatWasmModel(model as MeshModel));
}

/** The format with its reader (a MeshModel of the scene's shapes, with its tree). */
export const vrml: FormatLib = {
  ...vrmlSpec,
  read: (bytes, options) => parseVrml(bytes, options?.files, options?.name ?? ""),
};
