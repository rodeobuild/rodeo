// @rodeo.build/e57: reads ASTM E57 point clouds: the points, colour and intensity of every scan, placed by its pose. The
// scans' XML is read with @rodeo.build/codecs. No DOM and no Node APIs.

import type { FormatLib } from "@rodeo.build/format";
import type { PointCloud } from "@rodeo.build/vwx/pointcloud";
import { e57Spec } from "./info.ts";
import { parseE57 } from "./read.ts";

export { e57Spec } from "./info.ts";
export { parseE57 } from "./read.ts";

/** E57: read to a point cloud. Nothing is written. */
export const e57: FormatLib<PointCloud> = {
  ...e57Spec,
  read: (bytes) => parseE57(bytes),
};
