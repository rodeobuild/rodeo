// @rodeo.build/sh3d: reads Sweet Home 3D homes (.sh3d): walls with their openings cut, rooms with their floors and
// ceilings, levels at their heights, and furniture, doors, windows and lights with their models (OBJ, 3DS or Collada).
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun. Its reader is also in Rust
// (sh3d.wasm), which reads the same parts faster once handed to `wasm` (see wasm.ts).

import { flatWasmModel } from "@rodeo.build/format";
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
 * A home of this many bytes or more is read in the module (readSh3d and sh3dCuts). Chromium (2026-12-15, the first call on a
 * cached-module fresh page, op not yet run there; TypeScript against module, ms): a 451 KB public home readSh3d 49.4
 * against 38.1 (wins 23%), sh3dCuts 50.4 against 34.6 (wins 31%); a home of 150 walls (1,350 bytes) readSh3d 4.58 against
 * 4.98 (loses 9%), sh3dCuts 4.38 against 4.12 (wins 6%); 250 walls (2,025 bytes) readSh3d 5.21 against 5.45 (loses 5%);
 * 500 walls (3,666 bytes) readSh3d 8.01 against 7.39 (wins 8%), sh3dCuts 7.65 against 5.83 (wins 24%); a 2-wall home
 * (299 bytes) 1.61 against 3.40 (loses 111%). The gate is 4,096 bytes: past every size measured to lose. Warm (the module
 * after its first call) it wins from 150 walls (384 against 428 µs) and is level at 50 walls (138 against 146 µs). Not
 * warmed, so no warm-up route for sh3d yet.
 */
export const SH3D_MODULE_MIN_BYTES = 4_096;

/**
 * A Sweet Home 3D home (.sh3d) as a MeshFile of its parts, in z-up millimetres: read in sh3d.wasm when `wasm` has the
 * module and the home is SH3D_MODULE_MIN_BYTES or more, else in TypeScript; the same parts either way. Throws an Error
 * for a library, a home saved before 5.3, or a file that is not a home.
 */
export function readSh3d(bytes: Uint8Array, name: string): MeshFile {
  const file = bytes.length >= SH3D_MODULE_MIN_BYTES ? wasm.call(0, [bytes, name, csgLimit()]) : NO_WASM;
  return file === NO_WASM ? readSh3dTs(bytes, name) : (flatWasmModel(file as MeshFile));
}

/** What the doors and windows of a home cut in its walls (read in sh3d.wasm past SH3D_MODULE_MIN_BYTES, else in TypeScript). */
export function sh3dCuts(bytes: Uint8Array, name: string): CutReport {
  const cuts = bytes.length >= SH3D_MODULE_MIN_BYTES ? wasm.call(1, [bytes, name, csgLimit()]) : NO_WASM;
  return cuts === NO_WASM ? sh3dCutsTs(bytes, name) : (cuts as CutReport);
}

/** The format with its reader: the home as a MeshFile of its parts, in the file's own unit (metres in the drawing). */
export const sh3d: FormatLib<MeshFile> = {
  ...sh3dSpec,
  read: (bytes, options) => readSh3d(bytes, options?.name ?? ""),
};
