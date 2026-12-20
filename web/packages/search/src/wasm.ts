// The search package's Rust (../rust, built to ../search.wasm): each function ported there runs in the module once the
// program hands this slot it, and in TypeScript until then or if it ever traps; the values are the same to the bit.

import { wasmSlot, type WasmSlot } from "@rodeo.build/format";

/**
 * Where search.wasm runs. Hand it the module once, compiled or as its bytes: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/search/search.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = wasmSlot();

// The warm-up (WasmSlot.warmWith): one tiny call of each operation, so its code is compiled before the first real call
// (a list of ten names ran 2.7 ms in the module on a first call against 0.9 ms in TypeScript, before this).
wasm.warmWith(() => [
  [1, ["wall", ["Wall", "Edit › Copy"]]],
  [101, ["=", Float64Array.of(1, 2), 1]],
]);
