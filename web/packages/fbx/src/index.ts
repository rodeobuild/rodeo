// @rodeo.build/fbx: reads and writes Autodesk FBX, the exchange format Blender, 3ds Max, Maya, Revit, SketchUp, Unity and Unreal
// speak, binary or ASCII: meshes with their materials, colours, textures, lights and NURBS curves and surfaces, read; binary FBX
// 7.2 to 7.7 written from a drawing's 3D. No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { modelOf } from "@rodeo.build/vwx/scene3d";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { fbxSpec } from "./info.ts";
import { recordsOfFlat, type FlatRecords } from "./fbxFlat.ts";
import { fbxRecords as fbxRecordsTs, parseFbx as parseFbxTs, type Node } from "./read.ts";
import { moduleReadsRecords } from "./recordsRoute.ts";
import { WARM_FBX_74, WARM_FBX_75 } from "./warm.ts";
import { wasm } from "./wasm.ts";
import { exportFbx, type FbxVersion } from "./write.ts";

export { fbxSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export { exportFbx, FBX_DEFAULT, FBX_VERSIONS, type FbxVersion } from "./write.ts";

// The module's warm-up (format's WasmSlot.warmWith, run by formatWarm.ts while the user chooses a file): a made-up ASCII
// file of one mesh (an array and an index list) and two binary ones (warm.ts: 7.5 with zlib arrays, 7.4 raw), each read
// by parseFbx (operation 0, the editor's read) and by fbxRecords's operation 2, so their code is compiled, and the
// TypeScript around the call too, before a real file is read.
const WARM_FBX = Uint8Array.from(
  "; FBX 7.4.0 project file\nObjects:  {\n\tGeometry: 1, \"Geometry::Cube\", \"Mesh\" {\n\t\tVertices: *9 {\n\t\t\ta: 0,0,0,1,0,0,1,1,0\n\t\t}\n\t\tPolygonVertexIndex: *3 {\n\t\t\ta: 0,1,-3\n\t\t}\n\t}\n}\n",
  (c) => c.charCodeAt(0),
);
wasm.warmWith(
  () => [WARM_FBX, WARM_FBX_75, WARM_FBX_74].flatMap((b) => [[0, [b]] as const, [2, [b]] as const]),
  () => {
    for (const b of [WARM_FBX, WARM_FBX_75, WARM_FBX_74]) {
      void parseFbx(b);
      void wasm.call(2, [b]);
    }
  },
);

/** An FBX file's meshes, read in fbx.wasm when `wasm` has the module, else in TypeScript; the same MeshFile either way. */
export function parseFbx(bytes: Uint8Array): MeshFile {
  const file = wasm.call(0, [bytes]);
  return file === NO_WASM ? parseFbxTs(bytes) : (file as MeshFile);
}

/** Whether fbxRecords sends these bytes to fbx.wasm (recordsRoute.ts's gate). */
export function recordsRouted(bytes: Uint8Array): boolean {
  return wasm.inUse() && moduleReadsRecords(bytes, wasm.warm(2));
}

/**
 * The records of an FBX file, binary or ASCII, as the tree the file holds (for checks and censuses of what a file
 * has): read in fbx.wasm (operation 2, sent flat and made into the tree by fbxFlat.ts) when `wasm` has the module and
 * the file is one the module reads faster (recordsRoute.ts), else in TypeScript; the same tree, or the same error,
 * either way.
 */
export function fbxRecords(bytes: Uint8Array): Node[] {
  if (recordsRouted(bytes)) {
    const flat = wasm.call(2, [bytes]);
    if (flat !== NO_WASM) return recordsOfFlat(flat as FlatRecords, bytes);
  }
  return fbxRecordsTs(bytes);
}

/** The format with its reader (a MeshFile of the file's meshes, in millimetres) and writer (a binary FBX of the drawing's 3D, every layer, in `version`). */
export const fbx: FormatLib<MeshFile, VwxDocument> = {
  ...fbxSpec,
  read: (bytes) => parseFbx(bytes),
  write: (doc, options) => exportFbx(modelOf(doc, new Set(doc.layers().map((l) => l.id)), true), undefined, options?.version as FbxVersion | undefined),
};
