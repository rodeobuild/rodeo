// Public entry point of the DWF package. `dwf` is its FormatLib: it reads an Autodesk DWF 6 or DWFx file into the DxfDrawing the
// editor places, one layout per sheet (the same model the DXF reader gives). The 3D sections are counted, not read. The readers
// below are the package's functions by their own names and run in read.ts; readDwfWasm and parseDwfWasm are the same readers
// in dwf.wasm (its Rust) once `wasm` has the module, with the same values. No writer: the spec names no version it writes.

import type { DxfDrawing } from "@rodeo.build/dxf";
import type { DxfLayout } from "@rodeo.build/dxf/read";
import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import { dwfSpec } from "./info.ts";
import { parseDwf as parseDwfTs, readDwf as readDwfTs, type DwfRead } from "./read.ts";
import { wasm } from "./wasm.ts";

export { dwfSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export { dwfDrawing, type DwfRead, type DwfPage, type DwfFormat } from "./read.ts";

/** A drawing as dwf.wasm gives it: without hiddenLayers (a Set it cannot hold), in every object that has one. */
type Raw = Omit<DxfDrawing, "hiddenLayers" | "layouts"> & {
  layouts?: (Omit<DxfLayout, "paper"> & { paper: Raw })[];
};

/** The drawing with its hiddenLayers Sets added where read.ts's DxfDrawing has them (the keys stay in that order). */
function withHidden(r: Raw): DxfDrawing {
  const d: DxfDrawing = {
    entities: r.entities,
    meshes: r.meshes,
    solids: r.solids,
    skipped: r.skipped,
    mmPerUnit: r.mmPerUnit,
    hiddenLayers: new Set<string>(),
    xrefs: r.xrefs,
  };
  return r.layouts ? { ...d, layouts: r.layouts.map((l) => ({ ...l, paper: withHidden(l.paper) })) } : d;
}

// The readers are routed to read.ts, not dwf.wasm. The module gives the same values, but a sheet of many polylines is
// slower there: 1-IRD-Addition.dwf (890 KB, 150,826 entities) takes 181 ms in the module against 148 in read.ts, since
// the time is in building the answer's objects (the module's own parse is 38 ms natively, the drawing's values 60 more).
// content.dwf (75 KB) is 2.4 times faster in the module, but a route must win on every file, so the module is reached
// through readDwfWasm and parseDwfWasm (the checks), and the ledger (RUST-COVERAGE.md) says why.

/** A DWF or DWFx file's pages as read: its format and version, its sheets, and what was left out. */
export function readDwf(bytes: Uint8Array): DwfRead {
  return readDwfTs(bytes);
}

/** A DWF or DWFx file's drawing: each sheet a layout ("sheets"), or the first sheet as the model ("model"). */
export function parseDwf(bytes: Uint8Array, mode: "sheets" | "model" = "sheets"): DxfDrawing {
  return parseDwfTs(bytes, mode);
}

/** readDwf in dwf.wasm (operation 1), or read.ts when no module is in use: the same pages, for the checks and the timings. */
export function readDwfWasm(bytes: Uint8Array): DwfRead {
  const r = wasm.call(1, [bytes]);
  return r === NO_WASM ? readDwfTs(bytes) : (r as DwfRead);
}

/** parseDwf in dwf.wasm (operation 0), or read.ts when no module is in use: the same drawing, for the checks and the timings. */
export function parseDwfWasm(bytes: Uint8Array, mode: "sheets" | "model" = "sheets"): DxfDrawing {
  const d = wasm.call(0, [bytes, mode]);
  return d === NO_WASM ? parseDwfTs(bytes, mode) : withHidden(d as Raw);
}

/** Autodesk DWF and DWFx: read into a DxfDrawing, each sheet a layout. */
export const dwf: FormatLib<DxfDrawing> = {
  ...dwfSpec,
  read: (bytes) => parseDwf(bytes),
};
