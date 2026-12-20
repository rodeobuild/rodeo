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
  // the header variables come flat unless they are the Map already (a name or text holding a NUL, see info.rs)
  const flatVars = d.info && d.info.variables !== undefined && !(d.info.variables instanceof Map);
  const info = flatVars ? lazyVariables(d.info!, d.info!.variables as unknown as FlatVariables) : undefined;
  // (info set again keeps its place; a drawing without info gets no key)
  const out = { ...d, entities, hiddenLayers: new Set(d.hiddenLayers), ...(info ? { info } : {}) } as unknown as DwgDrawing & { layouts?: unknown };
  if (d.layouts) out.layouts = d.layouts.map((l) => ({ ...l, paper: withObjects(l.paper) }));
  return out;
}

/**
 * The info with its header variables as a Map made the first time they are read (the Map variablesOf gives, the same keys
 * in the same places). A read that never looks at the variables (the editor's import does not) skips their 232 Map entries
 * and their name split, about 11 us of an empty drawing's 40. The property stays enumerable where it was.
 */
function lazyVariables(info: NonNullable<DwgDrawing["info"]>, flat: FlatVariables): NonNullable<DwgDrawing["info"]> {
  const out: Record<string, unknown> = { ...info };
  let map: ReturnType<typeof variablesOf> | undefined;
  Object.defineProperty(out, "variables", {
    enumerable: true,
    configurable: true,
    get: () => (map ??= variablesOf(flat)),
    set: (v: ReturnType<typeof variablesOf>) => {
      map = v;
    },
  });
  return out as unknown as NonNullable<DwgDrawing["info"]>;
}

/** The header variables as operation 3 gives them: the names joined by NUL, each one's kind (0 number, 1 text, 2 point of
 * two, 3 point of three), every number in one Float64Array (a point's coordinates in order) and the texts in order. */
interface FlatVariables {
  names: string;
  kinds: Uint8Array;
  nums: Float64Array;
  texts: string[];
}

/** The Map of header variables (read.ts's variables), as the TypeScript reads them: the same keys in the same order. */
function variablesOf(f: FlatVariables): Map<string, number | string | { x: number; y: number } | { x: number; y: number; z: number }> {
  const names = f.names.length === 0 && f.kinds.length === 0 ? [] : f.names.split("\u0000");
  const out = new Map<string, number | string | { x: number; y: number } | { x: number; y: number; z: number }>();
  let n = 0;
  let t = 0;
  for (let i = 0; i < names.length; i++) {
    const kind = f.kinds[i];
    let v: number | string | { x: number; y: number } | { x: number; y: number; z: number };
    if (kind === 0) v = f.nums[n++]!;
    else if (kind === 1) v = f.texts[t++]!;
    else if (kind === 2) {
      v = { x: f.nums[n]!, y: f.nums[n + 1]! };
      n += 2;
    } else {
      v = { x: f.nums[n]!, y: f.nums[n + 1]!, z: f.nums[n + 2]! };
      n += 3;
    }
    out.set(names[i]!, v);
  }
  return out;
}
