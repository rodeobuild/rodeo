// @rodeo.build/jt: reads Siemens JT (.jt) files, versions 8 to 10: the scene graph with its transforms, names and colours, and the
// tri-strip shapes, plain or packed. No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.
// parseJt runs in jt.wasm (its Rust) once `wasm` has the module, else in read.ts, with the same model.

import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { jtSpec } from "./info.ts";
import { parseJt as parseJtTs } from "./read.ts";
import { wasm } from "./wasm.ts";

export { jtSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export { censusJt, jtUnitFactorMm, readJtFile, readTriStripJt8, type JtCensus, type JtElement, type JtFile, type JtSegment } from "./read.ts";

/** A JT file's scene as a MeshFile of its parts. Refuses a file it cannot walk, naming its version. */
export function parseJt(bytes: Uint8Array): MeshFile {
  const m = wasm.call(0, [bytes]);
  return m === NO_WASM ? parseJtTs(bytes) : (m as MeshFile);
}

/** The format with its reader: the scene as a MeshFile of its parts. Refuses a file it cannot walk, naming its version. */
export const jt: FormatLib<MeshFile> = {
  ...jtSpec,
  read: (bytes) => parseJt(bytes),
};
