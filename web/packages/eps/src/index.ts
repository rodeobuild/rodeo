// @rodeo.build/eps: writes Encapsulated PostScript (EPS 3.0) from a page of vector paths, text and pictures, with its screen
// preview, and reads an EPS file's header, DSC comments and preview. The PostScript inside is not interpreted.
// No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.

import { encodeParts } from "@rodeo.build/codecs";
import { NO_WASM, type FormatLib, type WriteOptions } from "@rodeo.build/format";
import type { DrawnPage } from "@rodeo.build/pdf/write";
import { epsSpec } from "./info.ts";
import { epsiGrey as epsiGreyTs, readEps as readEpsTs, type EpsInfo } from "./read.ts";
import { wasm } from "./wasm.ts";
import { pageEps } from "./write.ts";

export { epsSpec } from "./info.ts";
export { pageEps, type Eps } from "./write.ts";
export type { EpsInfo } from "./read.ts";
export { wasm } from "./wasm.ts";

/** The header of an EPS file (read.ts's readEps): read in eps.wasm once a program hands it the module, else in TypeScript. */
export function readEps(bytes: Uint8Array): EpsInfo {
  const info = wasm.call(0, [bytes]);
  return info === NO_WASM ? readEpsTs(bytes) : (info as EpsInfo);
}

/** The grey samples of an EPSI preview (read.ts's epsiGrey), in eps.wasm once a program hands it the module. */
export function epsiGrey(bytes: Uint8Array): { width: number; height: number; grey: Uint8Array } | null {
  const grey = wasm.call(1, [bytes]);
  return grey === NO_WASM ? epsiGreyTs(bytes) : (grey as { width: number; height: number; grey: Uint8Array } | null);
}

/** The EPS format, written only: an EPS 3.0 file of a page, titled by `title`. */
export const eps: FormatLib<never, DrawnPage> = {
  ...epsSpec,
  write: (page, options?: WriteOptions & { readonly title?: string }) => encodeParts(pageEps(page, options?.title ?? "").parts),
};
