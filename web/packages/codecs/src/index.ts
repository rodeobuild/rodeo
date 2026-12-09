// @rodeo.build/codecs: the byte formats CAD and 3D files are built from, read and written with no dependencies and
// no DOM, so they run the same in a browser, a worker, Node, Deno or Bun. Little-endian numbers and CRC-32 (bytes),
// zlib and raw deflate (flate), gzip, zip archives both ways, a small XML reader, TGA, PNG, JPEG, bitmap, TIFF and texture
// pictures, OLE compound files, files written in parts, and STEP strings.

import { NO_WASM } from "@rodeo.build/format";
import { deflate as deflateTs, inflate as inflateTs, inflateRaw as inflateRawTs } from "./flate.ts";
import { gunzip as gunzipTs } from "./gzip.ts";
import { stepString as stepStringTs } from "./step21.ts";
import { zipFiles as zipFilesTs } from "./zip.ts";
import { wasm } from "./wasm.ts";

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
export { pngOf, readTga, tgaPng, type TgaImage } from "./tga.ts";
export { imageMime, pictureOf, type ImageMime } from "./picture.ts";
export { isCompoundFile, readCompoundFile } from "./cfb.ts";
export { dibBitsOffset, MAX_DIB_PIXELS, maskAlpha, pngRgb, readDib, type Rgb, type SrcRect } from "./dib.ts";
export { decodeJpeg, decodeJpegSamples, type JpegPixels, type JpegSamples } from "./jpeg.ts";
export { decodePng, encodePng, inflateZlib, type PngImage } from "./png.ts";
export { ADAM7, adam7Rows, paeth, unfilterRows } from "./pngInterlace.ts";
export { encodeParts, joinParts, partsBlob, PartsWriter } from "./parts.ts";
export { encodeBmp, encodeTiff, recolor, type ImageColor, type Pixels } from "./tiffBmp.ts";
export { wasm } from "./wasm.ts";
