// The DWG file layer's Rust (../rust, built to ../dwg.wasm): the file, its sections, the header, the classes, the object
// map and the bit stream read there once a program hands this slot the module, and in read.ts until then or if it ever
// traps; the same values to the bit either way.

import { wasmSlot, type WasmSlot, flatModelSlot } from "@rodeo.build/format";

/**
 * Where dwg.wasm runs. Hand it the module once, compiled or as its bytes: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/dwg/dwg.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = flatModelSlot(wasmSlot());
