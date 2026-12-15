// The EPS reader's Rust (../rust, built to ../eps.wasm): readEps, epsiGrey, psPicture and ascii85 run there once a program
// hands this slot the module, and in TypeScript until then or if one ever traps; the results are the same to the bit.

import { wasmSlot, type WasmSlot, flatModelSlot } from "@rodeo.build/format";

/**
 * Where eps.wasm runs. Hand it the module once, compiled or as its bytes, before reading: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/eps/eps.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = flatModelSlot(wasmSlot());
