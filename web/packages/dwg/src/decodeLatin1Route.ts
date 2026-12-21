// decodeLatin1 (format's windows-1252 decode) for the DWG reader: the bytes go to dwg.wasm's operation 6 (format's
// text.rs) once the module is in use and the text is long enough to pay for the crossing; otherwise the TypeScript runs.
// The same text either way (dwgLatin1Wasm.check.ts).

import { decodeLatin1 } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/**
 * The shortest text (in bytes) the module decodes; shorter ones stay in the TypeScript, where the crossing costs more than
 * the decode. From 4 KB the two are about even (dwgLatin1Wasm.check.ts: 4 KB 7.7 us in the module against 8.4; 64 KB 114
 * against 132, 1 MB 2.0 ms against 2.3 ms here).
 */
export const LATIN1_ROUTE_MIN = 0; // no size gate: parity first; the small-buffer cost is a weak point

export function decodeLatin1Routed(bytes: Uint8Array): string {
  if (bytes.length >= LATIN1_ROUTE_MIN && wasm.inUse()) {
    const r = wasm.call(6, [bytes]);
    if (typeof r === "string") return r;
  }
  return decodeLatin1(bytes);
}
