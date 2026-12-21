// The bitmaps inside EMF records, for the EMF reader (@rodeo.build/emf): readDib reads a device-independent bitmap (its
// BITMAPINFOHEADER or core header, its colour table or bit masks, and its bits) and cuts out the
// source rectangle a STRETCHDIBITS, SETDIBITSTODEVICE or BITBLT names, as top-down RGB pixels.
// pngRgb writes those pixels as a PNG for the page's pictures. The reader runs synchronously, so the
// PNG's image data is stored, not deflated (no zlib here): a picture is three bytes a pixel.
// Bitmaps the reader does not decode (compressed, palette-indexed by the DC, or in a bit depth it
// doesn't unpack) come back as a reason string, and the caller counts them.

/** top-down RGB pixels, three bytes a pixel, row by row from the top left */
export interface Rgb {
  readonly width: number;
  readonly height: number;
  readonly rgb: Uint8Array;
}

/** A source rectangle in the bitmap's own pixels (x from the left; y from the top for a top-down bitmap, from the bottom for a bottom-up one, as GDI counts it). */
export interface SrcRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Most pixels a picture may have: past this the bitmap is left out and counted (a stored PNG is three bytes a pixel). */
export const MAX_DIB_PIXELS = 25_000_000;

const BI_RGB = 0;
const BI_BITFIELDS = 3;
const DIB_PAL_COLORS = 1;

/** A channel of a 16 or 32-bit pixel: its bit mask, read as a shift and a width. */
interface Channel {
  readonly shift: number;
  readonly bits: number;
}

function channelOf(mask: number): Channel {
  if (mask === 0) return { shift: 0, bits: 0 };
  let shift = 0;
  while (!((mask >>> shift) & 1)) shift++;
  let bits = 0;
  // a run that reaches the top bit ends there: a shift of 32 is a shift of 0, so an all-ones mask would never end
  while (shift + bits < 32 && (mask >>> (shift + bits)) & 1) bits++;
  return { shift, bits };
}

/** A channel's value, scaled to 0 to 255. */
function scale(v: number, c: Channel): number {
  if (c.bits === 0) return 0;
  // 2 ** bits, not 1 << bits, which is negative for 31 bits and 1 for 32
  const max = 2 ** c.bits - 1;
  return Math.round((v * 255) / max);
}

/**
 * The bitmap at `bmi` (its header and colour table or masks, `bmiSize` bytes at most) and its bits at
 * `bits` (`bitsSize` bytes, or the size the rows need when 0), cut to `src` and turned top-down. A
 * source rectangle that runs past the bitmap is filled with white where it does.
 */
export function readDib(bytes: Uint8Array, bmi: number, bmiSize: number, bits: number, bitsSize: number, src: SrcRect, usage: number): Rgb | string {
  if (bmiSize < 12 || bmi + 12 > bytes.length) return "a bitmap header that runs past the file";
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerSize = v.getUint32(bmi, true);
  if (headerSize < 12 || headerSize > bmiSize) return "a bitmap header of an unknown size";
  const core = headerSize === 12;
  let width: number;
  let height: number;
  let bpp: number;
  let compression = BI_RGB;
  let clrUsed = 0;
  if (core) {
    width = v.getUint16(bmi + 4, true);
    height = v.getUint16(bmi + 6, true);
    bpp = v.getUint16(bmi + 10, true);
  } else {
    if (bmi + 40 > bytes.length) return "a bitmap header that runs past the file";
    width = v.getInt32(bmi + 4, true);
    height = v.getInt32(bmi + 8, true);
    bpp = v.getUint16(bmi + 14, true);
    compression = v.getUint32(bmi + 16, true);
    clrUsed = v.getUint32(bmi + 32, true);
  }
  if (usage === DIB_PAL_COLORS) return "a bitmap that takes the device palette";
  if (compression !== BI_RGB && compression !== BI_BITFIELDS) return "a compressed bitmap";
  if (width <= 0 || height === 0) return "an empty bitmap";
  const h = Math.abs(height);
  const bottomUp = height > 0;
  if (width * h > MAX_DIB_PIXELS) return "a bitmap too large to read";
  if (![1, 4, 8, 16, 24, 32].includes(bpp)) return `a ${bpp}-bit bitmap`;

  // the masks of a 16 or 32-bit bitmap: after a 40-byte header they follow it, in a newer header they are in it
  let masks: [number, number, number] | null = null;
  let tableAt = bmi + headerSize;
  if (bpp >= 16) {
    // the masks sit at the end of a 40-byte header, or inside a newer header at the same place
    if (compression === BI_BITFIELDS) {
      if (bmi + 40 + 12 > bytes.length) return "bit masks that run past the file";
      masks = [v.getUint32(bmi + 40, true), v.getUint32(bmi + 44, true), v.getUint32(bmi + 48, true)];
      if (headerSize === 40) tableAt = bmi + 40 + 12;
    } else if (bpp === 16) masks = [0x7c00, 0x3e0, 0x1f];
    else masks = [0xff0000, 0xff00, 0xff];
  }
  const entry = core ? 3 : 4;
  const colours = bpp <= 8 ? clrUsed || 1 << bpp : 0;
  if (bpp <= 8 && tableAt + colours * entry > bytes.length) return "a colour table that runs past the file";

  const stride = Math.floor((width * bpp + 31) / 32) * 4;
  const need = stride * h;
  if (bitsSize !== 0 && bitsSize < need) return "bits shorter than the rows need";
  if (bits + need > bytes.length) return "bits that run past the file";

  const cw = src.w;
  const ch = src.h;
  if (cw <= 0 || ch <= 0) return "an empty source rectangle";
  if (cw * ch > MAX_DIB_PIXELS) return "a source rectangle too large to read";
  const out = new Uint8Array(cw * ch * 3);
  const palette = bpp <= 8 ? Array.from({ length: colours }, (_, k) => {
    const o = tableAt + k * entry;
    return [bytes[o + 2], bytes[o + 1], bytes[o]];
  }) : null;
  const chans = masks ? masks.map(channelOf) : null;
  for (let r = 0; r < ch; r++) {
    // the file row the output row comes from: a bottom-up bitmap is stored bottom row first, and its
    // source rectangle counts rows from the bottom, so file row b is the bottom row b
    const fileRow = bottomUp ? src.y + (ch - 1 - r) : src.y + r;
    const rowAt = bits + fileRow * stride;
    for (let c = 0; c < cw; c++) {
      const x = src.x + c;
      const o = (r * cw + c) * 3;
      if (x < 0 || x >= width || fileRow < 0 || fileRow >= h) {
        out[o] = out[o + 1] = out[o + 2] = 255;
        continue;
      }
      if (bpp === 24) {
        const q = rowAt + x * 3;
        out[o] = bytes[q + 2];
        out[o + 1] = bytes[q + 1];
        out[o + 2] = bytes[q];
      } else if (bpp === 32 || bpp === 16) {
        const q = rowAt + x * (bpp / 8);
        const px = bpp === 32 ? v.getUint32(q, true) : v.getUint16(q, true);
        if (chans) {
          out[o] = scale((px & masks![0]) >>> chans[0].shift, chans[0]);
          out[o + 1] = scale((px & masks![1]) >>> chans[1].shift, chans[1]);
          out[o + 2] = scale((px & masks![2]) >>> chans[2].shift, chans[2]);
        }
      } else {
        // 1, 4 and 8-bit: an index into the colour table, packed high bits first
        const perByte = 8 / bpp;
        const byte = bytes[rowAt + Math.floor(x / perByte)];
        const shift = 8 - bpp * ((x % perByte) + 1);
        const index = (byte >> shift) & ((1 << bpp) - 1);
        const colour = palette![index] ?? [0, 0, 0];
        out[o] = colour[0];
        out[o + 1] = colour[1];
        out[o + 2] = colour[2];
      }
    }
  }
  return { width: cw, height: ch, rgb: out };
}

/**
 * Where the bits of the DIB at `bmi` start, for a DIB whose bits follow its header, colour table and
 * bit masks in one block (WMF's DIBs; EMF names the bits' offset in the record). -1 when the header
 * doesn't read.
 */
export function dibBitsOffsetTs(bytes: Uint8Array, bmi: number): number {
  if (bmi + 16 > bytes.length) return -1;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerSize = v.getUint32(bmi, true);
  if (headerSize < 12 || bmi + headerSize > bytes.length) return -1;
  const core = headerSize === 12;
  let bpp: number;
  let compression = BI_RGB;
  let clrUsed = 0;
  if (core) bpp = v.getUint16(bmi + 10, true);
  else {
    if (bmi + 40 > bytes.length) return -1;
    bpp = v.getUint16(bmi + 14, true);
    compression = v.getUint32(bmi + 16, true);
    clrUsed = v.getUint32(bmi + 32, true);
  }
  // a 40-byte header with bit masks is followed by the three masks (12 bytes) before the colour table
  const masks = bpp >= 16 && compression === BI_BITFIELDS && headerSize === 40 ? 12 : 0;
  const colours = bpp <= 8 ? clrUsed || 1 << bpp : 0;
  return bmi + headerSize + masks + colours * (core ? 3 : 4);
}

/**
 * The alpha of a picture `width` by `height` pixels, from a mask bitmap read at the same size (sampled
 * nearest when the sizes differ). A pixel is opaque when `opaque` says so of its colour: a dark mask
 * pixel is opaque (a logo's AND mask, and a monochrome MASKBLT mask, where 0 is the picture), and a
 * transparent colour key makes the pixels that differ from it opaque (TRANSPARENTBLT).
 */
export function maskAlpha(mask: Rgb, width: number, height: number, opaque: (r: number, g: number, b: number) => boolean): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let r = 0; r < height; r++) {
    const mr = Math.min(mask.height - 1, Math.floor((r * mask.height) / height));
    for (let c = 0; c < width; c++) {
      const mc = Math.min(mask.width - 1, Math.floor((c * mask.width) / width));
      const q = (mr * mask.width + mc) * 3;
      out[r * width + c] = opaque(mask.rgb[q], mask.rgb[q + 1], mask.rgb[q + 2]) ? 255 : 0;
    }
  }
  return out;
}

// ---- PNG -----------------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (const x of bytes) {
    a = (a + x) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  for (let k = 0; k < 4; k++) out[4 + k] = type.charCodeAt(k);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/**
 * A PNG (8-bit RGB, no interlace) of `rgb`, `width` by `height` pixels, top row first. Its image
 * data is zlib stored blocks, so it is larger than a deflated PNG but needs no compression here.
 */
export function pngRgb(width: number, height: number, rgb: Uint8Array): Uint8Array {
  if (rgb.length !== width * height * 3) throw new Error("the pixels don't fill the picture");
  const rowBytes = width * 3 + 1;
  const raw = new Uint8Array(rowBytes * height);
  for (let r = 0; r < height; r++) raw.set(rgb.subarray(r * width * 3, (r + 1) * width * 3), r * rowBytes + 1);
  // zlib: a header, stored blocks of up to 65535 bytes, and the Adler-32 of the raw bytes
  const blocks = Math.max(1, Math.ceil(raw.length / 65535));
  const z = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  z[0] = 0x78;
  z[1] = 0x01;
  let o = 2;
  for (let b = 0; b < blocks; b++) {
    const start = b * 65535;
    const len = Math.min(65535, raw.length - start);
    z[o++] = b === blocks - 1 ? 1 : 0;
    z[o++] = len & 0xff;
    z[o++] = len >>> 8;
    z[o++] = ~len & 0xff;
    z[o++] = (~len >>> 8) & 0xff;
    z.set(raw.subarray(start, start + len), o);
    o += len;
  }
  new DataView(z.buffer).setUint32(o, adler32(raw));
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, width);
  iv.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", z.subarray(0, o + 4)), chunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const png = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    png.set(p, at);
    at += p.length;
  }
  return png;
}
