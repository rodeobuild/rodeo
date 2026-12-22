// The booleans' WebAssembly (@rodeo.build/vwx's csg.wasm, built from packages/vwx/rust/csg) for the page and the
// import workers that cut solids (Archicad, Revit), and for the converter: fetched beside the editor's bundle and handed to csg.ts once.
// Until it is in, and if it never comes, csg.ts's TypeScript does the work, at most MAX_CSG_TRIANGLES at a time.

import { useCsgWasm } from "@rodeo.build/vwx/csg";
import { moduleBytes } from "./formatWasm.ts";

let loading: Promise<void> | null = null;

/** Starts the booleans' WebAssembly, once; settles when it is in use or has failed (the TypeScript then stays), never throws. */
export function loadCsgWasm(): Promise<void> {
  loading ??= moduleBytes(new URL("../../packages/vwx/csg.wasm", import.meta.url))
    .then((bytes) => useCsgWasm(bytes))
    .catch((err: unknown) => console.warn("Solid cuts stay on the slower TypeScript:", err));
  return loading;
}
