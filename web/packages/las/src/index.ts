// @rodeo.build/las: reads LAS point clouds (ASPRS 1.0 to 1.4), LAZ (LASzip, decoded with laz-perf) and COPC, into a point
// cloud (its positions, colours, intensities and classes, with the header kept). No DOM and no Node APIs in the code: a LAZ
// file is decoded by laz-perf, whose WebAssembly a browser program passes in as `wasm` (its URL); under Node laz-perf finds
// its own. exportLas (write.ts) writes a model's point clouds as LAS 1.2.

import { NO_WASM, type FormatLib, type ReadOptions } from "@rodeo.build/format";
import { lasSpec } from "./info.ts";
import { parseLas as parseLasTs, readLasFile as readLasFileTs, type LasCloud } from "./read.ts";
import { wasm } from "./wasm.ts";
import { exportLas, type LasWriteVersion } from "./write.ts";

export { lasSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export type { LasCloud, LasHeader } from "./read.ts";
export { cloudsOf, exportLas, LAS_WRITE_VERSIONS, type LasWriteVersion } from "./write.ts";

/** parseLas: a LAS file's point cloud, read in las.wasm when `wasm` has the module, else in TypeScript; the same cloud either way. */
export function parseLas(bytes: Uint8Array): LasCloud {
  const cloud = wasm.call(0, [bytes]);
  return cloud === NO_WASM ? parseLasTs(bytes) : (cloud as LasCloud);
}

/** readLasFile, with the LAS part (a LAZ file's decoded points too) read through the routed parseLas. */
export function readLasFile(bytes: Uint8Array, wasmUrl?: string): Promise<LasCloud> {
  return readLasFileTs(bytes, wasmUrl, parseLas);
}

/** What the LAS reader takes: its file options, and where laz-perf's WebAssembly file is (a browser's URL; left out under Node). */
export interface LasFileOptions extends ReadOptions {
  readonly wasm?: string;
}

/** LAS, LAZ and COPC: read to a point cloud (a promise, as a LAZ file is decoded first); a model's point clouds written as LAS 1.2. */
export const las: FormatLib<Promise<LasCloud>> = {
  ...lasSpec,
  read: (bytes, options) => readLasFile(bytes, (options as LasFileOptions | undefined)?.wasm),
  write: (model, options) => exportLas(model, (options?.version ?? "1.2") as LasWriteVersion),
};
