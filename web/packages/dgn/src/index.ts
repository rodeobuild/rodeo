// Public entry point of the DGN package. `dgn` is its FormatLib: it reads a MicroStation design file, V7 (parsed here) or V8 and its
// later editions (an OLE compound file, read through cadkit-wasm, which loads on first use), into the DxfDrawing the editor places,
// the same model the DXF reader gives. Both are read through one promise, since a V8 read loads cadkit-wasm first. The readers
// below are the package's functions by their own names.

import type { DxfDrawing } from "@rodeo.build/dxf";
import type { FormatLib } from "@rodeo.build/format";
import { dgnSpec } from "./info.ts";
import { isDgnV8, readDgnV8 } from "./dgnV8.ts";
import { parseDgn } from "./read.ts";

export { dgnSpec } from "./info.ts";
export { parseDgn, inspectDgn, type DgnInfo } from "./read.ts";
export { isDgnV8, readDgnV8, loadCadkit, cellNameOf, type DgnV8Info, type DgnV8Read } from "./dgnV8.ts";

/** MicroStation DGN, V7 and V8: read into a DxfDrawing (a promise, as the V8 reader loads cadkit-wasm first). */
export const dgn: FormatLib<Promise<DxfDrawing>> = {
  ...dgnSpec,
  read: async (bytes) => (isDgnV8(bytes) ? (await readDgnV8(bytes)).drawing : parseDgn(bytes)),
};
