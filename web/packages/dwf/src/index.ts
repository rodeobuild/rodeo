// Public entry point of the DWF package. `dwf` is its FormatLib: it reads an Autodesk DWF 6 or DWFx file into the DxfDrawing the
// editor places, one layout per sheet (the same model the DXF reader gives). The 3D sections are counted, not read. The readers
// below are the package's functions by their own names. No writer: the spec names no version it writes.

import type { DxfDrawing } from "@rodeo.build/dxf";
import type { FormatLib } from "@rodeo.build/format";
import { dwfSpec } from "./info.ts";
import { parseDwf } from "./read.ts";

export { dwfSpec } from "./info.ts";
export { parseDwf, readDwf, dwfDrawing, type DwfRead, type DwfPage, type DwfFormat } from "./read.ts";

/** Autodesk DWF and DWFx: read into a DxfDrawing, each sheet a layout. */
export const dwf: FormatLib<DxfDrawing> = {
  ...dwfSpec,
  read: (bytes) => parseDwf(bytes),
};
