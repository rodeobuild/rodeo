// A smaller PNG for a picture with clear parts, which a JPEG can't hold (Tools > Compress Images…):
// its colours are cut down to a palette of at most 256 (median cut, clear pixels kept as one clear
// entry) and written as an indexed PNG. Pure code, no canvas, so a check can run it in Node.

import { crc32 } from "@rodeo.build/vwx/bytes";
import { quantise, type Indexed } from "@rodeo.build/psd/quantise";

// the palette cut is in @rodeo.build/psd (quantise.ts, psd.wasm once started); the PNG writing stays here
export { quantise, type Indexed };

/** zlib-compressed `raw`, by the browser's (or Node's) own deflate. */
async function zlib(raw: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([raw as BlobPart]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** An indexed PNG of `picture`: the palette, a tRNS chunk for its clear and part-clear colours, rows filtered with Up (type 2) or none. */
export async function indexedPng(picture: Indexed, width: number, height: number): Promise<Uint8Array> {
  const { palette, indices } = picture;
  const colours = palette.length / 4;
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
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const head = new Uint8Array(13);
  const hv = new DataView(head.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  head[8] = 8;
  head[9] = 3; // indexed colour
  const plte = new Uint8Array(colours * 3);
  const alpha = new Uint8Array(colours);
  let lastPart = -1;
  for (let c = 0; c < colours; c++) {
    plte.set(palette.subarray(c * 4, c * 4 + 3), c * 3);
    alpha[c] = palette[c * 4 + 3];
    if (alpha[c] !== 255) lastPart = c;
  }
  const parts = [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk("IHDR", head), chunk("PLTE", plte)];
  if (lastPart >= 0) parts.push(chunk("tRNS", alpha.subarray(0, lastPart + 1)));
  parts.push(chunk("IDAT", await zlib(raw)), chunk("IEND", new Uint8Array(0)));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** `rgba` pixels as an indexed PNG with at most 256 colours. */
export async function pngPalette(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): Promise<Uint8Array> {
  return indexedPng(quantise(rgba, width, height), width, height);
}

/** Of two compression results (a picture, or a string for "stays as it is"), the picture with fewer bytes; a string only when both are strings. Never a bigger picture than either. */
export function smallest<T extends { readonly bytes: Uint8Array } | string>(a: T, b: T): T {
  if (typeof a === "string") return b;
  if (typeof b === "string") return a;
  return b.bytes.length < a.bytes.length ? b : a;
}
