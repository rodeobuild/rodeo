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

// The editor reads CityJSON in read.ts. cityjson.wasm gives the same model to the bit (cityjsonWasm.check.ts compares
// operation 0, and operation 2, whose faces cross as one list of numbers per part and are made rows here by
// parseCityJsonWasm), but it is not faster with a margin (cityjsonRoute.check.ts, 2026-12-12): warm, 1.0 to 1.13 times
// read.ts on made-up files of 0.6 to 4 MB and slower past 5 MB (27.6 MB of 40,000 buildings: 822 against 701 ms), the
// public samples level but for delft (1.46); and on a fresh instance's first call, which is an import's, slower on
// every text (27.6 MB: 1,206 against 735), the module's memory growing for its JSON tree where V8's parse reuses its
// heap. So nothing is routed: ROUTE_MAX_CHARS is 0, kept so a faster module can be routed by raising it, held by the
// route check.

/** The longest text parseCityJson sends to the module: none, see above. */
export const ROUTE_MAX_CHARS = 0;

/** Whether parseCityJson reads this text in the module. */
export function cityjsonRouted(text: string): boolean {
  return text.length <= ROUTE_MAX_CHARS && wasm.inUse();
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
