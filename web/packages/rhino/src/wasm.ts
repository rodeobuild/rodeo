// The Rust (../rust, built to ../rhino.wasm): readRhinoPages, readProperties, readLinetypes and readMappings, and the
// writer's prismOf and flatOf (prism.ts, flat.ts), run there once a program hands this slot the module, and in
// TypeScript until then or if the module ever traps; the same values to the bit either way.

import { wasmSlot, type WasmSlot, flatModelSlot } from "@rodeo.build/format";

/**
 * Where rhino.wasm runs. Hand it the module once, compiled or as its bytes, before reading: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/rhino/rhino.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = flatModelSlot(wasmSlot());
