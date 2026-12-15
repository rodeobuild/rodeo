// The PDF picture decoders' Rust (../rust, built to ../pdf.wasm): the fax, JBIG2, JPEG 2000, ICC and standard security
// routines run there once the program hands this slot the module, and in TypeScript until then or if it ever traps;
// the values are the same to the bit either way.

import { wasmSlot, type WasmSlot, flatModelSlot } from "@rodeo.build/format";

/**
 * Where pdf.wasm runs. Hand it the module once, compiled or as its bytes, before reading: under Node
 * `await wasm.use(readFileSync(new URL("../pdf.wasm", import.meta.url)))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = flatModelSlot(wasmSlot());
