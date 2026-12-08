// @rodeo.build/eps: writes Encapsulated PostScript (EPS 3.0) from a page of vector paths, text and pictures, with its screen
// preview, and reads an EPS file's header, DSC comments and preview. The PostScript inside is not interpreted.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import { encodeParts } from "@rodeo.build/codecs";
import type { FormatLib, WriteOptions } from "@rodeo.build/format";
import type { DrawnPage } from "@rodeo.build/pdf/write";
import { epsSpec } from "./info.ts";
import { pageEps } from "./write.ts";

export { epsSpec } from "./info.ts";
export { pageEps, type Eps } from "./write.ts";
export { readEps, epsiGrey, type EpsInfo } from "./read.ts";

/** The EPS format, written only: an EPS 3.0 file of a page, titled by `title`. */
export const eps: FormatLib<never, DrawnPage> = {
  ...epsSpec,
  write: (page, options?: WriteOptions & { readonly title?: string }) => encodeParts(pageEps(page, options?.title ?? "").parts),
};
