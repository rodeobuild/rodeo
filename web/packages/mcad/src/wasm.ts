// The CAD readers' byte work in Rust (../rust, built to ../mcad.wasm): the sniff before a format's module is loaded, the
// CATIA and Solid Edge probes and the Solid Edge transmit stream scan run there once the program hands this slot the
// module, and in their TypeScript until then or if the module ever traps; the same answers to the bit either way.

import { wasmSlot, type WasmSlot, flatModelSlot } from "@rodeo.build/format";

/**
 * Where mcad.wasm runs. Hand it the module once, compiled or as its bytes, before reading: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/mcad/mcad.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = flatModelSlot(wasmSlot());
