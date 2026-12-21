// The ink of a traced text's canvas (textToPolylines.ts's traceDrawn): a pixel is ink when its alpha is at least 128, one
// byte per pixel, 1 for ink. The pass runs in psd.wasm (rust/src/ink.rs, operation 17) once the program hands the module
// over; the TypeScript body is the reference and the fallback.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** The ink of RGBA bytes in TypeScript (the reference for operation 17). */
export function inkMaskTs(rgba: Uint8ClampedArray): Uint8Array {
  const ink = new Uint8Array(rgba.length / 4);
  for (let i = 0; i < ink.length; i++) ink[i] = rgba[i * 4 + 3] >= 128 ? 1 : 0;
  return ink;
}

/** The ink of a canvas's RGBA bytes, in psd.wasm when the program has handed it over (operation 17). */
export function inkMask(rgba: Uint8ClampedArray): Uint8Array {
  // the module takes Uint8Array bytes, not clamped ones: the same bytes, viewed
  const got = wasm.call(17, { px: new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength) });
  return got === NO_WASM ? inkMaskTs(rgba) : (got as Uint8Array);
}
