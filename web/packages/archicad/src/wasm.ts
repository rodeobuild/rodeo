// The decoders' Rust (../rust, built to ../archicad.wasm): attributes, properties, Model View Options and renovation
// filters run there once a program hands this slot the module, and in TypeScript until then or if it ever traps; the
// values are the same to the bit either way.

import { wasmSlot, type WasmSlot, flatModelSlot } from "@rodeo.build/format";
import type { ObjectsByClass } from "./objects.ts";

/**
 * Where archicad.wasm runs. Hand it the module once, compiled or as its bytes, before reading: under Node
 * `await wasm.use(readFileSync(new URL(import.meta.resolve("@rodeo.build/archicad/archicad.wasm"))))`, in a browser
 * `await wasm.use(await (await fetch(url)).arrayBuffer())`. `wasm.use(null)` goes back to the TypeScript.
 */
export const wasm: WasmSlot = flatModelSlot(wasmSlot());

/**
 * The objects of the wanted classes, as the module takes them: a Map of class → [guid, payload] pairs, in the order
 * ObjectsByClass has them. Only those classes are sent: a big project's objects run to gigabytes.
 */
export function objectsFor(objects: ObjectsByClass, wanted: ReadonlySet<string>): Map<string, [string, Uint8Array][]> {
  const out = new Map<string, [string, Uint8Array][]>();
  for (const [cls, list] of objects) if (wanted.has(cls)) out.set(cls, list.map((o): [string, Uint8Array] => [o.guid, o.data]));
  return out;
}
