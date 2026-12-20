// Public entry point of the HP-GL package. `hpgl` is its FormatLib: it reads an HP-GL or HP-GL/2 plot file (the HP-GL/2 part of a PCL
// file too) into the DxfDrawing the editor places, each pen a layer, in plotter units. No writer. The readers below are the
// package's functions by their own names; each runs in hpgl.wasm (its Rust) once `wasm` has the module, else in read.ts, with the same values.

import type { DxfDrawing } from "@rodeo.build/dxf";
import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import { hpglSpec } from "./info.ts";
import { hpglCommands as hpglCommandsTs, parseHpgl as parseHpglTs, type Command } from "./read.ts";
import { wasm } from "./wasm.ts";

export { hpglSpec } from "./info.ts";
export { wasm } from "./wasm.ts";

/** The command stream of a plot file: its commands' names and their parameter bytes. */
export function hpglCommands(bytes: Uint8Array): Command[] {
  const commands = wasm.call(0, [bytes]);
  return commands === NO_WASM ? hpglCommandsTs(bytes) : (commands as Command[]);
}

/**
 * A plot file's drawing. The module gives it without hiddenLayers, a Set it cannot hold, so it is added here where
 * read.ts's DxfDrawing has it (the keys stay in that order).
 */
export function parseHpgl(bytes: Uint8Array): DxfDrawing {
  const d = wasm.call(1, [bytes]);
  if (d === NO_WASM) return parseHpglTs(bytes);
  const r = d as Omit<DxfDrawing, "hiddenLayers">;
  return {
    entities: r.entities,
    meshes: r.meshes,
    solids: r.solids,
    skipped: r.skipped,
    mmPerUnit: r.mmPerUnit,
    hiddenLayers: new Set<string>(),
    xrefs: r.xrefs,
  };
}

/** HP-GL and HP-GL/2: read into a DxfDrawing. */
export const hpgl: FormatLib<DxfDrawing> = {
  ...hpglSpec,
  read: (bytes) => parseHpgl(bytes),
};
