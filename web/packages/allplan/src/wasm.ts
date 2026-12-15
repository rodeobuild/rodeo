// The Allplan reader's Rust (allplan.wasm, see ../rust) runs where this slot has the module: parseAllplan, readAllplan and
// readColourTable go there once a program hands it over, and in read.ts and allplanColours.ts until then or if it ever
// traps; the result is the same either way.

import { wasmSlot, type WasmSlot, flatModelSlot } from "@rodeo.build/format";

/**
 * Where allplan.wasm runs. Hand it the module once, compiled or as its bytes, before reading: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/allplan/allplan.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = flatModelSlot(wasmSlot());
