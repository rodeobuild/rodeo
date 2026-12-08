// @rodeo.build/obj: reads and writes Wavefront OBJ with its materials (.mtl), colours, textures, lines and points, and
// free-form curves and surfaces, from the text or a zip of it with its .mtl and pictures.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import { decodeText, type FormatLib, type MeshModel } from "@rodeo.build/format";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { parseObj, parseObjZip } from "./read.ts";
import { exportObjFile } from "./write.ts";
import { objSpec } from "./info.ts";

export { objSpec } from "./info.ts";
export { parseObj, parseObjZip, readObj, type ObjRead } from "./read.ts";
export { exportObj, exportObjFile, exportObjParts, objFiles, type ObjMesh, type ObjNames, type ObjOutput } from "./write.ts";

/**
 * The format with its reader (a MeshModel of the file's faces, lines and points; a zip is read as the OBJ in it with its
 * .mtl and pictures) and writer (every layer of the drawing's 3D model: the text, or a zip with its .mtl and pictures when
 * a mesh is textured).
 */
export const obj: FormatLib<MeshModel, VwxDocument> = {
  ...objSpec,
  read: (bytes, options) =>
    bytes[0] === 0x50 && bytes[1] === 0x4b ? parseObjZip(bytes) : parseObj(decodeText(bytes), options?.files, options?.name?.replace(/\.obj$/i, "")),
  write: (doc) => {
    const out = exportObjFile(doc, new Set(doc.layers().map((l) => l.id)), "model");
    return "zip" in out ? out.zip : new TextEncoder().encode(out.parts.join(""));
  },
};
