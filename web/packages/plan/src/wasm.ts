// The Chief Architect reader's Rust (../rust, built to ../plan.wasm): chiefPlanSave and chiefPlanRefusal run there once a
// program hands this slot the module, and in read.ts until then or if it ever traps; the same values either way.

import { wasmSlot, type WasmSlot, flatModelSlot } from "@rodeo.build/format";

/**
 * Where plan.wasm runs. Hand it the module once before reading: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/plan/plan.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = flatModelSlot(wasmSlot());
