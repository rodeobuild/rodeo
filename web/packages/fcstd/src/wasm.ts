// The FreeCAD reader's Rust (../rust, built to ../fcstd.wasm): documentOf reads a document's objects and views there once
// the program hands this slot the module, and in document.ts until then or if the module ever traps; the same document
// to the bit either way.

import { wasmSlot, type WasmSlot, flatModelSlot } from "@rodeo.build/format";

/**
 * Where fcstd.wasm runs. Hand it the module once, compiled or as its bytes, before reading: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/fcstd/fcstd.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = flatModelSlot(wasmSlot());
