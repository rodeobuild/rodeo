// Picture helpers for EMF+ images ([MS-EMFPLUS] image objects): the size of a PNG or JPEG the file holds as it is, and
// the pixels of a raw bitmap (32 and 24 bits a pixel, in the formats GDI+ writes). A JPEG is never decoded here, since
// the app draws it from its own bytes; a raw bitmap is composited on white, since a PNG written from it has no alpha.

import type { Rgb } from "@rodeo.build/codecs";

/** A picture the file holds encoded: its type for the PDF picture, and its pixel size from its own header. */
export interface EncodedImage {
  readonly mime: "image/png" | "image/jpeg";
  readonly width: number;
  readonly height: number;
}

/** The PNG or JPEG a bytes array holds, read from its header (no decoding), or null for any other format. */
export function encodedImage(bytes: Uint8Array): EncodedImage | null {
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // the IHDR chunk comes first: its width and height are big-endian at 16 and 20
    const width = v.getUint32(16);
    const height = v.getUint32(20);
    return width > 0 && height > 0 ? { mime: "image/png", width, height } : null;
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    // walk the marker segments to the frame header (SOF0 to SOF15, without DHT, JPG and DAC), which has the size
    let p = 2;
    while (p + 4 <= bytes.length) {
      if (bytes[p] !== 0xff) return null;
      const m = bytes[p + 1];
      if (m === 0xff) {
        p += 1;
        continue;
      }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
        p += 2;
        continue;
      }
      if (m === 0xd9) return null;
      const len = (bytes[p + 2] << 8) | bytes[p + 3];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        if (p + 9 > bytes.length) return null;
        const height = (bytes[p + 5] << 8) | bytes[p + 6];
        const width = (bytes[p + 7] << 8) | bytes[p + 8];
        return width > 0 && height > 0 ? { mime: "image/jpeg", width, height } : null;
      }
      p += 2 + len;
    }
    return null;
  }
  return null;
}

/** GDI+ pixel format numbers of the raw bitmaps read here. */
const PF_32_RGB = 0x22009;
const PF_32_ARGB = 0x26200a;
const PF_32_PARGB = 0xe200b;
const PF_24_RGB = 0x21808;

/**
 * The top-down RGB pixels of a raw bitmap of `width` by `height`, `stride` bytes a row, in one of the 32 or 24-bit
 * formats above (bytes are blue, green, red, then alpha or padding). Alpha is composited on white. Returns a message
 * for any other format or a bitmap whose rows are past the bytes.
 */
export function rawRgb(bytes: Uint8Array, width: number, height: number, stride: number, format: number): Rgb | string {
  const bpp = format === PF_24_RGB ? 3 : format === PF_32_RGB || format === PF_32_ARGB || format === PF_32_PARGB ? 4 : 0;
  if (!bpp) return `bitmaps in pixel format ${format.toString(16)} are not read`;
  if (width < 1 || height < 1 || stride < width * bpp || stride * height > bytes.length) return "a raw bitmap is shorter than its size";
  const rgb = new Uint8Array(width * height * 3);
  const alpha = bpp === 4 && format !== PF_32_RGB;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const s = y * stride + x * bpp;
      const a = alpha ? bytes[s + 3] / 255 : 1;
      const o = (y * width + x) * 3;
      rgb[o] = Math.round(bytes[s + 2] * a + 255 * (1 - a));
      rgb[o + 1] = Math.round(bytes[s + 1] * a + 255 * (1 - a));
      rgb[o + 2] = Math.round(bytes[s] * a + 255 * (1 - a));
    }
  }
  return { width, height, rgb };
}
