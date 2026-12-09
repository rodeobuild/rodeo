// @rodeo.build/cityjson: reads CityJSON 1.0 to 2.0 and CityJSONSeq: each city object's highest level of detail as parts by
// surface kind, in metres, with textures.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib, MeshModel } from "@rodeo.build/format";
import { cityjsonSpec } from "./info.ts";
import { parseCityJson as parseCityJsonTs, readCityJson as readCityJsonTs, type CityJsonRead } from "./read.ts";

export { cityjsonSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export { isCityJson, type CityJsonRead, type CityJsonStats } from "./read.ts";

// The editor reads CityJSON in TypeScript. cityjson.wasm (../rust) gives the same model and counts to the bit (the check
// compares them), but it is slower on a made-up 27.6 MB file of 40,000 buildings (about 1.7 s against 0.9 s): its JSON reader is the same work as
// V8's native JSON.parse, and the output is a number list per face that the module's decoder copies one number at a time,
// so the module is kept for Rust programs and the check, and not routed.

/** A CityJSON file's model (the TypeScript reader, read.ts). */
export function parseCityJson(text: string): MeshModel {
  return parseCityJsonTs(text);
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
