// @rodeo.build/skp: reads and writes SketchUp's .skp files through openskp, an MIT reader and writer worked out from the
// files themselves (no SketchUp SDK), which is plain JavaScript with no WebAssembly. Read: components as symbols, groups,
// materials and textures, tags, views, dimensions, texts and the location (from SketchUp 2021's zip container and the
// MFC archives before it). Write: a drawing's model as SketchUp 2013 to 2020 (the default, 2017) or 2025. No DOM and no
// Node APIs in the code.

import type { FormatLib } from "@rodeo.build/format";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import type { FlatObject } from "@rodeo.build/vwx/scene3d";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { skpSpec } from "./info.ts";
import { parseSkp } from "./read.ts";
import type { SkpLocation } from "./skpGeo.ts";
import { exportSkp, SKP_DEFAULT, type SkpVersion } from "./write.ts";

export { skpSpec } from "./info.ts";
export { parseSkp } from "./read.ts";
export { wasm } from "./wasm.ts";
export { readSkpLocation, skpGeoreference, type SkpLocation } from "./skpGeo.ts";
export { exportSkp, SKP_DEFAULT, SKP_VERSIONS, type SkpFile, type SkpVersion } from "./write.ts";

/** A drawing to write as a SketchUp file: the drawing, the design layers written, and the flat objects (its 2D linework and 3D objects) it draws. */
export interface SkpDrawing {
  readonly doc: VwxDocument;
  readonly layerIds: ReadonlySet<string>;
  readonly flat?: readonly FlatObject[];
}

/** The format with its reader (a mesh model of the file, in inches and z up) and its writer (a drawing's model, in the version asked for). */
export const skp: FormatLib<MeshFile & { location?: SkpLocation }, SkpDrawing> = {
  ...skpSpec,
  read: (bytes) => parseSkp(bytes),
  write: (drawing, options) => exportSkp(drawing.doc, drawing.layerIds, drawing.flat ?? [], (options?.version ?? SKP_DEFAULT) as SkpVersion).bytes,
};
