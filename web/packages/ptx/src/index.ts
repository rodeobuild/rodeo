// @rodeo.build/ptx: reads the text point clouds, Leica Cyclone PTX (every scan's points through its pose matrix), PTS and
// XYZ, into a point cloud. Nothing is written. No DOM and no Node APIs.

import type { FormatLib } from "@rodeo.build/format";
import type { PointCloud } from "@rodeo.build/vwx/pointcloud";
import { ptsSpec, ptxSpec, xyzSpec } from "./info.ts";
import { parsePts, parsePtx, parseXyz } from "./read.ts";

export { ptsSpec, ptxSpec, xyzSpec } from "./info.ts";
export { parsePts, parsePtx, parseXyz } from "./read.ts";

/** PTX: read to a point cloud. Nothing is written. */
export const ptx: FormatLib<PointCloud> = { ...ptxSpec, read: (bytes) => parsePtx(bytes) };
/** PTS: read to a point cloud. Nothing is written. */
export const pts: FormatLib<PointCloud> = { ...ptsSpec, read: (bytes) => parsePts(bytes) };
/** XYZ (and ASCII .asc): read to a point cloud. Nothing is written. */
export const xyz: FormatLib<PointCloud> = { ...xyzSpec, read: (bytes) => parseXyz(bytes) };
