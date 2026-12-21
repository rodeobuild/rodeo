// decodeLatin1 (format's windows-1252 decode) for the STEP and IGES readers: the bytes go to step.wasm's operation 57
// (format's text.rs) once the module is in use and the text is long enough to pay for the crossing; otherwise the
// TypeScript runs, as it did before. The same text either way (stepLatin1Wasm.check.ts).

import { decodeLatin1 } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/**
 * The shortest text (in bytes) the module decodes; shorter ones stay in the TypeScript, where the crossing costs more than
 * the decode (256 bytes: 1.1 us in the module against 0.7 in TypeScript). From here the two tie (4 KB: 8.8 us against 9.4),
 * and the TypeScript is a little quicker above (64 KB: 163 us against 150, 1 MB: 2.4 ms each way) — weak point, kept routed
 * for the one answer both give (stepLatin1Wasm.check.ts times it).
 */
export const LATIN1_ROUTE_MIN = 0; // no size gate: parity first; the small-buffer cost is a weak point

export function decodeLatin1Routed(bytes: Uint8Array): string {
  if (bytes.length >= LATIN1_ROUTE_MIN && wasm.inUse()) {
    const r = wasm.call(57, [bytes]);
    if (typeof r === "string") return r;
  }
  return decodeLatin1(bytes);
}
