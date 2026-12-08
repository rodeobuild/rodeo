// @rodeo.build/ply: reads and writes PLY polygon files (Stanford, 3D scanners, Blender, MeshLab), ASCII and binary,
// with vertex and face colours, texture coordinates, lines and point clouds.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import { plySpec } from "./info.ts";
import { parsePly } from "./read.ts";
import { exportPly, PLY_DEFAULT, PLY_VERSIONS, type PlyVersion } from "./write.ts";

export { plySpec } from "./info.ts";
export { parsePly } from "./read.ts";
export { exportPly, PLY_DEFAULT, PLY_VERSIONS, type PlyVersion } from "./write.ts";

/** The format with its reader (a MeshModel of the file's parts) and writer (binary or ASCII PLY 1.0 from a Model3D). */
export const ply: FormatLib = {
  ...plySpec,
  read: (bytes, options) => parsePly(bytes, options?.name ?? "", options?.files),
  write: (model, options) => exportPly(model, plyVersion(options?.version)),
};

/** The PLY version a writer was asked for; throws naming the ones there are when it isn't one. */
function plyVersion(id: string | undefined): PlyVersion {
  if (id === undefined) return PLY_DEFAULT;
  if ((PLY_VERSIONS as readonly string[]).includes(id)) return id as PlyVersion;
  throw new Error(`PLY is written as ${PLY_VERSIONS.join(" or ")}, not ${id}`);
}
