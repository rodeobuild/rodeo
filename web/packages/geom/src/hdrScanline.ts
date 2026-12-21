// One scanline of a Radiance HDR (.hdr, RGBE) picture, as the writer in the render feature (hdr.ts) puts it in the file: each
// pixel as three 8-bit mantissas sharing an 8-bit exponent (the largest channel's), then the rows' new run-length coding
// (each scanline's four channels coded apart, runs of a byte as a count and the byte, the rest as literal stretches). A
// scanline under 8 or over 32,767 pixels wide is written flat, as the format asks. encodeScanline runs in geom.wasm
// (rust/src/hdr_scanline.rs, module 42, op 4201) once the module is handed over, and in TypeScript (encodeScanlineTs)
// until then; both give the same bytes. No DOM, no Blob: the file's header and the Blob stay with the writer.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** One pixel's RGBE bytes into `out` at `at`: the largest channel's exponent shared by all three. */
function rgbe(r: number, g: number, b: number, out: Uint8Array, at: number): void {
  const v = Math.max(r, g, b);
  if (!(v > 1e-32) || !Number.isFinite(v)) {
    out[at] = out[at + 1] = out[at + 2] = out[at + 3] = 0;
    return;
  }
  // v = m · 2^e with m in [0.5, 1)
  let e = Math.ceil(Math.log2(v));
  let scale = 256 / 2 ** e;
  // log2 rounding may leave v·scale at 256: one more step of exponent
  if (v * scale >= 256) {
    e += 1;
    scale /= 2;
  }
  if (e < -127) {
    out[at] = out[at + 1] = out[at + 2] = out[at + 3] = 0;
    return;
  }
  if (e > 127) {
    out[at] = out[at + 1] = out[at + 2] = 255;
    out[at + 3] = 255;
    return;
  }
  out[at] = Math.max(0, Math.floor(r * scale));
  out[at + 1] = Math.max(0, Math.floor(g * scale));
  out[at + 2] = Math.max(0, Math.floor(b * scale));
  out[at + 3] = e + 128;
}

/** The run-length coding of one channel of a scanline, appended to `out`. */
function encodeChannel(bytes: Uint8Array, out: number[]): void {
  const n = bytes.length;
  let i = 0;
  while (i < n) {
    // the next run of at least 4 alike, within reach
    let runStart = i;
    let run = 0;
    while (runStart < n) {
      run = 1;
      while (run < 127 && runStart + run < n && bytes[runStart + run] === bytes[runStart]) run++;
      if (run >= 4) break;
      runStart += run;
    }
    if (runStart >= n) {
      runStart = n;
      run = 0;
    }
    // the bytes before it, as literal stretches of up to 128
    while (i < runStart) {
      const count = Math.min(128, runStart - i);
      out.push(count);
      for (let k = 0; k < count; k++) out.push(bytes[i + k]);
      i += count;
    }
    if (run >= 4) {
      out.push(128 + run, bytes[runStart]);
      i = runStart + run;
    }
  }
}

/**
 * The bytes of one scanline of `width` pixels: `row` holds the pixels' RGBA floats (width × 4, linear; alpha ignored;
 * negative, NaN and infinite values black, and a missing float reads as NaN).
 */
export function encodeScanline(row: Float32Array, width: number): Uint8Array {
  const out = wasm.call(4201, [row, width]);
  if (out === NO_WASM) return encodeScanlineTs(row, width);
  return out as Uint8Array;
}

/** encodeScanline's TypeScript body: the fallback where the module is not in use, and what its check compares with. */
export function encodeScanlineTs(row: Float32Array, width: number): Uint8Array {
  const line = new Uint8Array(width * 4);
  for (let x = 0; x < width; x++) {
    const p = x * 4;
    rgbe(row[p], row[p + 1], row[p + 2], line, x * 4);
  }
  if (width < 8 || width > 32767) return line;
  const out: number[] = [2, 2, width >> 8, width & 255];
  const channel = new Uint8Array(width);
  for (let c = 0; c < 4; c++) {
    for (let x = 0; x < width; x++) channel[x] = line[x * 4 + c];
    encodeChannel(channel, out);
  }
  return Uint8Array.from(out);
}
