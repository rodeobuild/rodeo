// The B-rep STEP writer's Rust (../rust, built to ../brep.wasm): writeBrep runs there once a program hands this slot
// the module, and in brepStep.ts's writeBrepTs until then or if it ever traps; the text is the same either way.

import { wasmSlot, type WasmSlot, flatModelSlot } from "@rodeo.build/format";

/**
 * Where brep.wasm runs. Hand it the module once, compiled or as its bytes, before writing: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/brep/brep.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = flatModelSlot(wasmSlot());
