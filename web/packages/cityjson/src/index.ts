// @rodeo.build/cityjson: reads CityJSON 1.0 to 2.0 and CityJSONSeq: each city object's highest level of detail as parts by
// surface kind, in metres, with textures.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import { type FormatLib, type MeshModel, type MeshPart, NO_WASM, triangleRows } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { cityjsonSpec } from "./info.ts";
import { parseCityJson as parseCityJsonTs, readCityJson as readCityJsonTs, type CityJsonRead } from "./read.ts";

export { cityjsonSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export { isCityJson, type CityJsonRead, type CityJsonStats } from "./read.ts";

// parseCityJson (the editor's import) reads a text of ROUTE_MIN_CHARS characters or more in cityjson.wasm once the slot
// has it: operation 2 gives each part's faces as one list of numbers and they are made rows here, the model the same to
// the bit as read.ts's (cityjsonWasm.check.ts compares them). A shorter text, and any with no module, read.ts reads.
// Refitted on cityjsonRoute.check.ts (2026-12-13; every first call from a collected heap, the module instantiated from
// the module compiled once, as the slot renews it) after the module's JSON tree went into flat lists (jtree.rs): the
// module wins on the first call and warm on every public sample from 0.9 kB (1.2 to 3.2 times warm; delft 37.3 against
// 64.7 ms first, 33.7 against 54.5 warm) and on the made-up files up to 27.6 MB; only the two 341-byte minimal files,
// which hold no object, read a few microseconds faster in read.ts. readCityJson (the counts too) stays in read.ts.

/** The shortest text parseCityJson sends to the module. */
export const ROUTE_MIN_CHARS = 1_000;

/** The longest text parseCityJson sends to the module: no limit since the module wins at every size measured. */
export const ROUTE_MAX_CHARS = Infinity;

/** Whether parseCityJson reads this text in the module. */
export function cityjsonRouted(text: string): boolean {
  return text.length >= ROUTE_MIN_CHARS && text.length <= ROUTE_MAX_CHARS && wasm.inUse();
}

/** A CityJSON file's model: the module's (operation 2) for a text cityjsonRouted takes, else read.ts's. */
export function parseCityJson(text: string): MeshModel {
  if (cityjsonRouted(text)) {
    const m = parseCityJsonWasm(text);
    if (m !== NO_WASM) return m;
  }
  return parseCityJsonTs(text);
}

/** A part as operation 2 gives it: its faces one list of numbers, 9 a triangle. */
type FlatPart = Omit<MeshPart, "faces"> & { faces: MeshPart["faces"] | Float64Array };

/** Operation 2's parts with their faces made rows, where they lie: the model's parts, or its tree's top and groups. */
function rowsOf(parts: FlatPart[]): void {
  for (const p of parts) if (p.faces instanceof Float64Array) p.faces = triangleRows(p.faces);
}

/** The module's model (operation 2), or NO_WASM. */
export function parseCityJsonWasm(text: string): MeshModel | typeof NO_WASM {
  const m = wasm.call(2, [text], { oneBuffer: true });
  if (m === NO_WASM) return m;
  const mesh = m as MeshModel;
  rowsOf(mesh.parts as FlatPart[]);
  const top = mesh.tree?.top;
  if (top) {
    rowsOf(top.parts as FlatPart[]);
    for (const g of top.groups) rowsOf(g.parts as FlatPart[]);
  }
  return mesh;
}

/** A CityJSON file's model and counts (the TypeScript reader, read.ts). */
export function readCityJson(text: string): CityJsonRead {
  return readCityJsonTs(text);
}

/** The format with its reader (a MeshModel of the city model, in metres). */
export const cityjson: FormatLib = {
  ...cityjsonSpec,
  read: (bytes) => parseCityJson(new TextDecoder().decode(bytes)),
};
