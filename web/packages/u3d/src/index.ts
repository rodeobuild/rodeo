// @rodeo.build/u3d: reads U3D (ECMA-363) files, and the 3D models inside PDFs (their U3D streams), with their materials' colours.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { u3dSpec } from "./info.ts";
import { parsePdf3d, parseU3d } from "./read.ts";

export { u3dSpec } from "./info.ts";
export * from "./read.ts";

/** The format with its reader: a .u3d file as its MeshFile, or a PDF's 3D model (its U3D streams) when the bytes are a PDF. */
export const u3d: FormatLib<MeshFile> = {
  ...u3dSpec,
  read: (bytes, options) => (bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 ? parsePdf3d(bytes, options?.name ?? "") : parseU3d(bytes)),
};
