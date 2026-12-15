// The EMF, WMF and EMF+ readers' Rust (../rust, built to ../emf.wasm): readWmf (and, as they are ported, readEmf and
// plusOnlyFile) run there once the program hands this slot the module, and in TypeScript until then, or if the module ever
// traps; the page is the same to the bit either way.

import { wasmSlot, type WasmSlot, flatModelSlot } from "@rodeo.build/format";

/**
 * Where emf.wasm runs. Hand it the module once, compiled or as its bytes, before reading: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/emf/emf.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = flatModelSlot(wasmSlot());
