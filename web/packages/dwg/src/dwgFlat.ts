// The drawing dwg.wasm's operation 3 gives (parseDwg with its entities flat), made into read.ts's DwgDrawing: the module
// walks the drawing with dxf's walk and sends the entities of the drawing and of each sheet as dxf's flat arrays
// (dxf/rust/src/flat.rs: one typed array per field, every point in one Float64Array, the type and layer names in tables),
// which dxfFlat.ts makes back into the DxfEntity objects; the hidden layers come as arrays and become Sets. The rest of
// the drawing crosses as it is. The same drawing as parseDwgTs's: the same keys in the same order, the same values to the
// bit (dwgFlatWasm.check.ts).

import { entitiesOf, type FlatEntities } from "@rodeo.build/dxf/dxfFlat";
import type { DwgDrawing } from "./read.ts";

/** A drawing as the module gives it: its entities flat (or as objects), its hidden layers (and its sheets') as arrays. */
type FlatDrawing = Omit<DwgDrawing, "entities" | "hiddenLayers" | "layouts"> & {
  entities: FlatEntities | DwgDrawing["entities"];
  hiddenLayers: string[];
  layouts?: (Omit<NonNullable<DwgDrawing["layouts"]>[number], "paper"> & { paper: FlatDrawing })[];
};

/** read.ts's DwgDrawing from operation 3's answer (or operation 1's, whose entities are objects already). */
export function drawingFromFlat(answer: unknown): DwgDrawing {
  return withObjects(answer as FlatDrawing);
}

function withObjects(d: FlatDrawing): DwgDrawing {
  const entities = Array.isArray(d.entities) ? d.entities : entitiesOf(d.entities as FlatEntities);
  // each key keeps its place: a spread and then the same keys set again
  const out = { ...d, entities, hiddenLayers: new Set(d.hiddenLayers) } as unknown as DwgDrawing & { layouts?: unknown };
  if (d.layouts) out.layouts = d.layouts.map((l) => ({ ...l, paper: withObjects(l.paper) }));
  return out;
}
