// @rodeo.build/rhino: reads and writes Rhino .3dm files, McNeel's openNURBS archive, through rhino3dm (openNURBS compiled
// to WebAssembly, which the program loads and passes in). Read: the objects as parts, 2D shapes, blocks as symbols, layers as
// classes, breps (meshed by OpenCascade when a file keeps no render mesh), SubDs, hatches, dimensions and leaders, linetypes,
// layouts and named views. Write: a drawing's objects, textures and views as Rhino 2 to 8, or written back over the Rhino file
// the drawing was opened from. No DOM and no Node APIs in the code.

import type { FormatLib, ReadOptions, WriteOptions } from "@rodeo.build/format";
import type { FlatObject } from "@rodeo.build/vwx/scene3d";
import { rhinoSpec } from "./info.ts";
import { parse3dm, read3dmAll, type BrepMesher, type Rhino, type RhinoMeshFile } from "./read.ts";
import { export3dm, RHINO_DEFAULT, type RhinoModel, type RhinoOver, type RhinoVersion } from "./write.ts";

export { rhinoSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export { parse3dm, read3dm, read3dmAll, HIDDEN_TAG, type BrepMesher, type Read3dmStep, type Rhino, type RhinoMeshFile } from "./read.ts";
export { export3dm, rhinoTexturesOf, RHINO_DEFAULT, RHINO_VERSIONS, type RhinoModel, type RhinoOver, type RhinoVersion, type RhinoTexture } from "./write.ts";

/** What the Rhino reader takes: its options, and rhino3dm (loaded, or the function that loads it: the program holds its WebAssembly). */
export interface RhinoReadOptions extends ReadOptions {
  /** rhino3dm, loaded, or the function that loads it; a file can't be read without it */
  readonly rhino?: Rhino | (() => Promise<Rhino>);
  /** OpenCascade's mesher, for breps saved without a render mesh (called only when the file has some); left out, such breps are left out */
  readonly mesher?: () => Promise<BrepMesher>;
}

/** What the Rhino writer takes besides the model: rhino3dm (loaded), the 2D linework and the design's flat objects, the layers' names, and the file to write back over. */
export interface RhinoWriteOptions extends WriteOptions {
  /** rhino3dm, loaded; a file can't be written without it */
  readonly rhino?: Rhino;
  /** the flat objects written as curves (flatOf), with the contour curves of any site model */
  readonly flat?: readonly FlatObject[];
  /** each layer's name by its id */
  readonly layerNames?: ReadonlyMap<string, string>;
  /** the Rhino file a drawing was opened from, which the model is written back over */
  readonly over?: RhinoOver;
}

/** A Rhino file read as a mesh model: its parts, 2D shapes, blocks, layers, views and what it says about itself. */
async function readRhino(bytes: Uint8Array, options: RhinoReadOptions = {}): Promise<RhinoMeshFile> {
  const rhino = typeof options.rhino === "function" ? await options.rhino() : options.rhino;
  if (!rhino) throw new Error("reading a Rhino file needs rhino3dm: pass it, or a function that loads it, as options.rhino");
  return options.mesher ? read3dmAll(bytes, rhino, options.name ?? null, options.mesher) : parse3dm(bytes, rhino);
}

/** The Rhino file of a model, in `options.version` (Rhino 2 to 8; the newest by default), over `options.over` when given. */
function writeRhino(model: RhinoModel, options: RhinoWriteOptions = {}): Uint8Array {
  if (!options.rhino) throw new Error("writing a Rhino file needs rhino3dm: pass it as options.rhino");
  return export3dm(model, options.flat ?? [], options.layerNames ?? new Map(), options.rhino, (options.version ?? RHINO_DEFAULT) as RhinoVersion, options.over);
}

/** Rhino: read to a mesh model (a promise, as rhino3dm loads first), and written from a drawing's model. */
export const rhino: FormatLib<Promise<RhinoMeshFile>, RhinoModel> = {
  ...rhinoSpec,
  read: readRhino,
  write: writeRhino,
};
