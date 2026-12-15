// Public entry point of the DWF package. `dwf` is its FormatLib: it reads an Autodesk DWF 6 or DWFx file into the DxfDrawing the
// editor places, one layout per sheet (the same model the DXF reader gives). The 3D sections are counted, not read. The readers
// below are the package's functions by their own names and run in read.ts; readDwfWasm and parseDwfWasm are the same readers
// in dwf.wasm (its Rust) once `wasm` has the module, with the same values. No writer: the spec names no version it writes.

import type { DxfDrawing } from "@rodeo.build/dxf";
import type { DxfLayout } from "@rodeo.build/dxf/read";
import { NO_WASM, type FormatLib, flatWasmModel } from "@rodeo.build/format";
import { dwfSpec } from "./info.ts";
import { parseDwf as parseDwfTs, readDwf as readDwfTs, type DwfPage, type DwfRead } from "./read.ts";
import { entitiesOf, type FlatEntities } from "./dwfFlat.ts";
import { wasm } from "./wasm.ts";

export { dwfSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export { dwfDrawing, type DwfRead, type DwfPage, type DwfFormat } from "./read.ts";

/** A drawing as dwf.wasm gives it: its entities flat (dwfFlat.ts), without hiddenLayers (a Set it cannot hold), in every object that has one. */
export type Raw = Omit<DxfDrawing, "hiddenLayers" | "layouts" | "entities"> & {
  entities: FlatEntities;
  layouts?: (Omit<DxfLayout, "paper"> & { paper: Raw })[];
};

/** A page as dwf.wasm gives it: its entities flat. */
type RawPage = Omit<DwfPage, "entities"> & { entities: FlatEntities };

/** dwf.wasm's DwfRead with each page's entities made into objects (dwfFlat.ts), the rest as it came. */
export function withPages(r: Omit<DwfRead, "pages"> & { pages: RawPage[] }): DwfRead {
  return { ...r, pages: r.pages.map((p) => ({ ...p, entities: entitiesOf(p.entities) })) } as DwfRead;
}

/** The drawing with its hiddenLayers Sets added where read.ts's DxfDrawing has them (the keys stay in that order). */
export function withHidden(r: Raw): DxfDrawing {
  const d: DxfDrawing = {
    entities: entitiesOf(r.entities),
    meshes: r.meshes,
    solids: r.solids,
    skipped: r.skipped,
    mmPerUnit: r.mmPerUnit,
    hiddenLayers: new Set<string>(),
    xrefs: r.xrefs,
  };
  return r.layouts ? { ...d, layouts: r.layouts.map((l) => ({ ...l, paper: withHidden(l.paper) })) } : d;
}

// The readers go to dwf.wasm once a program hands it the module, and to read.ts until then or if it traps. The module
// sends each page's entities as flat arrays (flat.rs) that dwfFlat.ts makes into the same objects, which is faster than
// read.ts at every size measured (1-IRD-Addition.dwf, 150,826 entities: 95 ms warm against 157 in read.ts; 160 against 215
// on a first call in a fresh process; content.dwf 6 against 26). The ledger (RUST-COVERAGE.md) has the numbers.

/** A DWF or DWFx file's pages as read: its format and version, its sheets, and what was left out. */
export function readDwf(bytes: Uint8Array): DwfRead {
  return readDwfWasm(bytes);
}

/** A DWF or DWFx file's drawing: each sheet a layout ("sheets"), or the first sheet as the model ("model"). */
export function parseDwf(bytes: Uint8Array, mode: "sheets" | "model" = "sheets"): DxfDrawing {
  return parseDwfWasm(bytes, mode);
}

/** readDwf in dwf.wasm (operation 1), or read.ts when no module is in use: the same pages, for the checks and the timings. */
export function readDwfWasm(bytes: Uint8Array): DwfRead {
  const r = wasm.call(1, [bytes]);
  return r === NO_WASM ? readDwfTs(bytes) : flatWasmModel(withPages(r as Omit<DwfRead, "pages"> & { pages: RawPage[] }));
}

/** parseDwf in dwf.wasm (operation 0), or read.ts when no module is in use: the same drawing, for the checks and the timings. */
export function parseDwfWasm(bytes: Uint8Array, mode: "sheets" | "model" = "sheets"): DxfDrawing {
  const d = wasm.call(0, [bytes, mode]);
  return d === NO_WASM ? parseDwfTs(bytes, mode) : flatWasmModel(withHidden(d as Raw));
}

/** Autodesk DWF and DWFx: read into a DxfDrawing, each sheet a layout. */
export const dwf: FormatLib<DxfDrawing> = {
  ...dwfSpec,
  read: (bytes) => parseDwf(bytes),
};
