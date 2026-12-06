// TGA pictures, read and written as PNG so a browser can show them. A 3D Studio file's pictures are
// usually TGA, which no browser opens. A TGA is a header of 18 bytes (the id field's length, the
// colour map, the image type, the size, the pixel depth and the descriptor with the origin bit), then
// the colour map if there is one, then the pixels, uncompressed or run-length packed. Types 1, 2 and 3
// (colour mapped, true colour and grey) and their packed forms 9, 10 and 11 are read, at the depths a
// 3D Studio picture takes: 8 bits (indexed or grey), 15 or 16 bits (5-5-5, read with no alpha), 24 and
// 32 bits. Rows come in bottom up unless the descriptor's origin bit says top down; both are read.
// Nothing is read from the picture's id field or its footer. No dependencies: the PNG is deflated by
// export/flate.ts and checked with core/bytes.ts's CRC-32.

import { crc32 } from "../core/bytes.ts";
import { deflate } from "../export/flate.ts";

/** A decoded picture: its size, and its pixels as RGBA bytes, rows from the top. */
export interface TgaImage {
  width: number;
  height: number;
  rgba: Uint8Array;
}

/** the most pixels a picture may have: larger ones are refused rather than decoded */
const MAX_PIXELS = 16 * 1024 * 1024;
const HEADER = 18;
const TOP_ORIGIN = 0x20;

/** The file's pixels as RGBA: `size` bytes of `depth` bits at `at` (a 16-bit 5-5-5 pixel is read with no alpha). */
function colourAt(bytes: Uint8Array, at: number, size: number, depth: number): [number, number, number, number] {
  if (size === 1) {
    const v = bytes[at];
    return [v, v, v, 255];
  }
  if (depth === 15 || depth === 16) {
    const v = bytes[at] | (bytes[at + 1] << 8);
    const five = (n: number): number => Math.round(((n & 31) * 255) / 31);
    return [five(v >> 10), five(v >> 5), five(v), 255];
  }
  // 24 and 32 bits are stored blue, green, red and then alpha
  return [bytes[at + 2], bytes[at + 1], bytes[at], size === 4 ? bytes[at + 3] : 255];
}

/**
 * A TGA file as RGBA. Throws an Error naming the problem for a file that is not a TGA picture Rodeo
 * reads (a bad header, a picture cut short, an interleaved one, or one too large to hold).
 */
export function readTga(bytes: Uint8Array): TgaImage {
  if (bytes.length < HEADER) throw new Error("it is too short to be a TGA picture");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const idLength = bytes[0];
  const mapType = bytes[1];
  const type = bytes[2];
  const mapFirst = dv.getUint16(3, true);
  const mapLength = dv.getUint16(5, true);
  const mapDepth = bytes[7];
  const width = dv.getUint16(12, true);
  const height = dv.getUint16(14, true);
  const depth = bytes[16];
  const descriptor = bytes[17];
  // types 9, 10 and 11 are types 1, 2 and 3 packed by run length
  const packed = type >= 8;
  const kind = packed ? type - 8 : type;
  if (kind !== 1 && kind !== 2 && kind !== 3) throw new Error(`the TGA's image type ${type} is not one Rodeo reads`);
  if (width === 0 || height === 0) throw new Error("the TGA has no pixels");
  if (width * height > MAX_PIXELS) throw new Error(`the TGA is ${width} by ${height}, too large to read`);
  if (descriptor >> 6) throw new Error("an interleaved TGA is not read");
  const pixelSize = kind === 1 ? 1 : depth === 8 ? 1 : depth === 16 || depth === 15 ? 2 : depth === 24 ? 3 : depth === 32 ? 4 : 0;
  if (kind === 1 && (mapType !== 1 || depth !== 8)) throw new Error("a colour-mapped TGA must have 8-bit indices and a colour map");
  if (kind === 3 && depth !== 8) throw new Error(`a grey TGA of ${depth} bits per pixel is not read`);
  if (kind !== 1 && (mapType !== 0 && mapType !== 1)) throw new Error("the TGA's colour map flag is not 0 or 1");
  if (pixelSize === 0) throw new Error(`a TGA of ${depth} bits per pixel is not read`);
  const mapEntry = mapDepth === 15 || mapDepth === 16 ? 2 : mapDepth === 24 ? 3 : mapDepth === 32 ? 4 : 0;
  if (kind === 1 && mapEntry === 0) throw new Error(`a TGA colour map of ${mapDepth} bits per entry is not read`);
  const mapStart = HEADER + idLength;
  const pixelStart = kind === 1 ? mapStart + mapLength * mapEntry : mapStart + (mapType === 1 ? mapLength * (mapEntry || 0) : 0);
  if (pixelStart > bytes.length) throw new Error("the TGA is cut short before its pixels");

  const n = width * height;
  const rgba = new Uint8Array(4 * n);
  // a pixel's colour: its index into the colour map, or the pixel itself
  const pixel = (at: number): [number, number, number, number] => {
    if (kind !== 1) return colourAt(bytes, at, pixelSize, depth);
    const index = bytes[at] - mapFirst;
    if (index < 0 || index >= mapLength) return [0, 0, 0, 255];
    return colourAt(bytes, mapStart + index * mapEntry, mapEntry, mapDepth);
  };
  const put = (i: number, c: [number, number, number, number]): void => {
    // the pixels come in row by row, from the bottom unless the origin bit says the top
    const row = Math.floor(i / width);
    const col = i - row * width;
    const y = descriptor & TOP_ORIGIN ? row : height - 1 - row;
    const at = 4 * (y * width + col);
    rgba[at] = c[0];
    rgba[at + 1] = c[1];
    rgba[at + 2] = c[2];
    rgba[at + 3] = c[3];
  };

  let at = pixelStart;
  if (!packed) {
    if (at + n * pixelSize > bytes.length) throw new Error("the TGA's pixels are cut short");
    for (let i = 0; i < n; i++, at += pixelSize) put(i, pixel(at));
  } else {
    let i = 0;
    while (i < n) {
      if (at >= bytes.length) throw new Error("the TGA's packed pixels are cut short");
      const header = bytes[at++];
      const count = (header & 0x7f) + 1;
      if (i + count > n) throw new Error("a run of the TGA's packed pixels runs past its end");
      if (header & 0x80) {
        // one pixel repeated
        if (at + pixelSize > bytes.length) throw new Error("the TGA's packed pixels are cut short");
        const c = pixel(at);
        at += pixelSize;
        for (let k = 0; k < count; k++) put(i++, c);
      } else {
        // a run of pixels of their own
        if (at + count * pixelSize > bytes.length) throw new Error("the TGA's packed pixels are cut short");
        for (let k = 0; k < count; k++, at += pixelSize) put(i++, pixel(at));
      }
    }
  }
  return { width, height, rgba };
}

/** A PNG of RGBA pixels: 8 bits a channel, every row unfiltered, deflated as one zlib stream. */
export function pngOf(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const stride = 4 * width;
  const raw = new Uint8Array(height * (1 + stride));
  for (let y = 0; y < height; y++) raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (1 + stride) + 1);
  const head = new Uint8Array(13);
  const hv = new DataView(head.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  // 8 bits, colour type 6 (RGBA), deflate, no filter method change, no interlace
  head[8] = 8;
  head[9] = 6;
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const v = new DataView(out.buffer);
    v.setUint32(0, data.length);
    const name = new TextEncoder().encode(type);
    out.set(name, 4);
    out.set(data, 8);
    v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const parts = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk("IHDR", head), chunk("IDAT", deflate(raw)), chunk("IEND", new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** A TGA file as a PNG of the same picture. Throws the reason when it is not a TGA Rodeo reads. */
export function tgaPng(bytes: Uint8Array): Uint8Array {
  const img = readTga(bytes);
  return pngOf(img.width, img.height, img.rgba);
}
