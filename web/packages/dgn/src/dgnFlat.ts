// The entities dgn.wasm sends flat (operation 0's answer, rust/src/read.rs), made back into the drawing read.ts gives: the
// entities by dxfFlat.ts (the encoder dxf and dwg share), each dashed entity's line type put back from its line style, and
// the drawing's other keys as they come. The same drawing to the bit as read.ts's (dgnWasm.check.ts).

import type { DxfDrawing } from "@rodeo.build/dxf";
import { entitiesOf, type FlatEntities } from "@rodeo.build/dxf/dxfFlat";
import { STYLE_DASHES } from "./read.ts";

/**
 * dgn.wasm's operation 0 answer: the entities flat (dxf/rust/src/flat.rs), each entity's line style (0 for a solid line,
 * else read.ts's STYLE_DASHES index: the flat form has no line type), and the rest as read.ts has them.
 */
export type WasmDrawing = Omit<DxfDrawing, "entities" | "hiddenLayers" | "xrefs"> & { entities: FlatEntities; lineStyles: Uint8Array };

/** operation 0's answer made into read.ts's drawing: the entities as objects, the line types back, the Sets and lists added. */
export function drawingOf(r: WasmDrawing): DxfDrawing {
  const entities = entitiesOf(r.entities);
  for (let i = 0; i < entities.length; i++) {
    const k = r.lineStyles[i]!;
    // the line type read.ts gives a dashed entity: its style's name and the shared dash pattern
    if (k) (entities[i]!.style as { lineType: unknown }).lineType = { name: `DGN style ${k}`, dashes: STYLE_DASHES[k] };
  }
  return { entities, meshes: r.meshes, solids: r.solids, skipped: r.skipped, mmPerUnit: r.mmPerUnit, hiddenLayers: new Set<string>(), xrefs: [], views: r.views };
}
