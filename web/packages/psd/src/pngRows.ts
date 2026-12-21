// The row filter of an indexed PNG (the editor's pngQuantise.ts indexedPng): each row of palette indices is Up-filtered
// (type 2) when that leaves fewer nonzero numbers than the row itself, else left as it is, and the rows are laid out as
// the raw scanlines deflate takes (a filter byte, then the row). The loop runs in psd.wasm (rust/src/png_rows.rs,
// operation 14) once the program hands the module over; the TypeScript body is the reference and the fallback.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** The raw scanlines of `indices` (width × height bytes) in TypeScript (the reference for operation 14). */
export function filterRowsTs(indices: Uint8Array, width: number, height: number): Uint8Array {
  const raw = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width + 1);
    const plain = indices.subarray(y * width, (y + 1) * width);
    // Up filtering only when it leaves smaller numbers than the row itself, which deflate packs tighter
    let up = 0;
    let none = 0;
    if (y > 0) {
      const above = indices.subarray((y - 1) * width, y * width);
      for (let x = 0; x < width; x++) {
        up += (plain[x] - above[x] + 256) & 255 ? 1 : 0;
        none += plain[x] ? 1 : 0;
      }
    }
    if (y > 0 && up < none) {
      const above = indices.subarray((y - 1) * width, y * width);
      raw[row] = 2;
      for (let x = 0; x < width; x++) raw[row + 1 + x] = (plain[x] - above[x]) & 255;
    } else {
      raw.set(plain, row + 1);
    }
  }
  return raw;
}

/** The raw scanlines of `indices`, in psd.wasm when the program has handed it over (operation 14). */
export function filterRows(indices: Uint8Array, width: number, height: number): Uint8Array {
  const got = wasm.call(14, { w: width, h: height, indices });
  return got === NO_WASM ? filterRowsTs(indices, width, height) : (got as Uint8Array);
}
