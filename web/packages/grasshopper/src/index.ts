// Reads a Grasshopper file (.gh binary or .ghx XML) into a plain graph: the components, their
// wires, the values stored in the file, the groups and the add-ons it needs. No evaluation.
// Run anywhere: no DOM, no Node-only imports.

import type { FormatLib } from "@rodeo.build/format";
import { ghSpec } from "./info.ts";
import { parseGh } from "./gh.ts";
import { parseGhx } from "./ghx.ts";
import { toDefinition, type GhDefinition } from "./definition.ts";
import { supplement } from "./supplement.ts";

export { ghSpec } from "./info.ts";
export type { GhDefinition, GhObject, GhPort, GhWire, GhValue, GhGroup } from "./definition.ts";
export { GhFormatError } from "./archive.ts";

/** Which form the bytes hold: the XML form starts (after an optional BOM) with "<". */
function isXml(bytes: Uint8Array): boolean {
  let i = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  while (i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d)) i++;
  return bytes[i] === 0x3c;
}

/** Read a .gh or .ghx file. `name` is the file name, kept as the definition's name. Throws a GhFormatError. */
export function readGrasshopper(bytes: Uint8Array, name: string): GhDefinition {
  const def = isXml(bytes) ? toDefinition(parseGhx(new TextDecoder("utf-8").decode(bytes)), name) : toDefinition(parseGh(bytes), name);
  supplement(def);
  return def;
}

/** The format with its reader: the definition graph of a .gh or .ghx file (`options.name`, the file's name, is kept as the definition's name). */
export const gh: FormatLib<GhDefinition, never> = {
  ...ghSpec,
  read: (bytes, options) => readGrasshopper(bytes, options?.name ?? "Untitled"),
};


