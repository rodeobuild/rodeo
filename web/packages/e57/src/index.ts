// @rodeo.build/e57: reads ASTM E57 point clouds: the points, colour and intensity of every scan, placed by its pose. The
// scans' XML is read with @rodeo.build/codecs. No DOM and no Node APIs. Its reader is also in Rust (e57.wasm), which
// reads the same cloud faster once handed to `wasm` (see wasm.ts).

import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { PointCloud } from "@rodeo.build/vwx/pointcloud";
import { e57Spec } from "./info.ts";
import { parseE57 as parseE57Ts } from "./read.ts";
import { wasm } from "./wasm.ts";

export { e57Spec } from "./info.ts";
export { wasm } from "./wasm.ts";

/** An E57 file's point cloud: read in e57.wasm when `wasm` has the module, else in TypeScript; the same cloud either way. */
export function parseE57(bytes: Uint8Array): PointCloud {
  const cloud = wasm.call(0, [bytes]);
  return cloud === NO_WASM ? parseE57Ts(bytes) : (cloud as PointCloud);
}

/** E57: read to a point cloud. Nothing is written. */
export const e57: FormatLib<PointCloud> = {
  ...e57Spec,
  read: (bytes) => parseE57(bytes),
};
