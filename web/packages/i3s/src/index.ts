// @rodeo.build/i3s: reads Esri I3S scene layer packages (.slpk, a zip of a layer's store): the layer's nodes and their geometry
// (the uncompressed buffers), placed in a local east-north-up frame; it builds on the 3D Tiles reader's placement helpers
// (@rodeo.build/3dtiles). No DOM and no Node APIs. Its reader is also in Rust (i3s.wasm), which reads the same package once
// handed to `wasm` (see wasm.ts).

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { i3sSpec } from "./info.ts";
import { readI3s as readI3sTs } from "./read.ts";
import { wasm } from "./wasm.ts";

export { i3sSpec } from "./info.ts";
export { wasm } from "./wasm.ts";

/** A Scene Layer Package as a MeshFile, read in i3s.wasm when `wasm` has the module, else in TypeScript; the same model either way. */
export function readI3s(bytes: Uint8Array, name: string): MeshFile {
  const model = wasm.call(0, [bytes, name]);
  return model === NO_WASM ? readI3sTs(bytes, name) : (flatWasmModel(model as MeshFile));
}

/** I3S: read to a mesh of the layer's nodes. Nothing is written. */
export const i3s: FormatLib<MeshFile> = {
  ...i3sSpec,
  read: (bytes, options) => readI3s(bytes, options?.name ?? ""),
};
