// @rodeo.build/ply: reads and writes PLY polygon files (Stanford, 3D scanners, Blender, MeshLab), ASCII and binary,
// with vertex and face colours, texture coordinates, lines and point clouds.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib, type MeshModel } from "@rodeo.build/format";
import { plySpec } from "./info.ts";
import { parsePly as parsePlyTs } from "./read.ts";
import { wasm } from "./wasm.ts";
import { exportPly, PLY_DEFAULT, PLY_VERSIONS, type PlyVersion } from "./write.ts";

export { plySpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export { exportPly, MODULE_ASCII_MIN_NUMBERS, MODULE_ASCII_NUMBERS_PER_PIECE, MODULE_ASCII_WARM_MIN_NUMBERS, MODULE_BINARY_MIN_NUMBERS, MODULE_BINARY_WARM_MIN_NUMBERS, moduleWritesAscii, moduleWritesPly, plyFlat, PLY_DEFAULT, PLY_VERSIONS, type PlyVersion } from "./write.ts";

/** A PLY file's parts: read in ply.wasm when `wasm` has the module, else in TypeScript; the same model either way. */
export function parsePly(bytes: Uint8Array, name: string, files?: ReadonlyMap<string, Uint8Array>): MeshModel {
  const model = wasm.call(0, [bytes, name, files]);
  return model === NO_WASM ? parsePlyTs(bytes, name, files) : plyFromWasm(flatWasmModel(model as MeshModel));
}

/**
 * The model ply.wasm gives, as read.ts gives it: a point cloud's points come as one run of x, y, z (the compact form, as
 * a big run of objects costs more to hand over than to make), and each point's {at, tag} object is made here.
 */
export function plyFromWasm(model: MeshModel): MeshModel {
  const top = model.tree?.top;
  const run = top?.points as unknown as number[] | undefined;
  if (top && run && run.length && typeof run[0] === "number") {
    const points: { at: number[]; tag: string }[] = [];
    for (let i = 0; i + 2 < run.length; i += 3) points.push({ at: [run[i]!, run[i + 1]!, run[i + 2]!], tag: "Points" });
    top.points = points;
  }
  return model;
}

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
