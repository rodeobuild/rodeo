// @rodeo.build/scad: opens OpenSCAD scripts (.scad): an interpreter of the language that builds meshes. The solid
// booleans are handed in (`booleans`), so the package needs no WebAssembly of its own. No DOM and no Node APIs, and no
// eval or Function: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib, ReadOptions } from "@rodeo.build/format";
import { scadSpec } from "./info.ts";
import { parseScad } from "./read.ts";
import type { ScadBooleans } from "./eval.ts";

export { ScadError } from "./errors.ts";
export type { ScadBooleans } from "./eval.ts";
export { scadSpec } from "./info.ts";
export { parseScad } from "./read.ts";

/** What the reader is given besides the bytes. */
export interface ScadReadOptions extends ReadOptions {
  readonly booleans?: ScadBooleans;
}

/** The format with its reader: a MeshModel with one part for each top-level object, in millimetres, z up. */
export const scad: FormatLib = {
  ...scadSpec,
  read: (bytes, options) => {
    const booleans = (options as ScadReadOptions | undefined)?.booleans;
    if (!booleans) throw new Error("reading OpenSCAD needs solid booleans: pass them as the booleans option");
    return parseScad(bytes, booleans);
  },
};
