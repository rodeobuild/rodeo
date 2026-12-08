// @rodeo.build/tekla: reads Tekla Structures model databases (.db1) of internal format 8.95: the steel members (beams, columns,
// braces, angles, channels, tubes, bars and plates) swept from their frames with their standard sections, in millimetres, z up;
// the bolts, welds, rebar, concrete and contour objects are counted, not drawn. Other internal formats are refused by name.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import type { FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { teklaSpec } from "./info.ts";
import { readTekla } from "./read.ts";

export { teklaSpec } from "./info.ts";
export { readTekla } from "./read.ts";

/** The format with its reader: a .db1 as its MeshFile of members. */
export const tekla: FormatLib<MeshFile> = {
  ...teklaSpec,
  read: (bytes, options) => readTekla(bytes, options?.name ?? ""),
};
