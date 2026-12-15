// @rodeo.build/stl: reads and writes STL, binary or ASCII, with the VisCAM, SolidView and Materialise colours.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun. Its reader is also in Rust
// (stl.wasm), which reads the same model faster once handed to `wasm` (see wasm.ts).

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib, type MeshModel } from "@rodeo.build/format";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { stlSpec } from "./info.ts";
import { parseStl as parseStlTs } from "./read.ts";
import { wasm } from "./wasm.ts";
import { exportStlAscii, exportStlBinary, stlMeshes } from "./write.ts";

export { stlSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export { exportStlAscii, exportStlAsciiParts, exportStlBinary, stlMeshes, stlTriangleCount } from "./write.ts";

/**
 * An STL file's triangles: read in stl.wasm when `wasm` has the module, else in TypeScript; the same model either way.
 * A binary file whose facet count fits its length exactly stays TypeScript: its facets are read straight from the bytes,
 * faster than the module's faces are handed across (80,000 facets: 10 ms in TypeScript, 17 ms through stl.wasm, where an
 * ASCII file of as many takes 178 ms and 137 ms).
 */
export function parseStl(bytes: Uint8Array, name: string): MeshModel {
  if (bytes.length >= 84 && 84 + 50 * new DataView(bytes.buffer, bytes.byteOffset, 84).getUint32(80, true) === bytes.length) return parseStlTs(bytes, name);
  const model = wasm.call(0, [bytes, name]);
  return model === NO_WASM ? parseStlTs(bytes, name) : (flatWasmModel(model as MeshModel));
}

/**
 * The format with its reader (a MeshModel of the file's triangles) and writer (every layer of the drawing's 3D model,
 * binary by default, ASCII with `version: "ascii"`).
 */
export const stl: FormatLib<MeshModel, VwxDocument> = {
  ...stlSpec,
  read: (bytes, options) => parseStl(bytes, options?.name ?? ""),
  write: (doc, options) => {
    const meshes = stlMeshes(doc, new Set(doc.layers().map((l) => l.id)));
    return options?.version === "ascii" ? new TextEncoder().encode(exportStlAscii(meshes, "Rodeo")) : exportStlBinary(meshes);
  },
};
