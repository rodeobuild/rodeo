// The Photoshop package's Rust, run in place of its TypeScript. The writers (write.ts, layerWriter.ts) run in
// psd.wasm (../rust, built to ../psd.wasm) once a program hands this slot the module, and in TypeScript until then or if
// the module ever traps or hands an input over; the bytes are the same either way.

import { wasmSlot, type WasmSlot } from "@rodeo.build/format";

/**
 * Where psd.wasm runs. Hand it the module once, compiled or as its bytes, before writing: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/psd/psd.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = wasmSlot();
