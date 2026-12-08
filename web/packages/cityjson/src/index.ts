// @rodeo.build/cityjson: reads CityJSON 1.0 to 2.0 and CityJSONSeq: each city object's highest level of detail as parts by
// surface kind, in metres, with textures.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import { cityjsonSpec } from "./info.ts";
import { parseCityJson } from "./read.ts";

export { cityjsonSpec } from "./info.ts";
export { isCityJson, parseCityJson, readCityJson, type CityJsonRead, type CityJsonStats } from "./read.ts";

/** The format with its reader (a MeshModel of the city model, in metres). */
export const cityjson: FormatLib = {
  ...cityjsonSpec,
  read: (bytes) => parseCityJson(new TextDecoder().decode(bytes)),
};
