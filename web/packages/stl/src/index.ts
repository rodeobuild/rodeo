// @rodeo.build/stl: reads and writes STL, binary or ASCII, with the VisCAM, SolidView and Materialise colours.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun. Its reader is also in Rust
// (stl.wasm), which reads the same model faster once handed to `wasm` (see wasm.ts).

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
 * A binary file whose facet count fits its length exactly and is under 10,000 facets stays TypeScript: the module's call
 * costs about 2 microseconds, more than reading a few facets (1 facet: 1.7 us in TypeScript, 4.2 us through stl.wasm), and
 * from 10,000 facets the module wins (10,000: 1.16 ms in TypeScript, 1.08 ms; 80,000: 12.6 ms, 8.1 ms).
 */
export function parseStl(bytes: Uint8Array, name: string): MeshModel {
  if (bytes.length >= 84) {
    const facets = new DataView(bytes.buffer, bytes.byteOffset, 84).getUint32(80, true);
    if (84 + 50 * facets === bytes.length && facets < 10000) return parseStlTs(bytes, name);
  }
  const model = wasm.call(0, [bytes, name]);
  return model === NO_WASM ? parseStlTs(bytes, name) : (model as MeshModel);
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
