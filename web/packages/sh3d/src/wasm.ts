// The Sweet Home 3D reader's Rust (../rust, built to ../sh3d.wasm): readSh3d and sh3dCuts run there once the program hands
// this slot the module, and in read.ts until then or if it ever traps; the parts are the same to the bit either way.

import { wasmSlot, type WasmSlot, flatModelSlot } from "@rodeo.build/format";

/**
 * Where sh3d.wasm runs. Hand it the module once, compiled or as its bytes, before reading: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/sh3d/sh3d.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = flatModelSlot(wasmSlot());
