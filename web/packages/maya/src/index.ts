// @rodeo.build/maya: reads Autodesk Maya scenes, .ma (ASCII) and .mb (binary): polygon meshes and primitives with their
// transforms, instances and shading colours, as a MeshFile of parts. No DOM and no Node APIs: it runs the same in a
// browser, a worker, Node, Deno or Bun. Its reader is also in Rust (maya.wasm), which reads the same model faster
// once handed to `wasm` (see wasm.ts).

import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { mayaSpec } from "./info.ts";
import { parseMaya as parseMayaTs } from "./read.ts";
import { wasm } from "./wasm.ts";

export { mayaSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export * from "./read.ts";

/** The scene as a MeshFile of its parts, read from either form by its first bytes: in maya.wasm when `wasm` has the module, else in TypeScript; the same model either way. */
export function parseMaya(bytes: Uint8Array, name: string): MeshFile {
  const model = wasm.call(0, [bytes, name]);
  return model === NO_WASM ? parseMayaTs(bytes, name) : (model as MeshFile);
}

/** The format with its reader: the scene as a MeshFile of its parts, read from either form by its first bytes. */
export const maya: FormatLib<MeshFile> = {
  ...mayaSpec,
  read: (bytes, options) => parseMaya(bytes, options?.name ?? ""),
};
