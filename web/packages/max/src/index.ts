// @rodeo.build/max: reads 3ds Max scenes (.max, OLE compound files): editable meshes and poly objects placed by their
// controllers, primitives and spline shapes, and material colours, as a MeshFile of parts. No DOM and no Node APIs: it
// runs the same in a browser, a worker, Node, Deno or Bun. Its reader is also in Rust (max.wasm), which reads the same
// scene once handed to `wasm` (see wasm.ts).

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { maxSpec } from "./info.ts";
import { maxRelease as maxReleaseTs, readMax as readMaxTs, scanMax as scanMaxTs, type MaxRelease, type MaxScan } from "./read.ts";
import { wasm } from "./wasm.ts";

export { maxSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export { chunkCensus, readClassTable, type MaxClass, type MaxRelease, type MaxScan } from "./read.ts";

/** A .max scene as its MeshFile of parts: read in max.wasm when `wasm` has the module, else in TypeScript; the same scene either way. */
export function readMax(bytes: Uint8Array, name: string): MeshFile {
  const scene = wasm.call(0, [bytes, name]);
  return scene === NO_WASM ? readMaxTs(bytes, name) : (flatWasmModel(scene as MeshFile));
}

/** What a scan of a .max file's streams finds, read in max.wasm when `wasm` has the module, else in TypeScript. */
export function scanMax(bytes: Uint8Array): MaxScan {
  const scan = wasm.call(1, [bytes]);
  return scan === NO_WASM ? scanMaxTs(bytes) : (scan as MaxScan);
}

/** The release a summary stream names, read in max.wasm when `wasm` has the module, else in TypeScript. */
export function maxRelease(summary: Uint8Array): MaxRelease | null {
  const release = wasm.call(2, [summary]);
  return release === NO_WASM ? maxReleaseTs(summary) : (release as MaxRelease | null);
}

/** The format with its reader: the scene as a MeshFile of its parts. Refuses bytes that are not a 3ds Max scene. */
export const max: FormatLib<MeshFile> = {
  ...maxSpec,
  read: (bytes, options) => readMax(bytes, options?.name ?? ""),
};
