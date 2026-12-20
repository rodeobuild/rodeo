// @rodeo.build/fcstd: reads FreeCAD documents (.FCStd) as FreeCAD shows them: the visible objects, each a part named by its
// Label and coloured by its ShapeColor (per face by its DiffuseColor when it has one per face), placed under the containers
// that list it. Their shapes are meshed through OpenCascade (@rodeo.build/brep), which the program loads and passes in as its
// `load` option: nothing here loads WebAssembly from a path. No DOM and no Node APIs.

import type { FormatLib, ReadOptions } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import type { OcctLoader } from "@rodeo.build/brep";
import { fcstdSpec } from "./info.ts";
import { readFcstd } from "./read.ts";

export { fcstdSpec } from "./info.ts";
export { readFcstd, type FcstdOutcome } from "./read.ts";
export { wasm } from "./wasm.ts";

/** What the FreeCAD reader is given besides the bytes: OpenCascade's loader (a fresh instance for each batch of shapes). */
export interface FcstdReadOptions extends ReadOptions {
  readonly load?: OcctLoader;
}

/** FreeCAD documents: read through OpenCascade. A document this reader can't take throws with its reason. */
export const fcstd: FormatLib<Promise<MeshFile>> = {
  ...fcstdSpec,
  read: (bytes, options) => {
    const load = (options as FcstdReadOptions | undefined)?.load;
    if (!load) throw new Error("reading FreeCAD needs OpenCascade: pass its loader as the load option");
    return readFcstd(bytes, load).then((out) => {
      if ("refused" in out) throw new Error(out.refused);
      return out.file;
    });
  },
};
