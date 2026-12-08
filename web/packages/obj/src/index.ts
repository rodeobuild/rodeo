// @rodeo.build/obj: reads Wavefront OBJ with its materials (.mtl), colours, textures, lines and points, and
// free-form curves and surfaces, from the text or a zip of it with its .mtl and pictures.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import { decodeText, type FormatLib } from "@rodeo.build/format";
import { parseObj, parseObjZip } from "./read.ts";
import { objSpec } from "./info.ts";

export { objSpec } from "./info.ts";
export { parseObj, parseObjZip, readObj, type ObjRead } from "./read.ts";

/** The format with its reader (a MeshModel of the file's faces, lines and points; a zip is read as the OBJ in it with its .mtl and pictures). */
export const obj: FormatLib = {
  ...objSpec,
  read: (bytes, options) =>
    bytes[0] === 0x50 && bytes[1] === 0x4b ? parseObjZip(bytes) : parseObj(decodeText(bytes), options?.files, options?.name?.replace(/\.obj$/i, "")),
};
