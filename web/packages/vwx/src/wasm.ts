// The drawing helpers' Rust (../rust, built to ../vwx.wasm): bounds, affine, attributes, hatch lines, markers, text lines
// and fills, shadows, plan lines, fonts and holes. The helpers run there once a program hands this slot the module, and
// in TypeScript until then, or if the module ever traps; the values are the same to the bit either way. Nothing routes
// through it yet: the writers call the TypeScript helpers.

import { wasmSlot, type WasmSlot, flatModelSlot } from "@rodeo.build/format";

/**
 * Where vwx.wasm runs. Hand it the module once, compiled or as its bytes: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/vwx/vwx.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = flatModelSlot(wasmSlot());
