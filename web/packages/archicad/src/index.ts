// @rodeo.build/archicad: reads Archicad projects (.pln, .pla, .tpl, Archicad 17 and later) into a building model: stories, walls,
// slabs, roofs, beams, columns, stairs, railings, openings, meshes, morphs, zones, cameras, drafting and library parts. Library
// parts run their GDL scripts through the GDL interpreter (gdl/, which the reader imports and the package exports with it). Read
// only. No DOM and no Node APIs in the code: the bytes are the program's, read whole or by ranges.

import type { FormatLib, ReadOptions } from "@rodeo.build/format";
import { archicadSpec } from "./info.ts";
import { readArchicadModel, type ArchicadPictures } from "./model.ts";
import type { ArchicadModel } from "./building.ts";

export { archicadSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export { paletteOf, readArchicadModel, type ArchicadPictures } from "./model.ts";
export type { ArchicadModel } from "./building.ts";

/** What the Archicad reader takes besides the name: the program's decoder of the project's pictures. */
export interface ArchicadReadOptions extends ReadOptions {
  readonly pictures?: ArchicadPictures;
}

/** Archicad projects (.pln, .pla, .tpl): read into the building model, a promise. The pictures of its image fills and surface
 *  textures are decoded only when the program passes `pictures` (decoding needs a canvas, which the package has none of; the
 *  editor's is web/src/app/archicadPictures.ts); without it image fills keep their own colours and surfaces have no textures. */
export const archicad: FormatLib<Promise<ArchicadModel>> = {
  ...archicadSpec,
  read: (bytes, options?: ArchicadReadOptions) => readArchicadModel(async (offset, length) => bytes.subarray(offset, offset + length), bytes.length, options?.name ?? "", undefined, options?.pictures),
};
