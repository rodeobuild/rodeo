// @rodeo.build/maya: reads Autodesk Maya scenes, .ma (ASCII) and .mb (binary): polygon meshes and primitives with their
// transforms, instances and shading colours, as a MeshFile of parts. No DOM and no Node APIs: it runs the same in a
// browser, a worker, Node, Deno or Bun. Its reader is also in Rust (maya.wasm), which reads the same model faster
// once handed to `wasm` (see wasm.ts).

import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { isMayaBinary } from "./mayaBinary.ts";
import { mayaSpec } from "./info.ts";
import { sceneOfFlat, type FlatScene } from "./mayaFlat.ts";
import type { MayaScene } from "./mayaScene.ts";
import { mayaSceneOf as mayaSceneOfTs, parseMaya as parseMayaTs } from "./read.ts";
import { wasm } from "./wasm.ts";

export { mayaSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export * from "./read.ts";

/** The scene as a MeshFile of its parts, read from either form by its first bytes: in maya.wasm when `wasm` has the module, else in TypeScript; the same model either way. */
export function parseMaya(bytes: Uint8Array, name: string): MeshFile {
  const model = wasm.call(0, [bytes, name]);
  return model === NO_WASM ? parseMayaTs(bytes, name) : (model as MeshFile);
}

/**
 * The size from which mayaSceneOf reads an ASCII (.ma) file in maya.wasm (operation 1, the scene sent flat). A start-up
 * gate: the module's first call costs about 2.5 ms before any work (V8 compiling the code it reaches), and below this
 * size script-heavy text loses that first call (a 100 KB public sample: 3.8 against 2.8 ms), while warm the module wins
 * every ASCII file from about 50 KB. Measured in fresh Node processes (mayaRoute.check.ts): a 209 KB mesh grid 9.2 ms
 * against 11.5 first, 3.1 against 6.6 warm; 199 KB of scripts 4.1 against 6.8; the largest public sample, 374 KB, 11.7
 * against 17.1.
 */
export const MODULE_MIN_BYTES = 200_000;

/**
 * The same start-up gate for a binary (.mb) file, higher than the ASCII one. Binary scenes are now a flat scene like
 * ASCII's (scene.rs holds each node's short texts and up to three values inline, so the module makes about one
 * allocation a node, where it made 23): a binary scene's first call wins from about 140 KB (600 nodes) but by little
 * there (3.8 against 3.4 ms), and fresh-process medians near 200 KB flipped with the load. At 400 KB (1,700 nodes) the
 * first call is 5.1 against 7.1 ms, best of three, and warm the module with its glue takes 0.98 of read.ts's time at 1,000
 * nodes, 0.86 at 3,000 and 0.71 at 20,000 (33.6 against 44 ms warm: the module alone 18.5, its glue 13). Warm at 300
 * nodes it is level (1.01 times), which is under the 5% rule only just; the gate is set above it.
 */
export const MODULE_MIN_BYTES_BINARY = 400_000;

/** Whether mayaSceneOf reads these bytes in the module: an ASCII file of MODULE_MIN_BYTES or more, or a binary one of MODULE_MIN_BYTES_BINARY or more, with the module in use. */
export function mayaSceneRouted(bytes: Uint8Array): boolean {
  return wasm.inUse() && bytes.length >= (isMayaBinary(bytes) ? MODULE_MIN_BYTES_BINARY : MODULE_MIN_BYTES);
}

/** The scene a Maya file holds (ASCII or binary), before any geometry is worked out: read in maya.wasm (sent flat, made into the scene by mayaFlat.ts) when mayaSceneRouted, else in TypeScript; the same scene either way. */
export function mayaSceneOf(bytes: Uint8Array, name: string): MayaScene {
  const flat = mayaSceneRouted(bytes) ? wasm.call(1, [bytes, name]) : NO_WASM;
  return flat === NO_WASM ? mayaSceneOfTs(bytes, name) : sceneOfFlat(flat as FlatScene);
}

/** The format with its reader: the scene as a MeshFile of its parts, read from either form by its first bytes. */
export const maya: FormatLib<MeshFile> = {
  ...mayaSpec,
  read: (bytes, options) => parseMaya(bytes, options?.name ?? ""),
};
