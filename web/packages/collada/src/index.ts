// @rodeo.build/collada: reads and writes Collada (.dae, .zae) and Google Earth (.kmz) models: meshes with their
// materials, colours, pictures, groups and instances, read; written as Collada 1.4.1 (or 1.5.0) from a drawing's 3D.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import { baseKey, type FormatLib } from "@rodeo.build/format";
import { encodeParts } from "@rodeo.build/codecs";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { modelOf } from "@rodeo.build/vwx/scene3d";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import { colladaSpec } from "./info.ts";
import { decodeCollada, parseCollada, parseKmz, parseZae } from "./read.ts";
import { colladaModelOf, exportColladaParts, type ColladaVersion } from "./write.ts";

export { colladaSpec } from "./info.ts";
export { decodeCollada, parseCollada, parseKmz, parseZae } from "./read.ts";
export { COLLADA_DEFAULT, COLLADA_VERSIONS, colladaModelOf, exportCollada, exportColladaParts, type ColladaModel, type ColladaVersion } from "./write.ts";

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
    return parseCollada(decodeCollada(bytes), (path) => options?.files?.get(baseKey(path)));
  },
  write: (doc, options) => encodeParts(exportColladaParts(colladaModelOf(modelOf(doc, new Set(doc.layers().map((l) => l.id)), true), doc), undefined, options?.version as ColladaVersion | undefined)),
};
