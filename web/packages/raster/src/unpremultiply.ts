// Colours premultiplied by their alpha (the sky's clear pixels averaged in a layer's picture) made straight again. The
// editor's render layers (features/render/passes.ts) use it on each picture.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** Colours premultiplied by their alpha made straight again, in place. */
export function unpremultiply(data: Uint8ClampedArray): void {
  // one call to the module for the whole picture (rust/src/picture_pass.rs, op 1906), for whole pixels
  if (data.length % 4 === 0) {
    const out = wasm.call(1906, [new Uint8Array(data.buffer, data.byteOffset, data.length)]);
    if (out !== NO_WASM) {
      data.set(out as Uint8Array);
      return;
    }
  }
  unpremultiplyTs(data);
}

/** The TypeScript body of `unpremultiply`: pixels whose alpha is 0 or 255 are left as they are. */
export function unpremultiplyTs(data: Uint8ClampedArray): void {
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a === 0 || a === 255) continue;
    const k = 255 / a;
    data[i] = data[i] * k;
    data[i + 1] = data[i + 1] * k;
    data[i + 2] = data[i + 2] * k;
  }
}
