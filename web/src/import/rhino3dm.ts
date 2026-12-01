// rhino3dm (McNeel's openNURBS compiled to WebAssembly, MIT), which reads and writes Rhino .3dm
// files for import/rhino.ts and export/rhino.ts. Its script and WebAssembly (2.7 MB) load only
// when a .3dm file is imported or exported. Its memory grows to hold the file it works on and is
// never given back while it lives (reading a 180 MB model leaves it at 1 GB), so the editor lets
// go of it after each file (releaseRhino) and the next file starts it again.

import type { Rhino } from "./rhino.ts";

let loading: Promise<Rhino> | null = null;

/** rhino3dm, loaded and initialised, the same one until releaseRhino; a failed load is tried again next time. */
export function rhinoLib(): Promise<Rhino> {
  loading ??= (async () => {
    const { default: rhino3dm } = await import("rhino3dm/rhino3dm.module.js");
    const wasm = new URL("../../node_modules/rhino3dm/rhino3dm.wasm", import.meta.url).href;
    return (await rhino3dm({ locateFile: () => wasm })) as Rhino;
  })().catch((err: unknown) => {
    loading = null;
    throw err;
  });
  return loading;
}

/**
 * Lets go of rhino3dm, so the browser frees its memory once the work holding it is done; the next
 * rhinoLib() starts a new one. Call it when a file has been read or written, in a `finally`.
 */
export function releaseRhino(): void {
  loading = null;
}
