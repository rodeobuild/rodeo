// @rodeo.build/maya: reads Autodesk Maya scenes, .ma (ASCII) and .mb (binary): polygon meshes and primitives with their
// transforms, instances and shading colours, as a MeshFile of parts. No DOM and no Node APIs: it runs the same in a
// browser, a worker, Node, Deno or Bun. Its reader is also in Rust (maya.wasm), which reads the same model faster
// once handed to `wasm` (see wasm.ts).

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { mayaSpec } from "./info.ts";
import { sceneOfFlat, type FlatScene } from "./mayaFlat.ts";
import type { MayaScene } from "./mayaScene.ts";
import { mayaSceneOf as mayaSceneOfTs, parseMaya as parseMayaTs } from "./read.ts";
import { isMayaBinary } from "./mayaBinary.ts";
import { wasm } from "./wasm.ts";

export { mayaSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export * from "./read.ts";

/** The scene as a MeshFile of its parts, read from either form by its first bytes: in maya.wasm when `wasm` has the module, else in TypeScript; the same model either way. */
export function parseMaya(bytes: Uint8Array, name: string): MeshFile {
  const model = wasm.call(0, [bytes, name]);
  return model === NO_WASM ? parseMayaTs(bytes, name) : (flatWasmModel(model as MeshFile));
}

/**
 * The size from which mayaSceneOf reads a Maya ASCII file in maya.wasm (operation 1, the scene sent flat), measured in
 * fresh Node processes on 2026-12-14 (mayaRoute.check.ts, first calls the median of three): from here the module wins
 * the first call and warm calls on every input timed, made-up and public (a 209 KB mesh grid 9.2 ms against 11.5 first,
 * 3.1 against 6.6 warm; 199 KB of scripts 4.1 against 6.8; 2.7 MB of scripts 23 against 50; an 8.8 MB mesh 177 against
 * 293; the largest public sample, 374 KB, 11.7 against 17.1). Below it the module's first call, about 2.5 ms before any
 * work (V8 compiling the code it reaches), loses on files whose text is mostly long scripts (a 100 KB public sample: 3.8
 * against 2.8; 106 KB of made-up scripts 3.5 against 3.3), though warm it wins on every ASCII file from 50 KB. Binary
 * files (.mb) stay in TypeScript at every size: read.ts's chunk walk is light, and the module's scene (a String and an
 * index entry for each name, path and value) is about as slow to build as read.ts's whole reading, before its crossing
 * (20,000 nodes: 37 ms against 33 warm, 61 against 35 first; 1,000 nodes 1.5 against 1.2 warm).
 */
export const MODULE_MIN_BYTES = 200_000;

/** Whether mayaSceneOf reads these bytes in the module: a Maya ASCII file of MODULE_MIN_BYTES or more, with the module in use. */
export function mayaSceneRouted(bytes: Uint8Array): boolean {
  return wasm.inUse() && bytes.length >= MODULE_MIN_BYTES && !isMayaBinary(bytes);
}

/** The scene a Maya file holds (ASCII or binary), before any geometry is worked out: read in maya.wasm (sent flat, made into the scene by mayaFlat.ts) when mayaSceneRouted, else in TypeScript; the same scene either way. */
export function mayaSceneOf(bytes: Uint8Array, name: string): MayaScene {
  const flat = mayaSceneRouted(bytes) ? wasm.call(1, [bytes, name]) : NO_WASM;
  return flat === NO_WASM ? mayaSceneOfTs(bytes, name) : flatWasmModel(sceneOfFlat(flat as FlatScene));
}

/** The format with its reader: the scene as a MeshFile of its parts, read from either form by its first bytes. */
export const maya: FormatLib<MeshFile> = {
  ...mayaSpec,
  read: (bytes, options) => parseMaya(bytes, options?.name ?? ""),
};
