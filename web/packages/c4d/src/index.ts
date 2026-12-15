// @rodeo.build/c4d: reads Cinema 4D scenes (.c4d): polygon objects, and the cubes, spheres, cylinders, cones, tori and
// planes built from their parameters, in centimetres, y up, with their materials' colours. No DOM and no Node APIs: it
// runs the same in a browser, a worker, Node, Deno or Bun. Its reader is also in Rust (c4d.wasm), which reads the same
// scene faster once handed to `wasm` (see wasm.ts).

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { c4dSpec } from "./info.ts";
import { c4dHeader as c4dHeaderTs, readC4d as readC4dTs, type C4dHeader } from "./read.ts";
import { wasm } from "./wasm.ts";

export { c4dSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export * from "./read.ts";

/** The scene as a MeshFile of its parts: read in c4d.wasm when `wasm` has the module, else in TypeScript; the same either way. */
export function readC4d(bytes: Uint8Array, name: string): MeshFile {
  const file = wasm.call(0, [bytes, name]);
  return file === NO_WASM ? readC4dTs(bytes, name) : (flatWasmModel(file as MeshFile));
}

/** The header of a Cinema 4D file, or null: read in c4d.wasm when `wasm` has the module, else in TypeScript. */
export function c4dHeader(bytes: Uint8Array): C4dHeader | null {
  const header = wasm.call(1, [bytes]);
  return header === NO_WASM ? c4dHeaderTs(bytes) : (header as C4dHeader | null);
}

/** The format with its reader: the scene as a MeshFile of its parts. Refuses a file it cannot walk, naming its release. */
export const c4d: FormatLib<MeshFile> = {
  ...c4dSpec,
  read: (bytes, options) => readC4d(bytes, options?.name ?? ""),
};
