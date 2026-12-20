# @rodeo.build/codecs

The byte formats CAD and 3D files are built from, read and written with no dependencies and no DOM, so they run the same in a browser, a worker, Node, Deno or Bun. Synchronous, so a reader built in one pass can use them.

| | |
|---|---|
| `u16` `i32` `f64` … `setU32` … `u32be` | little-endian numbers (and the big-endian u32) at an offset |
| `crc32`, `crc32Update` | CRC-32 (zip, PNG, gzip) |
| `inflate`, `inflateRaw`, `deflate` | zlib streams and raw deflate (RFC 1950, 1951) |
| `gunzip` | gzip (RFC 1952) |
| `unzip`, `zipFiles` | zip archives: each file read when asked for; or written, deflated or stored |
| `parseXml`, `child`, `childrenNamed`, `find`, `findAll`, `attr` | a small XML reader, linear in the file's size |
| `readTga`, `tgaPng`, `pngOf` | TGA pictures, and RGBA pixels written as a PNG |
| `imageMime`, `pictureOf` | a texture picture's type by its first bytes; a TGA made a PNG |
| `decodePng`, `encodePng`, `inflateZlib` | PNG pictures read (every colour type and bit depth, interlaced too) and RGBA pixels written |
| `ADAM7`, `adam7Rows`, `paeth`, `unfilterRows` | PNG's row filters and interlace passes |
| `decodeJpeg`, `decodeJpegSamples` | baseline and progressive JPEG to RGBA pixels, or to its colour samples |
| `readDib`, `dibBitsOffset`, `maskAlpha`, `pngRgb` | the device-independent bitmaps inside EMF and WMF records, cut to a source rectangle |
| `encodeTiff`, `encodeBmp`, `recolor` | RGBA pixels written as an uncompressed TIFF or BMP, and made greyscale or black and white |
| `isCompoundFile`, `readCompoundFile` | OLE compound files: the container Revit files, old Office documents and many Windows formats are |
| `joinParts`, `encodeParts`, `partsBlob`, `PartsWriter` | a big file written as a list of parts, joined only when it is wanted whole |
| `stepString` | a string as STEP (ISO 10303-21) writes it: quotes doubled, backslashes escaped, `\X2\` and `\X4\` hex past ASCII |
| `gifFrame`, `gifFile` | an RGBA frame quantized to 256 colours, LZW-compressed into the image block gifenc's writeFrame appends (returned with its palette), and the GIF89a file from a header and those blocks (loop, trailer), as gifenc writes them |

One of [Rodeo](https://rodeo.build)'s format packages.

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). Some of it follows other projects' code, credited with their licences in NOTICES.md. The code is in [web/packages/codecs](https://github.com/rodeobuild/rodeo/tree/main/web/packages/codecs).
