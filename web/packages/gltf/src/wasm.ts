// The glTF reader's Rust (../rust, built to ../gltf.wasm): parseGltf and the meshopt decoders run there once the program
// hands this slot the module, and in read.ts and meshopt.ts until then or if it ever traps; the model is the same either way.
// The module answers the flat form itself (each part's xyz and starts), as read.ts gives it.

import { wasmSlot, type WasmSlot } from "@rodeo.build/format";

/**
 * Where gltf.wasm runs. Hand it the module once, compiled or as its bytes, before reading: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/gltf/gltf.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = wasmSlot();
