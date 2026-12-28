// @rodeo.build/gltf: reads and writes glTF 2.0 (.glb and .gltf): the scene's meshes placed by their nodes, materials,
// textures, vertex colours, lines and points, lights, cameras, meshopt and Draco compression and quantised attributes; a
// glTF 1.0 file is brought up to 2.0 first. Written as a binary glTF (.glb) from the drawing's 3D model. No DOM and no Node APIs: it runs the same in a browser, a worker,
// Node, Deno or Bun.

import { NO_WASM, type FormatLib, type MeshModel } from "@rodeo.build/format";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { dracoLoaded, hasDraco, loadDraco, undraco } from "./draco.ts";
import { fromGltf1, isGltf1 } from "./gltf1.ts";
import { type BasisFiles, basisLoaded, hasKtx2, loadBasis, unktx2 } from "./ktx2.ts";
import { gltfSpec } from "./info.ts";
import { parseGltf as parseGltfTs } from "./read.ts";
import { decodeExponential as decodeExponentialTs, decodeMeshopt as decodeMeshoptTs, decodeOctahedral as decodeOctahedralTs, decodeQuaternion as decodeQuaternionTs, type MeshoptMode } from "./meshopt.ts";
import { wasm } from "./wasm.ts";
import { exportGlb } from "./write.ts";

export { decodeDraco, dracoLoaded, type DracoGeometry, type DracoWant, hasDraco, loadDraco } from "./draco.ts";
export { gltfSpec } from "./info.ts";
export { type BasisFiles, basisLoaded, hasKtx2, ktx2ToPng, loadBasis } from "./ktx2.ts";
export { exportGlb, glbFlat, moduleWritesGlb, writeGlb } from "./write.ts";
export { wasm } from "./wasm.ts";

/**
 * A .glb, or a .gltf whose buffers are data: URIs or files given beside it (`files`, by lower-case base name). Read in
 * gltf.wasm once `wasm` has the module, else in TypeScript (read.ts); the same model either way. A refusal is a plain
 * Error with the same message either way. Draco geometry is read once loadDraco has been called, and KTX2 pictures once
 * loadBasis has: readGltf does both.
 */
export function parseGltf(bytes: Uint8Array, files?: ReadonlyMap<string, Uint8Array>, facesOnly = false): MeshModel {
  let plain = bytes;
  if (isGltf1(plain)) plain = fromGltf1(plain) ?? plain;
  if (dracoLoaded() && hasDraco(plain)) plain = undraco(plain, files);
  if (basisLoaded() && hasKtx2(plain)) plain = unktx2(plain, files);
  const model = wasm.call(0, [plain, files ?? null, facesOnly]);
  return model === NO_WASM ? parseGltfTs(plain, files, facesOnly) : (model as MeshModel);
}

/**
 * parseGltf, with the Draco decoder started first for a file that needs it: `draco` is where a browser program serves
 * draco3d's draco_decoder.wasm (its URL), and is left out under Node. `basis` gets the Basis Universal transcoder for a
 * file with KTX2 pictures; without it, or if it won't start, the model opens without those pictures, with a warning.
 */
export async function readGltf(bytes: Uint8Array, files?: ReadonlyMap<string, Uint8Array>, draco?: string, basis?: () => Promise<BasisFiles>): Promise<MeshModel> {
  if (hasDraco(bytes)) await loadDraco(draco);
  if (basis && hasKtx2(bytes)) {
    try {
      await loadBasis(await basis());
    } catch {
      // the reader warns of the pictures it can't show
    }
  }
  return parseGltf(bytes, files);
}

/** The meshopt decoders (meshopt.ts), read in gltf.wasm once `wasm` has the module, else in TypeScript; the same bytes either way. */
export function decodeMeshopt(mode: MeshoptMode, count: number, stride: number, src: Uint8Array): Uint8Array {
  const out = wasm.call(1, [mode, count, stride, src]);
  return out === NO_WASM ? decodeMeshoptTs(mode, count, stride, src) : (out as Uint8Array);
}

export function decodeExponential(bytes: Uint8Array): Uint8Array {
  const out = wasm.call(2, [bytes]);
  return out === NO_WASM ? decodeExponentialTs(bytes) : (out as Uint8Array);
}

export function decodeOctahedral(bytes: Uint8Array, stride: number): Uint8Array {
  const out = wasm.call(3, [bytes, stride]);
  return out === NO_WASM ? decodeOctahedralTs(bytes, stride) : (out as Uint8Array);
}

export function decodeQuaternion(bytes: Uint8Array): Uint8Array {
  const out = wasm.call(4, [bytes]);
  return out === NO_WASM ? decodeQuaternionTs(bytes) : (out as Uint8Array);
}

/** The format with its reader (a MeshModel of the scene, with its tree of parts and symbols) and writer (every layer of the drawing's 3D model as a .glb). */
export const gltf: FormatLib<MeshModel, VwxDocument> = {
  ...gltfSpec,
  read: (bytes, options) => parseGltf(bytes, options?.files),
  write: (doc) => exportGlb(doc, new Set(doc.layers().map((l) => l.id))),
};
