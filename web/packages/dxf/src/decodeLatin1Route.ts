// decodeLatin1 (format's windows-1252 decode) for the DXF reader: the bytes go to dxf.wasm's operation 70 (format's
// text.rs) once the module is in use and the text is long enough to pay for the crossing; otherwise the TypeScript runs.
// The same text either way (dxfLatin1Wasm.check.ts).

import { decodeLatin1 } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/**
 * The shortest text (in bytes) the module decodes; shorter ones stay in the TypeScript, where the crossing costs more than
 * the decode. From here the two tie about (see stepLatin1Wasm.check.ts's timings for the same decode in step.wasm: 4 KB
 * 8.8 us against 9.4); above, the TypeScript is a little quicker (weak point).
 */
export const LATIN1_ROUTE_MIN = 0; // no size gate: parity first; the small-buffer cost is a weak point

export function decodeLatin1Routed(bytes: Uint8Array): string {
  if (bytes.length >= LATIN1_ROUTE_MIN && wasm.inUse()) {
    const r = wasm.call(70, [bytes]);
    if (typeof r === "string") return r;
  }
  return decodeLatin1(bytes);
}
