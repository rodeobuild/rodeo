// @rodeo.build/rvm: reads AVEVA RVM (.rvm) plant models from PDMS, E3D and Review, and the .att attribute file beside one.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun. Its reader is also in Rust
// (rvm.wasm), which reads the same model faster once handed to `wasm` (see wasm.ts).

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { rvmSpec } from "./info.ts";
import { parseRvmAtt as parseRvmAttTs, readRvm as readRvmTs } from "./read.ts";
import { wasm } from "./wasm.ts";

export { rvmSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export type { RvmGroup } from "./read.ts";

/**
 * Reads an AVEVA RVM model (PDMS, E3D or Review) into a tree of its groups, in millimetres, z up. `att` is the .att
 * attribute file beside it, text, as a string or its bytes. In rvm.wasm when `wasm` has the module, else in TypeScript;
 * the same model either way.
 */
export function readRvm(bytes: Uint8Array, name: string, att?: Uint8Array | string): MeshFile {
  const model = wasm.call(0, [bytes, name, att]);
  return model === NO_WASM ? readRvmTs(bytes, name, att) : (flatWasmModel(model as MeshFile));
}

/** The attribute groups of an .att file's text, by group name: in rvm.wasm when `wasm` has the module, else in TypeScript. */
export function parseRvmAtt(text: string): Map<string, Record<string, string>> {
  const groups = wasm.call(1, text);
  return groups === NO_WASM ? parseRvmAttTs(text) : (groups as Map<string, Record<string, string>>);
}

/** The format with its reader: the model as a MeshFile of its parts, with its groups and primitives. */
export const rvm: FormatLib<MeshFile> = {
  ...rvmSpec,
  read: (bytes, options) => readRvm(bytes, options?.name ?? ""),
};
