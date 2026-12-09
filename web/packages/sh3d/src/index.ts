// @rodeo.build/sh3d: reads Sweet Home 3D homes (.sh3d): walls with their openings cut, rooms with their floors and
// ceilings, levels at their heights, and furniture, doors, windows and lights with their models (OBJ, 3DS or Collada).
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun. Its reader is also in Rust
// (sh3d.wasm), which reads the same parts faster once handed to `wasm` (see wasm.ts).

import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import { csgLimit } from "@rodeo.build/vwx/csg";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { sh3dSpec } from "./info.ts";
import { readSh3d as readSh3dTs, sh3dCuts as sh3dCutsTs, type CutReport } from "./read.ts";
import { wasm } from "./wasm.ts";

export { sh3dSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export * from "./read.ts";

/**
 * A Sweet Home 3D home (.sh3d) as a MeshFile of its parts, in z-up millimetres: read in sh3d.wasm when `wasm` has the
 * module, else in TypeScript; the same parts either way. Throws an Error for a library, a home saved before 5.3, or a
 * file that is not a home.
 */
export function readSh3d(bytes: Uint8Array, name: string): MeshFile {
  const file = wasm.call(0, [bytes, name, csgLimit()]);
  return file === NO_WASM ? readSh3dTs(bytes, name) : (file as MeshFile);
}

/** What the doors and windows of a home cut in its walls (read in sh3d.wasm when it has the module, else in TypeScript). */
export function sh3dCuts(bytes: Uint8Array, name: string): CutReport {
  const cuts = wasm.call(1, [bytes, name, csgLimit()]);
  return cuts === NO_WASM ? sh3dCutsTs(bytes, name) : (cuts as CutReport);
}

/** The format with its reader: the home as a MeshFile of its parts, in the file's own unit (metres in the drawing). */
export const sh3d: FormatLib<MeshFile> = {
  ...sh3dSpec,
  read: (bytes, options) => readSh3d(bytes, options?.name ?? ""),
};
