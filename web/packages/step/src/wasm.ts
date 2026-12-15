// The STEP reader's Rust (../rust, built to ../step.wasm): the text side of reading a STEP file runs there once a program
// hands this slot the module, and in read.ts until then or if it ever traps; the batches are the same to the bit either way.

import { wasmSlot, type WasmSlot, flatModelSlot } from "@rodeo.build/format";

/**
 * Where step.wasm runs. Hand it the module once, compiled or as its bytes, before reading: under Node
 * `await wasm.use(readFileSync(new URL("../step.wasm", import.meta.url)))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = flatModelSlot(wasmSlot());
