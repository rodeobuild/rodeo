// The codecs' Rust (../rust, built to ../codecs.wasm): each function ported there runs in the module once the program
// hands this slot it, and in TypeScript until then or if it ever traps; the values are the same to the bit.

import { wasmSlot, type WasmSlot, flatModelSlot } from "@rodeo.build/format";

/**
 * Where codecs.wasm runs. Hand it the module once, compiled or as its bytes: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/codecs/codecs.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = flatModelSlot(wasmSlot());
