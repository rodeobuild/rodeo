// Whether a picture has any see-through pixel: the alpha of any pixel of its RGBA bytes is less than solid. Pure, no DOM.
// hasClearPixels runs in psd.wasm (rust/src/clear.rs, op 13) once a program has started the module, and in TypeScript
// (hasClearPixelsTs, the body below) until then; the answer is the same either way.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** Whether any pixel of the RGBA bytes `px` is less than solid. */
export function hasClearPixels(px: Uint8Array | Uint8ClampedArray): boolean {
  const out = wasm.call(13, new Uint8Array(px.buffer, px.byteOffset, px.byteLength));
  if (out === NO_WASM) return hasClearPixelsTs(px);
  return out as boolean;
}

/** hasClearPixels in TypeScript: the body psd.wasm runs in its place. */
export function hasClearPixelsTs(px: Uint8Array | Uint8ClampedArray): boolean {
  for (let i = 3; i < px.length; i += 4) if (px[i] < 255) return true;
  return false;
}
