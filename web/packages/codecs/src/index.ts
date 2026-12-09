// @rodeo.build/codecs: the byte formats CAD and 3D files are built from, read and written with no dependencies and
// no DOM, so they run the same in a browser, a worker, Node, Deno or Bun. Little-endian numbers and CRC-32 (bytes),
// zlib and raw deflate (flate), gzip, zip archives both ways, a small XML reader, TGA, PNG, JPEG, bitmap, TIFF and texture
// pictures, OLE compound files, files written in parts, and STEP strings.

export { concat, crc32, crc32Update, encodeUtf16, f32, f64, i16, i32, readAscii, readUtf16, setF32, setF64, setI16, setI32, setU16, setU32, setU32be, setU64, u16, u32, u32be, u64 } from "./bytes.ts";
export { deflate, inflate, inflateRaw } from "./flate.ts";
export { gunzip } from "./gzip.ts";
export { unzip } from "./unzip.ts";
export { zipFiles } from "./zip.ts";
export { attr, child, childrenNamed, decodeEntities, find, findAll, parseXml, type XmlNode } from "./xml.ts";
export { pngOf, readTga, tgaPng, type TgaImage } from "./tga.ts";
export { imageMime, pictureOf, type ImageMime } from "./picture.ts";
export { isCompoundFile, readCompoundFile } from "./cfb.ts";
export { dibBitsOffset, MAX_DIB_PIXELS, maskAlpha, pngRgb, readDib, type Rgb, type SrcRect } from "./dib.ts";
export { decodeJpeg, decodeJpegSamples, type JpegPixels, type JpegSamples } from "./jpeg.ts";
export { decodePng, encodePng, inflateZlib, type PngImage } from "./png.ts";
export { ADAM7, adam7Rows, paeth, unfilterRows } from "./pngInterlace.ts";
export { encodeParts, joinParts, partsBlob, PartsWriter } from "./parts.ts";
export { stepString } from "./step21.ts";
export { encodeBmp, encodeTiff, recolor, type ImageColor, type Pixels } from "./tiffBmp.ts";
export { wasm } from "./wasm.ts";
