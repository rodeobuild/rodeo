// Reads a Grasshopper file (.gh binary or .ghx XML) into a plain graph: the components, their
// wires, the values stored in the file, the groups and the add-ons they need. No evaluation.
// Run anywhere: no DOM, no Node-only imports. The reader is also in Rust (grasshopper.wasm): once a program hands
// `wasm` the module it reads there, and read.ts until then or if the module ever traps; the graph is the same either way.

import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import { ghSpec } from "./info.ts";
import { readGrasshopper as readGrasshopperTs } from "./read.ts";
import type { GhDefinition } from "./definition.ts";
import { GhFormatError } from "./archive.ts";
import { wasm } from "./wasm.ts";

export { ghSpec } from "./info.ts";
export type { GhDefinition, GhObject, GhPort, GhWire, GhValue, GhGroup } from "./definition.ts";
export { GhFormatError } from "./archive.ts";
export { wasm } from "./wasm.ts";

/**
 * Read a .gh or .ghx file. `name` is the file name, kept as the definition's name. Throws a GhFormatError when the
 * file is damaged; a plain Error where read.ts would throw one (the module says which, as its error's kind).
 */
export function readGrasshopper(bytes: Uint8Array, name: string): GhDefinition {
  const out = wasm.call(0, [bytes, name]);
  if (out === NO_WASM) return readGrasshopperTs(bytes, name);
  // an error comes back as [1, message] for a GhFormatError, [0, message] for any other Error
  if (Array.isArray(out)) {
    const [kind, message] = out as [number, string];
    throw kind === 1 ? new GhFormatError(message) : new Error(message);
  }
  return out as GhDefinition;
}

/** The format with its reader: the definition graph of a .gh or .ghx file (`options.name`, the file's name, is kept as the definition's name). */
export const gh: FormatLib<GhDefinition, never> = {
  ...ghSpec,
  read: (bytes, options) => readGrasshopper(bytes, options?.name ?? "Untitled"),
};
