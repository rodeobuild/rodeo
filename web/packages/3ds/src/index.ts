// @rodeo.build/3ds: reads and writes 3D Studio (.3ds) files: meshes with their materials and pictures, named cameras as views,
// and the mesh version 3 the writer makes. No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.
// The reader is also in Rust (3ds.wasm), which reads the same model faster once handed to `wasm` (see wasm.ts).

import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { threedsSpec } from "./info.ts";
import { parse3ds as parse3dsTs, parse3dsZip as parse3dsZipTs } from "./read.ts";
import { wasm } from "./wasm.ts";
import { export3ds } from "./write.ts";

export { threedsSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export { export3ds } from "./write.ts";

/** A 3DS file's parts: read in 3ds.wasm when `wasm` has the module, else in TypeScript; the same model either way. */
export function parse3ds(bytes: Uint8Array, files?: ReadonlyMap<string, Uint8Array>): MeshFile {
  const file = wasm.call(0, [bytes, files]);
  return file === NO_WASM ? parse3dsTs(bytes, files) : (file as MeshFile);
}

/**
 * parse3ds with yUpModel's turn made in the module (operation 3): the model in y up, its frame { mm: 1, yUp: true }. Without
 * the module the TypeScript model comes back with frame { mm: 1, yUp: false }, which yUpModel (sh3d) turns in TypeScript.
 */
export function parse3dsYUp(bytes: Uint8Array, files?: ReadonlyMap<string, Uint8Array>): MeshFile {
  const file = wasm.call(3, [bytes, files]);
  return file === NO_WASM ? { ...parse3dsTs(bytes, files), frame: { mm: 1, yUp: false } } : (file as MeshFile);
}

/** A zip of a 3DS with its pictures: as parse3ds, with the zip's first 3DS and its pictures beside it. */
export function parse3dsZip(bytes: Uint8Array): MeshFile {
  const file = wasm.call(1, [bytes]);
  return file === NO_WASM ? parse3dsZipTs(bytes) : (file as MeshFile);
}

/**
 * The format with its reader (a MeshFile of the file's parts) and writer (a 3DS file of the drawing's 3D, every layer).
 * A file named .zip is read as a zip of a 3DS with its pictures, as Rodeo's import does.
 */
export const threeds: FormatLib<MeshFile, VwxDocument> = {
  ...threedsSpec,
  read: (bytes, options) => (/\.zip$/i.test(options?.name ?? "") ? parse3dsZip(bytes) : parse3ds(bytes, options?.files)),
  write: (doc) => export3ds(doc, new Set(doc.layers().map((l) => l.id))),
};
