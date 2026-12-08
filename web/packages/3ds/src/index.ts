// @rodeo.build/3ds: reads and writes 3D Studio (.3ds) files: meshes with their materials and pictures, named cameras
// as views, and the mesh version 3 the writer makes. No DOM and no Node APIs: it runs the same in a browser, a worker,
// Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { threedsSpec } from "./info.ts";
import { parse3ds, parse3dsZip } from "./read.ts";
import { export3ds } from "./write.ts";

export { threedsSpec } from "./info.ts";
export { parse3ds, parse3dsZip } from "./read.ts";
export { export3ds } from "./write.ts";

/**
 * The format with its reader (a MeshFile of the file's parts) and writer (a 3DS file of the drawing's 3D, every layer).
 * A file named .zip is read as a zip of a 3DS with its pictures, as Rodeo's import does.
 */
export const threeds: FormatLib<MeshFile, VwxDocument> = {
  ...threedsSpec,
  read: (bytes, options) => (/\.zip$/i.test(options?.name ?? "") ? parse3dsZip(bytes) : parse3ds(bytes, options?.files)),
  write: (doc) => export3ds(doc, new Set(doc.layers().map((l) => l.id))),
};
