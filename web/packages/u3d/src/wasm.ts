// The U3D reader's Rust (../rust, built to ../u3d.wasm): parseU3d, parsePdf3d and parsePrc run there once a program hands
// this slot the module, and in read.ts and prc.ts until then or if it ever traps; the same MeshFile to the bit either way.

import { wasmSlot, type WasmSlot, flatModelSlot } from "@rodeo.build/format";

/**
 * Where u3d.wasm runs. Hand it the module once before reading: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/u3d/u3d.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = flatModelSlot(wasmSlot());
