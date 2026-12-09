// @rodeo.build/fbx: reads and writes Autodesk FBX, the exchange format Blender, 3ds Max, Maya, Revit, SketchUp, Unity and Unreal
// speak, binary or ASCII: meshes with their materials, colours, textures, lights and NURBS curves and surfaces, read; binary FBX
// 7.2 to 7.7 written from a drawing's 3D. No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { modelOf } from "@rodeo.build/vwx/scene3d";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { fbxSpec } from "./info.ts";
import { parseFbx as parseFbxTs } from "./read.ts";
import { wasm } from "./wasm.ts";
import { exportFbx, type FbxVersion } from "./write.ts";

export { fbxSpec } from "./info.ts";
export { fbxRecords } from "./read.ts";
export { wasm } from "./wasm.ts";
export { exportFbx, FBX_DEFAULT, FBX_VERSIONS, type FbxVersion } from "./write.ts";

/** An FBX file's meshes, read in fbx.wasm when `wasm` has the module, else in TypeScript; the same MeshFile either way. */
export function parseFbx(bytes: Uint8Array): MeshFile {
  const file = wasm.call(0, [bytes]);
  return file === NO_WASM ? parseFbxTs(bytes) : (file as MeshFile);
}

/** The format with its reader (a MeshFile of the file's meshes, in millimetres) and writer (a binary FBX of the drawing's 3D, every layer, in `version`). */
export const fbx: FormatLib<MeshFile, VwxDocument> = {
  ...fbxSpec,
  read: (bytes) => parseFbx(bytes),
  write: (doc, options) => exportFbx(modelOf(doc, new Set(doc.layers().map((l) => l.id)), true), undefined, options?.version as FbxVersion | undefined),
};
