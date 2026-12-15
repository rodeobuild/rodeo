// @rodeo.build/u3d: reads U3D (ECMA-363) files, and the 3D models inside PDFs (their U3D streams), with their materials' colours.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun. Its readers are also in Rust
// (u3d.wasm), which give the same MeshFile once handed to `wasm` (see wasm.ts).

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { u3dSpec } from "./info.ts";
import { parsePdf3d as parsePdf3dTs, parseU3d as parseU3dTs } from "./read.ts";
import { wasm } from "./wasm.ts";

export { u3dSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export * from "./read.ts";

/** A U3D file's reading, in u3d.wasm when `wasm` has the module, else in TypeScript; the same MeshFile either way. */
export function parseU3d(bytes: Uint8Array): MeshFile {
  const file = wasm.call(0, [bytes]);
  return file === NO_WASM ? parseU3dTs(bytes) : (flatWasmModel(file as MeshFile));
}

/** A PDF's 3D model, in u3d.wasm when `wasm` has the module, else in TypeScript; the same MeshFile either way. */
export function parsePdf3d(bytes: Uint8Array, name: string): MeshFile {
  const file = wasm.call(1, [bytes, name]);
  return file === NO_WASM ? parsePdf3dTs(bytes, name) : (flatWasmModel(file as MeshFile));
}

/** The format with its reader: a .u3d file as its MeshFile, or a PDF's 3D model (its U3D streams) when the bytes are a PDF. */
export const u3d: FormatLib<MeshFile> = {
  ...u3dSpec,
  read: (bytes, options) => (bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 ? parsePdf3d(bytes, options?.name ?? "") : parseU3d(bytes)),
};
