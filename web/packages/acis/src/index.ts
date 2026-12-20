// @rodeo.build/acis: reads ACIS solids, SAT text and SAB binary (Spatial's ACIS, and the ShapeManager solids AutoCAD
// keeps in its DWG and DXF files): each body's B-rep, meshed through OpenCascade. The program loads OpenCascade and
// passes it in (an occt-import-js loader); this package never loads it itself. No DOM and no Node APIs.

import type { FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { satSpec } from "./info.ts";
import { parseSat } from "./satFile.ts";
import type { OcctLoader } from "@rodeo.build/brep";

export { satSpec } from "./info.ts";
export { parseSat } from "./satFile.ts";
export { meshSolids } from "./solids.ts";
export { wasm } from "./wasm.ts";

/** What reading an ACIS file takes besides its bytes: OpenCascade, through its loader (the same one for the whole file). */
export interface AcisReadOptions {
  readonly occt: OcctLoader;
}

/** The format with its reader: a MeshFile of the file's bodies, one part per colour, in the file's own units; a promise, since OpenCascade loads. */
export const sat: FormatLib<Promise<MeshFile>> = {
  ...satSpec,
  read: (bytes, options) => {
    const occt = (options as Partial<AcisReadOptions> | undefined)?.occt;
    if (!occt) throw new Error("reading ACIS needs OpenCascade's loader, passed as occt");
    return parseSat(bytes, occt);
  },
};
