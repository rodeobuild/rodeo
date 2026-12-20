// @rodeo.build/allplan: reads Allplan drawing files (.ndw): the 3D bodies of a drawing with their names and element types, its
// macros (furniture, windows, doors, railings) placed as symbols, its 2D lines, arcs and texts, as a MeshFile tree in millimetres,
// z up. The colour table of a project's animation.cfg is read on request. No DOM and no Node APIs: it runs the same in a browser,
// a worker, Node, Deno or Bun. Its readers are also in Rust (allplan.wasm, see wasm.ts): once a program hands the module over
// they run there, with the same results.

import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { allplanSpec } from "./info.ts";
import { parseAllplan as parseAllplanTs, readAllplan as readAllplanTs, type AllplanDrawing } from "./read.ts";
import { readColourTable as readColourTableTs, type ColourTable } from "./allplanColours.ts";
import { wasm } from "./wasm.ts";
import { WARM_DRAWING } from "./warm.ts";

export { allplanSpec } from "./info.ts";
export * from "./read.ts";
export * from "./allplanColours.ts";
export { wasm } from "./wasm.ts";

/** A drawing file as its MeshFile (parseAllplan), in allplan.wasm when `wasm` has the module, else in TypeScript. */
export function parseAllplan(bytes: Uint8Array, colours?: ColourTable): MeshFile {
  const r = wasm.call(0, [bytes, colours ?? null]);
  return r === NO_WASM ? parseAllplanTs(bytes, colours) : (r as MeshFile);
}

// the module's warm-up (format's WasmSlot.warmWith): a made-up drawing (warm.ts) read by operation 0 as parseAllplan reads a
// file, run three times here so the code the whole read reaches is compiled and the decode and model loops run a few times
wasm.warmWith(
  () => [[0, [WARM_DRAWING, null]]],
  () => {
    for (let k = 0; k < 3; k++) void parseAllplan(WARM_DRAWING);
  },
);

/** A drawing file's bodies, macros, lines, arcs and texts (readAllplan), in allplan.wasm when `wasm` has the module. */
export function readAllplan(bytes: Uint8Array): AllplanDrawing {
  const r = wasm.call(2, [bytes]);
  return r === NO_WASM ? readAllplanTs(bytes) : (r as AllplanDrawing);
}

/** An animation.cfg's colour table (readColourTable), in allplan.wasm when `wasm` has the module. */
export function readColourTable(data: Uint8Array): ColourTable {
  const r = wasm.call(1, [data]);
  return r === NO_WASM ? readColourTableTs(data) : (r as ColourTable);
}

/** The format with its reader: a .ndw as its MeshFile tree of the drawing's bodies, macros and lines. */
export const allplan: FormatLib<MeshFile> = {
  ...allplanSpec,
  read: (bytes) => parseAllplan(bytes),
};
