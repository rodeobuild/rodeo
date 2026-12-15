// The Blender reader's Rust (../rust, built to ../blend.wasm): parseBlend, blendMaterials and blendUvSums run there
// once a program hands this slot the module, and in read.ts until then or if it ever traps; the result is the same
// either way, to the bit.

import { wasmSlot, type WasmSlot, flatModelSlot } from "@rodeo.build/format";

/**
 * Where blend.wasm runs. Hand it the module once, compiled or as its bytes, before reading: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/blend/blend.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = flatModelSlot(wasmSlot());
