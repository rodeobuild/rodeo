// @rodeo.build/las: reads LAS point clouds (ASPRS 1.0 to 1.4), LAZ (LASzip, decoded with laz-perf) and COPC, into a point
// cloud (its positions, colours, intensities and classes, with the header kept). No DOM and no Node APIs in the code: a LAZ
// file is decoded by laz-perf, whose WebAssembly a browser program passes in as `wasm` (its URL); under Node laz-perf finds
// its own.

import type { FormatLib, ReadOptions } from "@rodeo.build/format";
import { lasSpec } from "./info.ts";
import { readLasFile, type LasCloud } from "./read.ts";

export { lasSpec } from "./info.ts";
export { parseLas, readLasFile, type LasCloud, type LasHeader } from "./read.ts";

/** What the LAS reader takes: its file options, and where laz-perf's WebAssembly file is (a browser's URL; left out under Node). */
export interface LasFileOptions extends ReadOptions {
  readonly wasm?: string;
}

/** LAS, LAZ and COPC: read to a point cloud (a promise, as a LAZ file is decoded first). Nothing is written. */
export const las: FormatLib<Promise<LasCloud>> = {
  ...lasSpec,
  read: (bytes, options) => readLasFile(bytes, (options as LasFileOptions | undefined)?.wasm),
};
