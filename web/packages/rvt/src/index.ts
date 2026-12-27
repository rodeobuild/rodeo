// @rodeo.build/rvt: reads Autodesk Revit files (.rvt projects, .rfa families, .rte and .rft templates). What a file says about
// itself (its release, project name, parameters, types, links) is read from its small streams; a project's building model
// (levels, walls, slabs, doors, windows, rooms, their bodies and property sets) through rvt-rs, a Rust reader compiled to
// WebAssembly. The program loads rvt-rs and passes the loaded module in (`options.rvt`), as the editor does. No DOM and no
// Node APIs in the code.

import { readCompoundFile } from "@rodeo.build/codecs";
import type { FormatLib, ReadOptions } from "@rodeo.build/format";
import type { BuildingModel } from "@rodeo.build/vwx/building";
import { rvtSpec } from "./info.ts";
import { revitBuilding } from "./rvtBuilding.ts";
import { readWith, type RvtModule } from "./rvtModel.ts";
import { gridsOfFile } from "./rvtRecordGrids.ts";
import { levelsOfFile } from "./rvtRecordLevels.ts";

export { rvtSpec, isRevitBytes } from "./info.ts";
export { wasm } from "./wasm.ts";
export { readRevit, isRevitName, isRevitModelName, type RevitFile, type RevitKind, type RevitParam, type RevitType, type RevitLink } from "./rvt.ts";
export { readWith, readPlainWith, readDetailWith, leftAsBoxes, readerTrapped, type RvtModule, type RvtRead, type RvtModel, type RvtEntity } from "./rvtModel.ts";
export { revitBuilding } from "./rvtBuilding.ts";

/** What the Revit reader takes: the loaded rvt-rs (its WebAssembly is the program's to load), and the file's name. */
export interface RvtReadOptions extends ReadOptions {
  /** rvt-rs, loaded: the module from its JavaScript build, initialised with its WebAssembly */
  readonly rvt: RvtModule;
}

/**
 * A Revit project read as the building model Rodeo imports: rvt-rs reads the model, then the grids and the levels are read
 * from the file's records where rvt-rs gives none (the 2016 to 2027 samples), and the IFC text of the model places the
 * openings in walls drawn as bodies. The records that can't be read are left out, as the editor's import leaves them.
 * Throws a plain sentence when the file isn't one rvt-rs can read.
 */
export async function readRevitBuilding(bytes: Uint8Array, options: RvtReadOptions): Promise<BuildingModel> {
  const reader = options.rvt;
  const name = options.name ?? "";
  const read = readWith(reader, bytes);
  let grids;
  try {
    grids = gridsOfFile(reader, bytes, readCompoundFile);
  } catch {
    grids = undefined;
  }
  let levels;
  if (!read.model.building_storeys.length) {
    try {
      levels = levelsOfFile(reader, bytes, readCompoundFile);
    } catch {
      levels = undefined;
    }
  }
  return revitBuilding(read, name, grids, levels, () => reader.modelToIfcStep(read.model));
}

/** Revit: read to its building model (a promise, as rvt-rs is loaded first). It is not written: Rodeo doesn't write Revit files. */
export const rvt: FormatLib<Promise<BuildingModel>> = {
  ...rvtSpec,
  read: (bytes, options) => readRevitBuilding(bytes, options as RvtReadOptions),
};
