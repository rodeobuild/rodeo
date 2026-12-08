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

One of [Rodeo](https://rodeo.build)'s format packages.

## Licence

AGPL-3.0-only, as Rodeo. The code is in [web/packages/codecs](https://github.com/rodeobuild/rodeo/tree/main/web/packages/codecs).
