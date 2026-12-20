// The building package's Rust (../rust, built to ../building.wasm): each function ported there runs in the module once the
// program hands this slot it, and in TypeScript until then or if it ever traps; the values are the same to the bit.

import { wasmSlot, type WasmSlot } from "@rodeo.build/format";

/**
 * Where building.wasm runs. Hand it the module once, compiled or as its bytes: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/building/building.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = wasmSlot();
