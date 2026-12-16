// @rodeo.build/collada: reads and writes Collada (.dae, .zae) and Google Earth (.kmz) models: meshes with their
// materials, colours, pictures, groups and instances, read; written as Collada 1.4.1 (or 1.5.0) from a drawing's 3D.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun. Its reader is also in Rust
// (collada.wasm), which reads the same model faster once handed to `wasm` (see wasm.ts).

import { baseKey, NO_WASM, type FormatLib } from "@rodeo.build/format";
import { encodeParts } from "@rodeo.build/codecs";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { modelOf } from "@rodeo.build/vwx/scene3d";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { colladaSpec } from "./info.ts";
import {
  decodeCollada as decodeColladaTs,
  parseCollada as parseColladaTs,
  parseKmz as parseKmzTs,
  parseZae as parseZaeTs,
} from "./read.ts";
import { wasm } from "./wasm.ts";
import { colladaModelOf, exportColladaParts, type ColladaVersion } from "./write.ts";

export { colladaSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export { colladaModelOf, exportCollada, exportColladaParts, COLLADA_DEFAULT, COLLADA_VERSIONS, type ColladaModel, type ColladaVersion } from "./write.ts";

/** The text of a Collada file's bytes (UTF-8, or UTF-16 by its byte order mark). */
export function decodeCollada(bytes: Uint8Array): string {
  const text = wasm.call(0, [bytes]);
  return text === NO_WASM ? decodeColladaTs(bytes) : (text as string);
}

/**
 * Collada text: the model it names, its pictures by `pictures` (the bytes of a texture's path, relative to the file).
 * A function cannot cross into WebAssembly, so only `parseColladaFiles` (the picked files as a Map) is read there.
 */
export function parseCollada(text: string, pictures?: (path: string) => Uint8Array | undefined): MeshFile {
  if (pictures) return parseColladaTs(text, pictures);
  return parseColladaFiles(text);
}

/** parseCollada with the picked files as a Map keyed by base name, lower case (a texture is found by baseKey of its
 * path): read in collada.wasm when `wasm` has the module. */
export function parseColladaFiles(text: string, files?: ReadonlyMap<string, Uint8Array>): MeshFile {
  const model = wasm.call(1, [text, files ?? new Map()]);
  return model === NO_WASM ? parseColladaTs(text, (path) => files?.get(baseKey(path))) : (model as MeshFile);
}

/** A KMZ: the Collada model its doc.kml names, with its pictures from the archive. */
export function parseKmz(bytes: Uint8Array): MeshFile {
  const model = wasm.call(2, [bytes]);
  return model === NO_WASM ? parseKmzTs(bytes) : (model as MeshFile);
}

/**
 * parseKmz with yUpModel's turn made in the module (operation 6): a z-up model that is not a tree comes back turned, its
 * frame { mm, yUp: true }; any other model as parseKmz gives it. Without the module, the TypeScript model as it is read.
 */
export function parseKmzYUp(bytes: Uint8Array): MeshFile {
  const model = wasm.call(6, [bytes]);
  return model === NO_WASM ? parseKmzTs(bytes) : (model as MeshFile);
}

/** A ZAE: the Collada model its manifest names, with its pictures from the archive. */
export function parseZae(bytes: Uint8Array): MeshFile {
  const model = wasm.call(3, [bytes]);
  return model === NO_WASM ? parseZaeTs(bytes) : (model as MeshFile);
}

/**
 * The format with its reader (a MeshFile: a .zae is read as its package, a .kmz as its KML, a .dae as XML, its pictures
 * looked up by base name in `files`) and writer (a Collada package of the drawing's 3D, every layer, in `version`).
 */
export const collada: FormatLib<MeshFile, VwxDocument> = {
  ...colladaSpec,
  read: (bytes, options) => {
    const name = options?.name ?? "";
    if (/\.zae$/i.test(name)) return parseZae(bytes);
    if (/\.kmz$/i.test(name)) return parseKmz(bytes);
    return parseColladaFiles(decodeCollada(bytes), options?.files);
  },
  write: (doc, options) => encodeParts(exportColladaParts(colladaModelOf(modelOf(doc, new Set(doc.layers().map((l) => l.id)), true), doc), undefined, options?.version as ColladaVersion | undefined)),
};
