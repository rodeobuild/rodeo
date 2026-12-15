// @rodeo.build/blend: reads Blender .blend files, from Blender 2.4x to 5.x, plain or compressed (zstd or gzip): meshes with their
// materials, textures, lights and views. No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { blendSpec } from "./info.ts";
import { blendMaterials as blendMaterialsTs, blendUvSums as blendUvSumsTs, parseBlend as parseBlendTs, type BlendMaterial } from "./read.ts";
import { wasm } from "./wasm.ts";

export { blendSpec } from "./info.ts";
export type { BlendMaterial } from "./read.ts";
export { wasm } from "./wasm.ts";

/** The file's whole read (read.ts's parseBlend): blend.wasm's when a program hands it over (wasm.ts), else the TypeScript's. */
export function parseBlend(bytes: Uint8Array): MeshFile {
  const file = wasm.call(0, [bytes]);
  return file === NO_WASM ? parseBlendTs(bytes) : (flatWasmModel(file as MeshFile));
}

/** The materials a file keeps (read.ts's blendMaterials), from the module or the TypeScript as parseBlend's. */
export function blendMaterials(bytes: Uint8Array): BlendMaterial[] {
  const ms = wasm.call(1, [bytes]);
  return ms === NO_WASM ? blendMaterialsTs(bytes) : (ms as BlendMaterial[]);
}

/** Each mesh object's first UV map summed (read.ts's blendUvSums), from the module or the TypeScript as parseBlend's. */
export function blendUvSums(bytes: Uint8Array): Record<string, number[]> {
  const sums = wasm.call(2, [bytes]);
  return sums === NO_WASM ? blendUvSumsTs(bytes) : (sums as Record<string, number[]>);
}

/** The format with its reader: a MeshFile of the file's mesh objects, their materials and textures. Blender files are not written. */
export const blend: FormatLib<MeshFile> = {
  ...blendSpec,
  read: (bytes) => parseBlend(bytes),
};
