// OpenCascade (@rodeo.build/brep's loadOcct) for the editor and the converter's page: loaded once, its WebAssembly
// beside the editor's bundle, and let go of when a file has been read so the browser frees its memory.

import { loadOcct, type Occt } from "@rodeo.build/brep";
import { withWasm } from "./formatWasm.ts";

let loading: Promise<Occt> | null = null;

/**
 * occt-import-js, loaded and initialised once, its WebAssembly beside the editor's bundle; a failed load is tried again next
 * time. brep.wasm is handed over beside it, so the STEP text meshBreps gives OpenCascade is written in Rust (a 10,000-face
 * solid in 76 ms against 169).
 */
export function occtLib(): Promise<Occt> {
  loading ??= Promise.all([
    loadOcct(new URL("../../node_modules/occt-import-js/dist/occt-import-js.wasm", import.meta.url).href),
    withWasm(import("@rodeo.build/brep"), "brep"),
  ])
    .then(([lib]) => lib)
    .catch((err: unknown) => {
      loading = null;
      throw err;
    });
  return loading;
}

/**
 * Lets go of occt-import-js, so the browser frees its memory once the work holding it is done: it
 * grows to hold the file being read and is never given back while it lives. The next occtLib()
 * starts a new one. Call it when a file has been read, in a `finally`.
 */
export function releaseOcct(): void {
  loading = null;
}
