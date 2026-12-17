// @rodeo.build/jt: reads Siemens JT (.jt) files, versions 8 to 10: the scene graph with its transforms, names and colours, and the
// tri-strip shapes, plain or packed. No DOM and no Node APIs: it runs the same in a browser, a worker, Node, Deno or Bun.
// parseJt runs in jt.wasm (its Rust) once `wasm` has the module, else in read.ts, with the same model.

import { NO_WASM, type FormatLib } from "@rodeo.build/format";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { jtSpec } from "./info.ts";
import { jtFileOfFlat, type JtFileFlat } from "./jtFileFlat.ts";
import { jtFileRouted } from "./jtFileRoute.ts";
import { parseJt as parseJtTs, readJtFile as readJtFileTs, type JtFile } from "./read.ts";
import { wasm } from "./wasm.ts";
import { WARM_JT_PLAIN, WARM_JT_XZ, WARM_JT_ZLIB } from "./warm.ts";

export { jtSpec } from "./info.ts";
export { wasm } from "./wasm.ts";
export { jtFileRouted, MODULE_MIN_BYTES, MODULE_MIN_XZ_BYTES, MODULE_MIN_ZLIB_BYTES } from "./jtFileRoute.ts";
export { censusJt, jtUnitFactorMm, readTriStripJt8, type JtCensus, type JtElement, type JtFile, type JtSegment } from "./read.ts";

/** A JT file's scene as a MeshFile of its parts. Refuses a file it cannot walk, naming its version. */
export function parseJt(bytes: Uint8Array): MeshFile {
  const m = wasm.call(0, [bytes]);
  return m === NO_WASM ? parseJtTs(bytes) : (m as MeshFile);
}

// the module's warm-up (format's WasmSlot.warmWith): three made-up files (warm.ts) read by operation 4, so readJtFile's
// walk, inflate and LZMA2 are compiled, and the TypeScript around the call too, before a real file is read
wasm.warmWith(
  () => [
    [4, [WARM_JT_XZ]],
    [4, [WARM_JT_ZLIB]],
    [4, [WARM_JT_PLAIN]],
  ],
  () => {
    readJtFile(WARM_JT_XZ);
    readJtFile(WARM_JT_ZLIB);
    readJtFile(WARM_JT_PLAIN);
  },
);

/**
 * A JT file's header and segments as read (zlib inflated, XZ decoded, each element walked), in jt.wasm's operation 4
 * when `wasm` has the module and either operation 4 has run on it (`wasm.warm(4)`: the warm-up above, or a file read
 * before) or the file passes jtFileRoute.ts's gate for a first call, else in read.ts; the same JtFile either way. Warm,
 * the module wins on every file (jtFileRoute.ts has the numbers).
 */
export function readJtFile(bytes: Uint8Array): JtFile {
  if (wasm.inUse() && (wasm.warm(4) || jtFileRouted(bytes))) {
    const flat = wasm.call(4, [bytes]);
    if (flat !== NO_WASM) return jtFileOfFlat(bytes, flat as JtFileFlat);
  }
  return readJtFileTs(bytes);
}

/** The format with its reader: the scene as a MeshFile of its parts. Refuses a file it cannot walk, naming its version. */
export const jt: FormatLib<MeshFile> = {
  ...jtSpec,
  read: (bytes) => parseJt(bytes),
};
