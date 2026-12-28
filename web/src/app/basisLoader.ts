// The Basis Universal transcoder that three.js ships, for a glTF's KTX2 pictures: Vite serves its two files from
// node_modules, and the command line carries them beside its bundle. Read only when a file has such a picture.

import { moduleBytes } from "./formatWasm.ts";

/** The transcoder's script and WebAssembly, as loadBasis takes them. */
export async function basisFiles(): Promise<{ script: Uint8Array; wasm: Uint8Array }> {
  const bytes = async (url: URL): Promise<Uint8Array> => new Uint8Array((await moduleBytes(url)) as ArrayBuffer);
  const [script, wasm] = await Promise.all([
    bytes(new URL("../../node_modules/three/examples/jsm/libs/basis/basis_transcoder.js", import.meta.url)),
    bytes(new URL("../../node_modules/three/examples/jsm/libs/basis/basis_transcoder.wasm", import.meta.url)),
  ]);
  return { script, wasm };
}
