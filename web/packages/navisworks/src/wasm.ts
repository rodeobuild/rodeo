// The Navisworks reader's Rust (../rust, built to ../navisworks.wasm): the sections, the directory, the model and the
// federation list run there once a program hands this slot the module, and in read.ts until then or if it ever traps;
// the same values either way.

import { wasmSlot, type WasmSlot, flatModelSlot } from "@rodeo.build/format";

/**
 * Where navisworks.wasm runs. Hand it the module once, compiled or as its bytes, before reading: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/navisworks/navisworks.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = flatModelSlot(wasmSlot());
