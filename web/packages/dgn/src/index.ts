// Public entry point of the DGN package. `dgn` is its FormatLib: it reads a MicroStation design file, V7 (parsed here) or V8 and its
// later editions (an OLE compound file, read through cadkit-wasm, which loads on first use), into the DxfDrawing the editor places,
// the same model the DXF reader gives. Both are read through one promise, since a V8 read loads cadkit-wasm first. The readers
// below are the package's functions by their own names.

import type { DxfDrawing } from "@rodeo.build/dxf";
import type { FormatLib } from "@rodeo.build/format";
import { dgnSpec } from "./info.ts";
import { isDgnV8, readDgnV8 } from "./dgnV8.ts";
import { NO_WASM } from "@rodeo.build/format";
import { inspectDgn as inspectDgnTs, parseDgn as parseDgnTs, type DgnInfo } from "./read.ts";
import { wasm } from "./wasm.ts";

export { dgnSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export type { DgnInfo } from "./read.ts";

type Drawing = ReturnType<typeof parseDgnTs>;

/** read.ts's parseDgn, in dgn.wasm once a program hands it the module: the same drawing to the bit. */
export function parseDgn(bytes: Uint8Array): Drawing {
  const r = wasm.call(0, bytes) as Omit<Drawing, "hiddenLayers" | "xrefs"> | typeof NO_WASM;
  if (r === NO_WASM) return parseDgnTs(bytes);
  return { entities: r.entities, meshes: r.meshes, solids: r.solids, skipped: r.skipped, mmPerUnit: r.mmPerUnit, hiddenLayers: new Set<string>(), xrefs: [], views: r.views };
}

/** read.ts's inspectDgn, in dgn.wasm once a program hands it the module. */
export function inspectDgn(bytes: Uint8Array): DgnInfo {
  const r = wasm.call(1, bytes);
  return r === NO_WASM ? inspectDgnTs(bytes) : (r as DgnInfo);
}
export { isDgnV8, readDgnV8, loadCadkit, cellNameOf, type DgnV8Info, type DgnV8Read } from "./dgnV8.ts";

/** MicroStation DGN, V7 and V8: read into a DxfDrawing (a promise, as the V8 reader loads cadkit-wasm first). */
export const dgn: FormatLib<Promise<DxfDrawing>> = {
  ...dgnSpec,
  read: async (bytes) => (isDgnV8(bytes) ? (await readDgnV8(bytes)).drawing : parseDgn(bytes)),
};
