// @rodeo.build/codecs: the byte formats CAD and 3D files are built from, read and written with no dependencies and
// no DOM, so they run the same in a browser, a worker, Node, Deno or Bun. Little-endian numbers and CRC-32 (bytes),
// zlib and raw deflate (flate), gzip, zip archives both ways, a small XML reader, TGA, PNG, JPEG, bitmap, TIFF and texture
// pictures, OLE compound files, files written in parts, and STEP strings.

import { NO_WASM } from "@rodeo.build/format";
import { deflate as deflateTs, inflate as inflateTs, inflateRaw as inflateRawTs } from "./flate.ts";
import { gunzip as gunzipTs } from "./gzip.ts";
import { stepString as stepStringTs } from "./step21.ts";
import { zipFiles as zipFilesTs } from "./zip.ts";
import { pictureOf as pictureOfTs, type ImageMime } from "./picture.ts";
import { decodePng as decodePngTs, encodePng as encodePngTs, inflateZlib as inflateZlibTs, type PngImage } from "./png.ts";
import { pngOf as pngOfTs, readTga as readTgaTs, tgaPng as tgaPngTs, type TgaImage } from "./tga.ts";
import { wasm } from "./wasm.ts";
import { decodeJpeg as decodeJpegTs, decodeJpegSamples as decodeJpegSamplesTs, type JpegPixels, type JpegSamples } from "./jpeg.ts";
import { pngRgb as pngRgbTs, readDib as readDibTs, type Rgb, type SrcRect } from "./dib.ts";
import { encodeBmp as encodeBmpTs, encodeTiff as encodeTiffTs, recolor as recolorTs, type ImageColor, type Pixels } from "./tiffBmp.ts";

export { concat, crc32, crc32Update, encodeUtf16, f32, f64, i16, i32, readAscii, readUtf16, setF32, setF64, setI16, setI32, setU16, setU32, setU32be, setU64, u16, u32, u32be, u64 } from "./bytes.ts";
/**
 * The smallest input (in bytes) that inflate, inflateRaw and gunzip hand to codecs.wasm. Measured in flateWasm.check.ts:
 * a call costs the module about 2 us more than the TypeScript, which is quicker up to about 80 bytes (a 72-byte stream
 * 1.8 us, 4.0 us through the module) and slower from about 100 (a 103-byte stream 10 us, 4.6 us). deflate goes to the
 * module at every size: it is faster from 16 bytes (22 us against 10 us).
 */
const MODULE_FROM = 96;

/** zlib's inflate: codecs.wasm when the program has handed it the module, else flate.ts; the same bytes, or the same error. */
export function inflate(z: Uint8Array): Uint8Array {
  if (z.length < MODULE_FROM) return inflateTs(z);
  const out = wasm.call(100, [z]);
  return out === NO_WASM ? inflateTs(z) : (out as Uint8Array);
}

/** inflate of a raw deflate stream, after `dictionary` (what its back-references may reach into). */
export function inflateRaw(raw: Uint8Array, dictionary?: Uint8Array): Uint8Array {
  if (raw.length < MODULE_FROM) return inflateRawTs(raw, dictionary);
  const out = wasm.call(101, [raw, dictionary]);
  return out === NO_WASM ? inflateRawTs(raw, dictionary) : (out as Uint8Array);
}

/** deflate as a zlib stream, the same bytes as flate.ts's. */
export function deflate(data: Uint8Array): Uint8Array {
  const out = wasm.call(102, [data]);
  return out === NO_WASM ? deflateTs(data) : (out as Uint8Array);
}

/** A gzip file's inflated bytes. */
export function gunzip(bytes: Uint8Array): Uint8Array {
  if (bytes.length < MODULE_FROM) return gunzipTs(bytes);
  const out = wasm.call(200, [bytes]);
  return out === NO_WASM ? gunzipTs(bytes) : (out as Uint8Array);
}

/**
 * A zip archive of the files. Deflated archives go to codecs.wasm at every size (measured in archiveWasm.check.ts: 50 MB
 * in 1.1 s against 1.9 s, and a 1 KB archive in 123 us against 370 us). A stored archive is only copied, which the
 * module's copying in and out makes slower (50 MB: 148 ms against 122 ms), so it stays zip.ts's. The MS-DOS time and
 * date are taken from the clock here, as zip.ts takes them, and given to the module.
 */
export function zipFiles(files: readonly (readonly [string, Uint8Array])[], stored = false): Uint8Array {
  if (stored) return zipFilesTs(files, stored);
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((Math.max(1980, now.getFullYear()) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const out = wasm.call(400, [files, false, time, date]);
  return out === NO_WASM ? zipFilesTs(files, stored) : (out as Uint8Array);
}

/**
 * The smallest text (in UTF-16 units) that stepString hands to codecs.wasm. Measured in archiveWasm.check.ts: a call
 * costs more than the TypeScript takes below a few KB (1,000 characters 61 us against 41 us), and the module is faster
 * from about 10,000 (157 us against 108 us), 1 MB in 9 ms against 28 ms.
 */
const STEP_FROM = 8192;

/** A STEP string: codecs.wasm for a long text, step21.ts for a short one; the same characters. */
export function stepString(s: string): string {
  if (s.length < STEP_FROM) return stepStringTs(s);
  const out = wasm.call(1400, [s]);
  return out === NO_WASM ? stepStringTs(s) : (out as string);
}

export { unzip } from "./unzip.ts";
export { attr, child, childrenNamed, decodeEntities, find, findAll, parseXml, type XmlNode } from "./xml.ts";
export type { ImageMime, PngImage, TgaImage };
export { imageMime } from "./picture.ts";

/**
 * The smallest TGA (in bytes) that readTga hands to codecs.wasm. Measured (TypeScript against the module, per call): a call
 * costs the module about 5 us, so a 16 x 16 picture (1 KB) reads in 5.0 us and 4.6 us, and an 8 x 8 one is quicker in
 * TypeScript (1.6 us and 7.1 us). pngOf, tgaPng, encodePng, decodePng and inflateZlib are quicker in the module at every size.
 */
const TGA_FROM = 1024;

/** A decoded TGA picture, as tga.ts reads it: codecs.wasm when the program has handed it the module, else tga.ts. */
export function readTga(bytes: Uint8Array): TgaImage {
  if (bytes.length < TGA_FROM) return readTgaTs(bytes);
  const img = wasm.call(700, [bytes]);
  return img === NO_WASM ? readTgaTs(bytes) : (img as TgaImage);
}

/** A PNG of RGBA pixels, as tga.ts's pngOf makes it. */
export function pngOf(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const out = wasm.call(701, [width, height, rgba]);
  return out === NO_WASM ? pngOfTs(width, height, rgba) : (out as Uint8Array);
}

/** A TGA file as a PNG of the same picture. */
export function tgaPng(bytes: Uint8Array): Uint8Array {
  const out = wasm.call(702, [bytes]);
  return out === NO_WASM ? tgaPngTs(bytes) : (out as Uint8Array);
}

/** A texture picture as a texture can show it (see picture.ts); null for any other picture, or a TGA that can't be read. */
export function pictureOf(bytes: Uint8Array, name: string): { image: Uint8Array; mime: ImageMime } | null {
  // only a TGA is decoded (a PNG, JPEG and the rest are handed back as they are, which TypeScript does faster)
  if (!/\.tga$/i.test(name)) return pictureOfTs(bytes, name);
  const out = wasm.call(801, [bytes, name]);
  return out === NO_WASM ? pictureOfTs(bytes, name) : (out as { image: Uint8Array; mime: ImageMime } | null);
}

export { isCompoundFile, readCompoundFile } from "./cfb.ts";

export { dibBitsOffset, MAX_DIB_PIXELS, maskAlpha, type Rgb, type SrcRect } from "./dib.ts";
export type { ImageColor, JpegPixels, JpegSamples, Pixels };

/**
 * A JPEG as top-down RGB pixels (jpeg.ts's decodeJpeg): codecs.wasm when the program has handed it the module, else
 * jpeg.ts; the same pixels, or the same error. Measured in jpegWasm.check.ts: the module decodes a 2048 x 2048 JPEG in
 * 130 ms against 1.2 to 1.6 s, and a 64 x 64 one in 0.2 ms against 1.1 ms, so every size goes to it.
 */
export function decodeJpeg(bytes: Uint8Array): JpegPixels {
  const out = wasm.call(1000, [bytes]);
  return out === NO_WASM ? decodeJpegTs(bytes) : (out as JpegPixels);
}

/** A JPEG's samples: gray, RGB or CMYK as the file stores them (see jpeg.ts's decodeJpegSamples); the module at every size. */
export function decodeJpegSamples(bytes: Uint8Array): JpegSamples {
  const out = wasm.call(1001, [bytes]);
  return out === NO_WASM ? decodeJpegSamplesTs(bytes) : (out as JpegSamples);
}

/**
 * The smallest bitmap (in bytes) that readDib hands to codecs.wasm, and the smallest picture (in RGB bytes) that pngRgb
 * takes, and the smallest RGBA picture (in bytes) that the TIFF and BMP writers and recolor take. Measured in
 * jpegWasm.check.ts: a 16 x 16 bitmap reads in 9 us in the module and 14 us in TypeScript, a 64 x 64 PNG takes 68 us
 * against 120 us; a 128 x 128 picture is written about as fast either way and 2048 x 2048 two to three times faster.
 */
const DIB_FROM = 1024;
const PNG_FROM = 12288;
const PICTURE_FROM = 65536;

/** A device-independent bitmap cut to a source rectangle as top-down RGB (dib.ts's readDib): codecs.wasm, else dib.ts. */
export function readDib(bytes: Uint8Array, bmi: number, bmiSize: number, bits: number, bitsSize: number, src: SrcRect, usage: number): Rgb | string {
  if (bytes.length < DIB_FROM) return readDibTs(bytes, bmi, bmiSize, bits, bitsSize, src, usage);
  const out = wasm.call(1100, [bytes, bmi, bmiSize, bits, bitsSize, { x: src.x, y: src.y, w: src.w, h: src.h }, usage]);
  return out === NO_WASM ? readDibTs(bytes, bmi, bmiSize, bits, bitsSize, src, usage) : (out as Rgb | string);
}

/** A PNG (8-bit RGB, stored) of top-down RGB pixels (dib.ts's pngRgb): codecs.wasm, else dib.ts. */
export function pngRgb(width: number, height: number, rgb: Uint8Array): Uint8Array {
  if (rgb.length < PNG_FROM) return pngRgbTs(width, height, rgb);
  const out = wasm.call(1101, [width, height, rgb]);
  return out === NO_WASM ? pngRgbTs(width, height, rgb) : (out as Uint8Array);
}

/** The RGBA pixels as a 24-bit BMP (tiffBmp.ts's encodeBmp): codecs.wasm for a picture of 128 x 128 or more, else tiffBmp.ts. */
export function encodeBmp(px: Pixels, dpi: number): Uint8Array<ArrayBuffer> {
  if (px.data.length < PICTURE_FROM) return encodeBmpTs(px, dpi);
  const out = wasm.call(1200, [{ width: px.width, height: px.height, data: new Uint8Array(px.data.buffer, px.data.byteOffset, px.data.byteLength) }, dpi]);
  return out === NO_WASM ? encodeBmpTs(px, dpi) : (out as Uint8Array<ArrayBuffer>);
}

/** The RGBA pixels as a TIFF (tiffBmp.ts's encodeTiff): codecs.wasm for a picture of 128 x 128 or more, else tiffBmp.ts. */
export function encodeTiff(px: Pixels, opts: { alpha: boolean; gray: boolean; dpi: number }): Uint8Array<ArrayBuffer> {
  if (px.data.length < PICTURE_FROM) return encodeTiffTs(px, opts);
  const out = wasm.call(1201, [{ width: px.width, height: px.height, data: new Uint8Array(px.data.buffer, px.data.byteOffset, px.data.byteLength) }, { alpha: opts.alpha, gray: opts.gray, dpi: opts.dpi }]);
  return out === NO_WASM ? encodeTiffTs(px, opts) : (out as Uint8Array<ArrayBuffer>);
}

/** The pixels turned grey or black and white, in place (tiffBmp.ts's recolor): codecs.wasm for 128 x 128 or more, else tiffBmp.ts. */
export function recolor(data: Uint8ClampedArray, color: ImageColor): void {
  if (data.length < PICTURE_FROM) return recolorTs(data, color);
  const out = wasm.call(1202, [new Uint8Array(data.buffer, data.byteOffset, data.byteLength), color]);
  if (out === NO_WASM) return recolorTs(data, color);
  data.set(out as Uint8Array);
}
/** A PNG file's RGBA pixels, as png.ts decodes them: codecs.wasm when the program has handed it the module, else png.ts. */
export function decodePng(bytes: Uint8Array): PngImage {
  const img = wasm.call(900, [bytes]);
  return img === NO_WASM ? decodePngTs(bytes) : (img as PngImage);
}

/** A PNG file of pixels, 8 bits a channel (see png.ts's encodePng). */
export function encodePng(width: number, height: number, channels: 3 | 4, pixels: Uint8Array): Uint8Array {
  const out = wasm.call(901, [width, height, channels, pixels]);
  return out === NO_WASM ? encodePngTs(width, height, channels, pixels) : (out as Uint8Array);
}

/** zlib's inflate of a PNG's image data (see png.ts's inflateZlib). */
export function inflateZlib(src: Uint8Array): Uint8Array {
  const out = wasm.call(902, [src]);
  return out === NO_WASM ? inflateZlibTs(src) : (out as Uint8Array);
}
export { ADAM7, adam7Rows, paeth, unfilterRows } from "./pngInterlace.ts";
export { encodeParts, joinParts, partsBlob, PartsWriter } from "./parts.ts";
export { wasm } from "./wasm.ts";
