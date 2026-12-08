// @rodeo.build/bcf: reads BIM Collaboration Format files (.bcf, .bcfzip): issues with their comments, viewpoints,
// cameras, selections, colours and snapshots, and the named views and worksheet rows an issue list is made into.
// No DOM and no Node APIs.

import type { FormatLib } from "@rodeo.build/format";
import { bcfSpec } from "./info.ts";
import { readBcf, type BcfFile } from "./read.ts";

export { bcfSpec } from "./info.ts";
export { readBcf, type BcfFile, type BcfTopic, type BcfCamera } from "./read.ts";
export { bcfRows, bcfView, bcfViews, freeName } from "./bcfViews.ts";

/** The format with its reader: the issues as data (a BcfFile); it draws nothing. */
export const bcf: FormatLib<BcfFile> = {
  ...bcfSpec,
  read: (bytes, options) => readBcf(bytes, options?.name ?? ""),
};
