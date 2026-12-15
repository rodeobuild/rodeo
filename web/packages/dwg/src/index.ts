// Public entry point of the DWG package. `dwg` is its FormatLib: it reads an AutoCAD DWG, from Release 9 to 2018, into the
// DxfDrawing the editor places (its model space, or its paper space when that is empty), the same model the DXF reader gives.
// Its pictures come from `options.files`, keyed by their base names. The DWG writer (write.ts) is not offered yet, so the spec
// names no version it writes and `dwg` has no `write`. The readers and writers below are its functions by their own names.

import type { FormatLib } from "@rodeo.build/format";
import { dwgSpec } from "./info.ts";
import { type DwgDrawing, parseDwg } from "./read.ts";

export { dwgSpec } from "./info.ts";
export { parseDwg, parseDwgWasm, dwgRoutes, DWG_MIN_BYTES, DWG_WARM_MIN_BYTES, XREF_SHARE, isDwg, dwgSource, dwgXrefSource, xrefSourceFor, dwgDxfXrefSource, dxfXrefSourceFor, fileInfoOf, dwgAcisObjects, dwgAttdefs, dwgHeaderOf, dwgMlineStyles, headerVariablesOf, crcFailuresOf, Bits, type DwgDrawing } from "./read.ts";
export { exportDwg, dwgFromDxf, type DwgWriteReport } from "./write.ts";

/** AutoCAD DWG: read into a DxfDrawing (a DwgDrawing, which adds what the file says of itself). */
export const dwg: FormatLib<DwgDrawing> = {
  ...dwgSpec,
  read: (bytes, options) => {
    const images = new Map([...(options?.files ?? [])].map(([name, data]) => [name.toUpperCase(), data] as const));
    return parseDwg(bytes, new Map(), images);
  },
};

export { wasm } from "./wasm.ts";
