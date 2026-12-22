// @rodeo.build/codecs: the byte formats CAD and 3D files are built from, read and written with no dependencies and
// no DOM, so they run the same in a browser, a worker, Node, Deno or Bun. Little-endian numbers and CRC-32 (bytes),
// zlib and raw deflate (flate), gzip, zip archives both ways, a small XML reader, TGA, PNG, JPEG, bitmap, TIFF and texture
// pictures, OLE compound files, files written in parts, and STEP strings.

import { NO_WASM } from "@rodeo.build/format";
import { deflate as deflateTs, inflate as inflateTs, inflateRaw as inflateRawTs } from "./flate.ts";
import { gunzip as gunzipTs } from "./gzip.ts";
import { stepString as stepStringTs } from "./step21.ts";
import { zipFiles as zipFilesTs } from "./zip.ts";
import { unzip as unzipWith } from "./unzip.ts";
import { imageMimeTs, pictureOf as pictureOfTs, type ImageMime } from "./picture.ts";
import { decodePng as decodePngTs, encodePng as encodePngTs, inflateZlib as inflateZlibTs, type PngImage } from "./png.ts";
import { pngOf as pngOfTs, readTga as readTgaTs, tgaPng as tgaPngTs, type TgaImage } from "./tga.ts";
import { dibBitsOffsetTs, maskAlpha as maskAlphaTs } from "./dib.ts";
import { encodePartsTs, joinParts as joinPartsTs } from "./parts.ts";
import { readCompoundFileTs } from "./cfb.ts";
import { wasm } from "./wasm.ts";
import { decodeEntities as decodeEntitiesTs, parseXml as parseXmlTs, xmlOfFlat, type XmlFlat, type XmlNode } from "./xml.ts";
import { decodeJpeg as decodeJpegTs, decodeJpegSamples as decodeJpegSamplesTs, type JpegPixels, type JpegSamples } from "./jpeg.ts";
import { pngRgb as pngRgbTs, readDib as readDibTs, type Rgb, type SrcRect } from "./dib.ts";
import { encodeBmp as encodeBmpTs, encodeTiff as encodeTiffTs, recolor as recolorTs, type ImageColor, type Pixels } from "./tiffBmp.ts";
import { crc32 as crc32Ts, crc32Update as crc32UpdateTs } from "./bytes.ts";
import { adam7Rows as adam7RowsTs, unfilterRows as unfilterRowsTs } from "./pngInterlace.ts";
import { gifFile as gifFileTs, gifFrame as gifFrameTs, type GifFrameBlock, type GifFrameOptions, type GifHead, type GifPalette } from "./gif.ts";

export { concat, encodeUtf16, f32, f64, i16, i32, readAscii, readUtf16, setF32, setF64, setI16, setI32, setU16, setU32, setU32be, setU64, u16, u32, u32be, u64 } from "./bytes.ts";

/**
 * The smallest input (in bytes) that crc32 and crc32Update hand to codecs.wasm. Measured in tailWasm.check.ts (best of 5,
 * copy in included): the module's slicing-by-eight CRC is quicker from about 1 KB (1,024 bytes 1.9 us against 2.2 us,
 * 4 KB 3.7 against 8.8, 64 KB 40 against 141, 16 MB 9.7 ms against 36 ms), and a call costs it about 1.3 us, so 256
 * bytes (1.5 against 0.5) stays TypeScript. crc32Update in 64-byte pieces stays TypeScript at every piece size: a call per piece.
 */
const CRC_FROM = 1024;

/** The CRC-32 of the bytes: codecs.wasm from CRC_FROM bytes, else bytes.ts's; the same number. */
export function crc32(b: Uint8Array): number {
  if (b.length < CRC_FROM) return crc32Ts(b);
  const out = wasm.call(0, [b]);
  return out === NO_WASM ? crc32Ts(b) : (out as number);
}

/** The CRC-32 of the bytes `crc` is the CRC-32 of, followed by `b`: codecs.wasm from CRC_FROM bytes, else bytes.ts's. */
export function crc32Update(crc: number, b: Uint8Array): number {
  if (b.length < CRC_FROM) return crc32UpdateTs(crc, b);
  const out = wasm.call(1, [crc, b]);
  return out === NO_WASM ? crc32UpdateTs(crc, b) : (out as number);
}

/**
 * The smallest raw picture (in bytes, filter bytes included) that unfilterRows and adam7Rows hand to codecs.wasm. Measured
 * in tailWasm.check.ts (8-bit RGB, best of 5, copy in included): unfilterRows is quicker from 1,024 bytes (24 x 24 at 1.3 times,
 * 48 x 48 at 1.8), and level with TypeScript at 784 (16 x 16); adam7Rows is quicker from about 200 bytes (8 x 8 1.7 times,
 * 32 x 32 4.6) and slower at 55 (4 x 4, 0.8 times), so it takes 128 and up. Both return the same bytes, or the same error.
 */
const UNFILTER_FROM = 1024;
const ADAM7_FROM = 128;

/** The rows of a non-interlaced PNG with each filter undone: codecs.wasm from UNFILTER_FROM bytes, else pngInterlace.ts. */
export function unfilterRows(raw: Uint8Array, width: number, height: number, channels: number, depth: number): Uint8Array {
  if (raw.length < UNFILTER_FROM) return unfilterRowsTs(raw, width, height, channels, depth);
  const out = wasm.call(903, [raw, width, height, channels, depth]);
  return out === NO_WASM ? unfilterRowsTs(raw, width, height, channels, depth) : (out as Uint8Array);
}

/** The rows of an Adam7 interlaced PNG, as a whole image: codecs.wasm from ADAM7_FROM bytes, else pngInterlace.ts. */
export function adam7Rows(raw: Uint8Array, width: number, height: number, channels: number, depth: number): Uint8Array {
  if (raw.length < ADAM7_FROM) return adam7RowsTs(raw, width, height, channels, depth);
  const out = wasm.call(904, [raw, width, height, channels, depth]);
  return out === NO_WASM ? adam7RowsTs(raw, width, height, channels, depth) : (out as Uint8Array);
}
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

// Stay TypeScript, measured in tailWasm.check.ts's timings and the codecs' checks (best of 5, copy in included):
// - unzip and readCompoundFile return a Map of thunks that inflate on demand. The module must read every entry up
//   front and copy the whole archive in: a single entry of a 16 MB archive is a tie, and of a small one 10x slower
//   (xlsx-like, 12 x 4 KB: 22 us against 212 us). Reading every entry is 1.1 to 2 times quicker in the module, but
//   most callers read one or two, and an eager read would inflate an archive's whole contents for them.
// - isCompoundFile and parseXml are O(1) or near it in TypeScript (the text is sliced, not copied), while the module
//   copies the whole input in: parseXml on 4.8 MB is 0.17 ms in TypeScript against 12 ms; a 1 KB document 2 us against 11 us.
// - decodeEntities wins only where an entity sits every 20 characters and the text is 4 KB or more (1.01 to 1.10 times);
//   sparse entities and short text lose 3 to 8 times. Not worth a density test.
// - encodeParts: the module copies every piece in as a string and out again; 1.9 ms against 0.8 at 8 M characters
//   (2026-12-15), so it stays TypeScript. joinParts is routed from 30,000 lines once warm (see below).
// - dibBitsOffset and imageMime read only a header, so the copy of the whole input is all the module costs: 800 us
//   against 0.04 us at 16 MB. maskAlpha takes a predicate callback, which the module cannot receive.
// - paeth is one function call per byte of a row, and has no module operation.
// - zstd has no TypeScript here: blend reads it with fzstd (a devDependency), so the module's op 1500 is unrouted.
/**
 * The files of a zip archive, by path, read as asked for (unzip.ts): the directory in TypeScript, which reads only it,
 * and each deflated entry inflated by inflateRaw above, so in codecs.wasm from MODULE_FROM bytes (an entry read is
 * then 1.5 to 3 times faster: unzipRoute in archiveWasm.check.ts).
 */
export function unzip(bytes: Uint8Array): Map<string, () => Uint8Array> {
  return unzipWith(bytes, (raw) => inflateRaw(raw));
}
export { attr, child, childrenNamed, find, findAll, type XmlNode } from "./xml.ts";

/**
 * The smallest document (in UTF-16 units) that parseXml hands to codecs.wasm when its tags are dense enough (below). Measured
 * (Node, best of 5, copy in and out included, the flat tree built in TypeScript): 200 KB of tags 1.5 ms against 2.1, 2.6 MB of
 * landxml 12.5 against 16.0, 17 MB of gbXML 89 against 98 to 118 (the machine varied); 2 KB level. Float-heavy text is the
 * other way round (200 KB of numbers 0.10 ms against 0.009), so the document must be tag-dense.
 */
const XML_FROM = 16384;
// Both go to the module only once warm (wasm.warm, after the warm-up below): cold, op 600's first call in Chromium is never
// ahead (157 KB of tags 4.8 ms against 2.5, 1 MB 14.9 against 13.7, 2.1 MB level) and op 601's is behind (229 KB 2.8 against 2.2).

/** A small tag-dense document with attributes, text, entities, a comment and an empty element, for the warm-up. */
const WARM_XML = '<?xml version="1.0"?><r a="1">' + '<i id="a" x="1.5"><n>W &amp; co &#x41;</n><p x="1" y="2"/><!-- c --></i>'.repeat(40) + "</r>";
/** A text with entities and character references, for the warm-up. */
const WARM_ENTITIES = "a &amp; b &lt;c&gt; &quot;d&quot; &#65; &#x42; ".repeat(120);

// The density gate (tagsDense) goes to the module from four `<` in every 256 characters: teapots (3.4 per 256) takes 0.63 ms
// in the module against 0.53 in TypeScript, citygml (4.3) 12.0 against 14.0, landxml (7.5) 12.5 against 16.0.

/** Whether the document has tags densely enough (a probe of 64 windows of 512 characters, spread across it). */
function tagsDense(text: string): boolean {
  const n = text.length;
  const windows = 64;
  const size = 512;
  if (n <= windows * size) return true;
  let tags = 0;
  for (let w = 0; w < windows; w++) {
    const from = Math.floor((w * (n - size)) / (windows - 1));
    let at = text.indexOf("<", from);
    while (at >= 0 && at < from + size) {
      tags++;
      at = text.indexOf("<", at + 1);
    }
  }
  // four in every 256 characters: tags * 256 >= 4 * windows * size
  return tags * 64 >= windows * size;
}

/**
 * The root element of an XML document (xml.ts's parseXml): codecs.wasm's flat tree, built here, for a tag-dense document
 * of XML_FROM units or more; else xml.ts's. The same objects and the same error.
 */
export function parseXml(text: string): XmlNode {
  if (text.length < XML_FROM || !wasm.warm(600) || !tagsDense(text)) return parseXmlTs(text);
  const flat = wasm.call(600, [text], { oneBuffer: true });
  return flat === NO_WASM ? parseXmlTs(text) : xmlOfFlat(flat as XmlFlat);
}

/**
 * The smallest text (in UTF-16 units) with an `&` that decodeEntities hands to codecs.wasm. Measured in xmlWasm.check.ts's
 * timings (best of 5, copy in and out included, Node): at 200 KB with an entity every 20 characters the module takes 0.34 ms
 * against 0.79, and with one every 2,000 characters 0.08 against 0.09; at 4 KB 7 us against 16 (dense) and 2 against 2 (sparse);
 * at 1 KB it is level. Texts shorter than this, and texts without an `&`, stay in TypeScript.
 */
const ENTITIES_FROM = 4096;

/** The text with its entities and character references decoded: codecs.wasm for a long text with an `&`, else xml.ts's; the same string. */
export function decodeEntities(s: string): string {
  if (s.length < ENTITIES_FROM || !wasm.warm(601) || !s.includes("&")) return decodeEntitiesTs(s);
  const out = wasm.call(601, [s]);
  return out === NO_WASM ? decodeEntitiesTs(s) : (out as string);
}
export type { GifFrameBlock, GifFrameOptions, GifHead, GifPalette, ImageMime, PngImage, TgaImage };
/**
 * The image type of a file's first bytes (picture.ts's imageMimeTs), in codecs.wasm's op 800. The module copies the whole
 * input in to read a header: 0.43 us against the TypeScript's 0.15 us for a 16-byte PNG header (Node, 2026-12-15).
 */
export function imageMime(bytes: Uint8Array): ImageMime | null {
  const out = wasm.call(800, [bytes]);
  return out === NO_WASM ? imageMimeTs(bytes) : (out as ImageMime | null);
}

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

/** Whether a number is an integer in [lo, hi]. */
function intIn(v: unknown, lo: number, hi: number): boolean {
  return typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;
}

/**
 * One RGBA frame of a GIF file (gif.ts's gifFrame): its palette and the bytes it adds to the file. codecs.wasm when the program has
 * handed it the module and the frame is one it takes, else gif.ts. The same bytes.
 */
export function gifFrame(rgba: ArrayLike<number>, width: number, height: number, opts: GifFrameOptions = {}): GifFrameBlock {
  const px = rgba instanceof Uint8Array || rgba instanceof Uint8ClampedArray ? rgba : null;
  const fits =
    px !== null &&
    px.length > 0 &&
    px.length % 4 === 0 &&
    intIn(width, 0, 65535) &&
    intIn(height, 0, 65535) &&
    typeof (opts.delay ?? 0) === "number" &&
    intIn(opts.dispose ?? -1, -2147483648, 2147483647) &&
    intIn(opts.transparentIndex ?? 0, 0, 255);
  if (!fits) return gifFrameTs(rgba, width, height, opts);
  const view = new Uint8Array(px.buffer, px.byteOffset, px.byteLength);
  const out = wasm.call(1600, [
    view,
    {
      width,
      height,
      first: Boolean(opts.first),
      delay: opts.delay ?? 0,
      dispose: opts.dispose ?? -1,
      transparent: Boolean(opts.transparent),
      transparentIndex: opts.transparentIndex ?? 0,
    },
  ]);
  if (out === NO_WASM) return gifFrameTs(rgba, width, height, opts);
  const { palette, block } = out as { palette: Uint8Array; block: Uint8Array };
  const rows: GifPalette = [];
  for (let i = 0; i < palette.length; i += 3) rows.push([palette[i]!, palette[i + 1]!, palette[i + 2]!]);
  return { palette: rows, block };
}

/** Whether the header's values are ones the module gives the same bytes for. */
function gifHeadFits(head: GifHead, blocks: readonly Uint8Array[]): boolean {
  const colour = (c: unknown): boolean => Array.isArray(c) && c.length === 3 && intIn(c[0], 0, 255) && intIn(c[1], 0, 255) && intIn(c[2], 0, 255);
  return (
    intIn(head.width, 0, 65535) &&
    intIn(head.height, 0, 65535) &&
    intIn(head.repeat ?? 0, -1, 65535) &&
    Array.isArray(head.palette) &&
    head.palette.length >= 1 &&
    head.palette.length <= 256 &&
    head.palette.every(colour) &&
    blocks.every((b) => b instanceof Uint8Array)
  );
}

/**
 * A GIF89a file from its header and the frames' blocks (gif.ts's gifFile): codecs.wasm when the program has handed it the module
 * and the values fit it, else gif.ts. The same bytes.
 */
export function gifFile(head: GifHead, blocks: readonly Uint8Array[]): Uint8Array {
  if (!gifHeadFits(head, blocks)) return gifFileTs(head, blocks);
  const input = { width: head.width, height: head.height, repeat: head.repeat ?? 0, palette: Uint8Array.from(head.palette.flat()) };
  const out = wasm.call(1601, [input, blocks]);
  return out === NO_WASM ? gifFileTs(head, blocks) : (out as Uint8Array);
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

export { isCompoundFile } from "./cfb.ts";

/**
 * A compound file's streams, by path (cfb.ts's readCompoundFileTs), in codecs.wasm's op 501: every stream is read up front
 * and the whole file copied in, so a caller that wants one stream pays for all of them (see the note above on unzip).
 * A stream that fails to read throws its message when its thunk is called, as the TypeScript does.
 */
export function readCompoundFile(bytes: Uint8Array): Map<string, () => Uint8Array> {
  const out = wasm.call(501, [bytes]);
  if (out === NO_WASM) return readCompoundFileTs(bytes);
  const streams = new Map<string, () => Uint8Array>();
  for (const [name, data, message] of out as [string, Uint8Array | null, string | undefined][]) {
    streams.set(name, () => {
      if (data === null) throw new Error(message);
      return data;
    });
  }
  return streams;
}

export { MAX_DIB_PIXELS, maskAlpha, type Rgb, type SrcRect } from "./dib.ts";

/**
 * Where the bits of the DIB at `bmi` start (dib.ts's dibBitsOffsetTs), in codecs.wasm's op 1103. The module copies the whole
 * buffer in to read a header: 0.45 us against the TypeScript's 0.039 us on a 1 KB buffer (Node, 2026-12-15).
 */
export function dibBitsOffset(bytes: Uint8Array, bmi: number): number {
  const out = wasm.call(1103, [bytes, bmi]);
  return out === NO_WASM ? dibBitsOffsetTs(bytes, bmi) : (out as number);
}
export type { ImageColor, JpegPixels, JpegSamples, Pixels };

// The mask pass with the two predicates the module has (op 1102: a dark mask pixel, and a colour key). They go to the
// module once op 1102 is warm and the picture has at least 128 x 128 pixels. Measured 2026-12-15 (Node, fresh processes,
// 5 interleaved rounds, warm median ms, TypeScript against module): 2048 x 2048 28.6 against 7.4 (first 31 against 24);
// 512 x 512 1.71 against 0.44; 384 x 384 0.92 against 0.25; 256 x 256 0.32 against 0.12; 128 x 128 0.044 against 0.035;
// 96 x 96 0.027 against 0.022; 64 x 64 0.011 against 0.012, so below 128 x 128 the module stays unused. Cold (its first
// call, before warm) the module is up to 15% behind at 128 x 128, which is why the call waits for warm.
const MASK_MODULE_FROM = 16384;
const WARM_MASK: Rgb = { width: 4, height: 4, rgb: new Uint8Array(4 * 4 * 3) };
const darkPixel = (r: number, g: number, b: number): boolean => r + g + b < 384;
/** maskAlpha with the dark predicate (a logo's AND mask, a monochrome MASKBLT mask): codecs.wasm's op 1102 when warm and big. */
export function darkMaskAlpha(mask: Rgb, width: number, height: number): Uint8Array {
  if (width * height >= MASK_MODULE_FROM && wasm.warm(1102)) {
    const out = wasm.call(1102, [mask, width, height, 0, 0, 0, 0]);
    if (out !== NO_WASM) return out as Uint8Array;
  }
  return maskAlphaTs(mask, width, height, darkPixel);
}
/** maskAlpha with a colour key (TRANSPARENTBLT: the pixels that differ from the key are opaque): op 1102 when warm and big. */
export function keyedMaskAlpha(mask: Rgb, width: number, height: number, key: readonly [number, number, number]): Uint8Array {
  const [kr, kg, kb] = key;
  if (width * height >= MASK_MODULE_FROM && wasm.warm(1102) && key.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)) {
    const out = wasm.call(1102, [mask, width, height, 1, kr, kg, kb]);
    if (out !== NO_WASM) return out as Uint8Array;
  }
  return maskAlphaTs(mask, width, height, (r, g, b) => r !== kr || g !== kg || b !== kb);
}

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
export { ADAM7, paeth } from "./pngInterlace.ts";
export { partsBlob, PartsWriter } from "./parts.ts";

/**
 * The UTF-8 bytes of the pieces joined (parts.ts's encodePartsTs), in codecs.wasm's op 1301. The module copies every piece
 * in and out: 1.9 ms against the TypeScript's 0.8 at 8 M characters (2026-12-15), 217 against 23 at 248 M (2026-12-22), and
 * its memory stays as big as both copies. So a text of ENCODE_NATIVE_FROM characters or more goes to the engine's own encoder
 * (encodePartsTs). Lone surrogates go there too.
 */
const ENCODE_NATIVE_FROM = 1_000_000;
export function encodeParts(parts: readonly string[]): Uint8Array {
  let chars = 0;
  for (const part of parts) chars += part.length;
  if (chars >= ENCODE_NATIVE_FROM) return encodePartsTs(parts);
  const out = wasm.call(1301, [parts]);
  return out === NO_WASM ? encodePartsTs(parts) : (out as Uint8Array);
}
export { wasm } from "./wasm.ts";

// joinParts goes to codecs.wasm's op 1300 once it is warm and the list has JOIN_MODULE_FROM lines or more. Measured
// 2026-12-15 (Node, fresh processes, 5 interleaved rounds for the sizes below the largest, warm medians ms, TypeScript /
// module): 2,000 lines 0.24 / 0.42; 20,000 4.1 / 4.5; 30,000 8.1 / 7.0; 36,000 11.6 / 9.0; 50,000 15.9 / 10.8; 100,000
// 32.5 / 22.1; 200,000 (8.2 M characters) 60 / 42. Cold (the first call) the module is about twice as slow at 50,000
// lines (32 against 16 ms), so the call waits for warm. The module copies every line in, so below about 25,000 lines
// the TypeScript join wins.
const JOIN_MODULE_FROM = 30000;
const WARM_LINES = ["a", "b"];
// The module's one warm-up (warmWith keeps only its last registration, so the three users register together here):
// ops 600 and 601 on small inputs, and here through xmlOfFlat, so the TypeScript that builds the tree is compiled too;
// op 1102 (maskAlpha) and op 1300 (joinParts) on tiny inputs.
wasm.warmWith(
  () => [
    [600, [WARM_XML]],
    [601, [WARM_ENTITIES]],
    [1102, [WARM_MASK, 4, 4, 0, 0, 0, 0]],
    [1300, [WARM_LINES, undefined]],
  ],
  () => {
    const flat = wasm.call(600, [WARM_XML], { oneBuffer: true });
    if (flat !== NO_WASM) xmlOfFlat(flat as XmlFlat);
    wasm.call(601, [WARM_ENTITIES]);
    wasm.call(1102, [WARM_MASK, 4, 4, 0, 0, 0, 0]);
    wasm.call(1300, [WARM_LINES, undefined]);
  },
);
/** parts.ts's joinParts: the lines joined by `sep` (a newline by default) in pieces of about PART_CHARS characters. */
export function joinParts(lines: readonly string[], sep?: string): string[] {
  if (lines.length >= JOIN_MODULE_FROM && wasm.warm(1300)) {
    const out = wasm.call(1300, [lines, sep]);
    if (out !== NO_WASM) return out as string[];
  }
  return joinPartsTs(lines, sep);
}
