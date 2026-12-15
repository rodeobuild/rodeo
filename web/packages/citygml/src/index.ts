// @rodeo.build/citygml: reads CityGML 1.0, 2.0 and 3.0 city models: each city object's surfaces as parts by kind, in metres,
// with appearances, implicit geometry, reliefs and the CRS's offset named.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import { flatWasmModel } from "@rodeo.build/format";
import { NO_WASM, type FormatLib, type MeshModel } from "@rodeo.build/format";
import { citygmlSpec } from "./info.ts";
import { parseCityGml as parseCityGmlTs } from "./read.ts";
import { wasm } from "./wasm.ts";

export { citygmlSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
// what the CityJSON reader shares with this one
export { BUILDING_LIKE, classByNormal, cleanRing, COLOUR, newell, triangulate, unit, type Ring } from "./read.ts";

/** A CityGML file's model: read in citygml.wasm when `wasm` has the module, else in TypeScript; the same model either way. */
export function parseCityGml(text: string): MeshModel {
  const model = wasm.call(0, [text]);
  return model === NO_WASM ? parseCityGmlTs(text) : (flatWasmModel(model as MeshModel));
}

/** The format with its reader (a MeshModel of the city model, in metres). */
export const citygml: FormatLib = {
  ...citygmlSpec,
  read: (bytes) => parseCityGml(new TextDecoder().decode(bytes)),
};
