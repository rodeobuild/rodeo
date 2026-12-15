// The IFC converters' Rust (../rust, built to ../ifc.wasm): the converters and helpers run there once a program hands
// this slot the module, and in TypeScript until then, or if the module ever traps; the same values either way.

import { wasmSlot, type WasmSlot, flatModelSlot } from "@rodeo.build/format";

/**
 * Where ifc.wasm runs. Hand it the module once, compiled or as its bytes, before converting: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/ifc/ifc.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = flatModelSlot(wasmSlot());
