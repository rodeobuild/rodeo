// The QR encoder's Rust (../rust, built to ../qr.wasm): qrModules runs there once the program hands this slot the
// module, and in qrCode.ts until then or if it ever traps; the modules are the same to the bit either way.

import { wasmSlot, type WasmSlot } from "@rodeo.build/format";

/**
 * Where qr.wasm runs. Hand it the module once, compiled or as its bytes, before encoding: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/qr/qr.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = wasmSlot();
