// @rodeo.build/obj: reads and writes Wavefront OBJ with its materials (.mtl), colours, textures, lines and points, and
// free-form curves and surfaces, from the text or a zip of it with its .mtl and pictures.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun. Its reader is also in Rust
// (obj.wasm), which reads the same model once handed to `wasm` (see wasm.ts).

import { flatWasmModel } from "@rodeo.build/format";
import { decodeText, NO_WASM, type FormatLib, type MeshModel } from "@rodeo.build/format";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { parseObj as parseObjTs, parseObjZip as parseObjZipTs, readObj as readObjTs, type ObjRead } from "./read.ts";
import { wasm } from "./wasm.ts";
import { exportObjFile } from "./write.ts";
import { objSpec } from "./info.ts";

export { objSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export type { ObjRead } from "./read.ts";
export { exportObj, exportObjFile, exportObjParts, objFiles, type ObjMesh, type ObjNames, type ObjOutput } from "./write.ts";

/** The model of an OBJ text: read in obj.wasm when `wasm` has the module, else in TypeScript; the same model either way. */
export function parseObj(text: string, files?: ReadonlyMap<string, Uint8Array>, objName?: string): MeshModel {
  const model = wasm.call(0, [text, files, objName]);
  return model === NO_WASM ? parseObjTs(text, files, objName) : (flatWasmModel(model as MeshModel));
}

/** parseObj, also giving how many materials the `.mtl` libraries held. */
export function readObj(text: string, files?: ReadonlyMap<string, Uint8Array>, objName?: string): ObjRead {
  const out = wasm.call(1, [text, files, objName]);
  return out === NO_WASM ? readObjTs(text, files, objName) : (out as ObjRead);
}

/** An OBJ zip (the .obj with its .mtl and images), read as parseObj reads one. */
export function parseObjZip(bytes: Uint8Array): MeshModel {
  const model = wasm.call(2, [bytes]);
  return model === NO_WASM ? parseObjZipTs(bytes) : (flatWasmModel(model as MeshModel));
}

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
