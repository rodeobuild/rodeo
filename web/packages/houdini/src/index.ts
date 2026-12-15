// @rodeo.build/houdini: reads Houdini geometry (.geo JSON text, .bgeo binary JSON, and their .gz forms) from Houdini 13 on:
// points, polygons, primitive groups, material names and colours.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun. Its reader is also in Rust
// (houdini.wasm), which reads the same model faster once handed to `wasm` (see wasm.ts).

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib, type MeshModel } from "@rodeo.build/format";
import { houdiniSpec } from "./info.ts";
import { readHoudiniGeo as readHoudiniGeoTs } from "./read.ts";
import { wasm } from "./wasm.ts";

export { houdiniSpec } from "./info.ts";
export { wasm } from "./wasm.ts";

/** A Houdini geometry file's parts: read in houdini.wasm when `wasm` has the module, else in TypeScript; the same model either way. */
export function readHoudiniGeo(bytes: Uint8Array, name: string): MeshModel {
  const model = wasm.call(0, [bytes, name]);
  return model === NO_WASM ? readHoudiniGeoTs(bytes, name) : (flatWasmModel(model as MeshModel));
}

/** The format with its reader (a MeshModel of the geometry's polygons and open polylines). */
export const houdini: FormatLib = {
  ...houdiniSpec,
  read: (bytes, options) => readHoudiniGeo(bytes, options?.name ?? ""),
};
