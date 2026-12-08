// @rodeo.build/citygml: reads CityGML 1.0, 2.0 and 3.0 city models: each city object's surfaces as parts by kind, in metres,
// with appearances, implicit geometry, reliefs and the CRS's offset named.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import { citygmlSpec } from "./info.ts";
import { parseCityGml } from "./read.ts";

export { citygmlSpec } from "./info.ts";
export { parseCityGml } from "./read.ts";
// what the CityJSON reader shares with this one
export { BUILDING_LIKE, classByNormal, cleanRing, COLOUR, newell, triangulate, unit, type Ring } from "./read.ts";

/** The format with its reader (a MeshModel of the city model, in metres). */
export const citygml: FormatLib = {
  ...citygmlSpec,
  read: (bytes) => parseCityGml(new TextDecoder().decode(bytes)),
};
