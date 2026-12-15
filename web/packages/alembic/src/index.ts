// @rodeo.build/alembic: reads Alembic (.abc) Ogawa archives: polygon meshes and subdivision cages placed by their transforms,
// at the first frame.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun. Its reader is also in Rust
// (alembic.wasm), which reads the same archive faster once handed to `wasm` (see wasm.ts).

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib, type MeshModel } from "@rodeo.build/format";
import { alembicSpec } from "./info.ts";
import { readAbc as readAbcTs, readAbcInfo as readAbcInfoTs, type AbcRead } from "./read.ts";
import { wasm } from "./wasm.ts";

export { alembicSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export type { AbcInfo, AbcRead } from "./read.ts";

/** The parts of an archive's meshes at its first frame: read in alembic.wasm when `wasm` has the module, else in TypeScript. */
export function readAbc(bytes: Uint8Array, name: string): MeshModel {
  const model = wasm.call(0, [bytes, name]);
  return model === NO_WASM ? readAbcTs(bytes, name) : (flatWasmModel(model as MeshModel));
}

/** The parts and the archive's own facts (versions, object schemas): alembic.wasm when `wasm` has the module, else read.ts. */
export function readAbcInfo(bytes: Uint8Array): AbcRead {
  const out = wasm.call(1, [bytes]);
  return out === NO_WASM ? readAbcInfoTs(bytes) : (out as AbcRead);
}

/** The format with its reader (a MeshModel of the archive's meshes at its first frame). */
export const alembic: FormatLib = {
  ...alembicSpec,
  read: (bytes, options) => readAbc(bytes, options?.name ?? ""),
};
