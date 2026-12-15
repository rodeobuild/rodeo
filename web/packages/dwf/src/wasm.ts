// The DWF reader's Rust (../rust, built to ../dwf.wasm): parseDwf, readDwf and parsePathData run there once a program hands
// this slot the module, and in read.ts and dwfXps.ts until then or if it ever traps; the same values either way.

import { wasmSlot, type WasmSlot, flatModelSlot } from "@rodeo.build/format";

/**
 * Where dwf.wasm runs. Hand it the module once, compiled or as its bytes, before reading: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/dwf/dwf.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = flatModelSlot(wasmSlot());
