// The pixel passes of the agents' picture tools (app/raster/scripted.ts): a picture's alpha cut where a mask says,
// a picture's alpha taken as a mask, and the number of pixels a mask selects. Each is one call to the module
// (rust/src/scripted.rs, module 38, ops 3801 to 3803) when the picture and mask are whole and the same size; the ...Ts
// bodies are the fallback and the check's reference.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { cloneRaster, newMask, type Mask, type Raster } from "./types.ts";

/** A picture's bytes as the module takes them (a Uint8Array over the same bytes). */
function u8(a: Uint8Array | Uint8ClampedArray): Uint8Array {
  return new Uint8Array(a.buffer, a.byteOffset, a.length);
}

/** The picture with its alpha cut where `mask` says (null: all of it), rounded; its colours kept. A new raster. */
export function clearRaster(src: Raster, mask: Mask | null): Raster {
  const { width: w, height: h } = src;
  if (Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0 && src.data.length === w * h * 4 &&
    (mask === null || (mask.width === w && mask.height === h && mask.data.length === w * h))) {
    const bytes = wasm.call(3801, [u8(src.data), mask ? mask.data : new Uint8Array(0), w, h, mask ? 1 : 0]);
    if (bytes !== NO_WASM) {
      const out = cloneRaster(src);
      out.data.set(bytes as Uint8Array);
      return out;
    }
  }
  return clearRasterTs(src, mask);
}

/** clearRaster's TypeScript body. */
export function clearRasterTs(src: Raster, mask: Mask | null): Raster {
  const dst = cloneRaster(src);
  const n = dst.width * dst.height;
  for (let p = 0; p < n; p++) {
    const m = mask ? mask.data[p] / 255 : 1;
    if (m > 0) dst.data[p * 4 + 3] = Math.round(dst.data[p * 4 + 3] * (1 - m));
  }
  return dst;
}

/** A picture's opaque pixels as a mask (its alpha): Select › Layer's pixels. */
export function alphaMask(r: Raster): Mask {
  const { width: w, height: h } = r;
  if (Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0 && r.data.length === w * h * 4) {
    const bytes = wasm.call(3802, [u8(r.data), w, h]);
    if (bytes !== NO_WASM) {
      const m = newMask(w, h);
      m.data.set(bytes as Uint8Array);
      return m;
    }
  }
  return alphaMaskTs(r);
}

/** alphaMask's TypeScript body. */
export function alphaMaskTs(r: Raster): Mask {
  const m = newMask(r.width, r.height);
  const n = r.width * r.height;
  for (let p = 0; p < n; p++) m.data[p] = r.data[p * 4 + 3];
  return m;
}

/** The number of pixels a mask selects (above 0). */
export function countSelected(m: Mask): number {
  if (Number.isInteger(m.width) && m.width > 0 && Number.isInteger(m.height) && m.height > 0 && m.data.length === m.width * m.height) {
    const n = wasm.call(3803, [m.data]);
    if (typeof n === "number") return n;
  }
  return countSelectedTs(m);
}

/** countSelected's TypeScript body. */
export function countSelectedTs(m: Mask): number {
  let n = 0;
  for (let p = 0; p < m.data.length; p++) if (m.data[p] > 0) n++;
  return n;
}
