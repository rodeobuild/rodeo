// The Revit readers' Rust (../rust, built to ../rvt.wasm): the partitions' inflate, the grid and level records read from
// them run there once a program hands this slot the module, and in TypeScript until then or if the module ever traps;
// the values are the same to the bit either way.

import { wasmSlot, type WasmSlot, flatModelSlot } from "@rodeo.build/format";

/**
 * Where rvt.wasm runs. Hand it the module once, compiled or as its bytes, before reading: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/rvt/rvt.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = flatModelSlot(wasmSlot());
