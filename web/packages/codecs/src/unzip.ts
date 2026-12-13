// Zip archives read (Excel workbooks, zipped shapefile sets): the central directory's files,
// stored or deflated, each inflated when asked for.

import { inflateRaw as inflateRawTs } from "./flate.ts";

/**
 * The files of a zip archive, by path, read as asked for (stored or deflated entries). A deflated entry is inflated
 * by `inflateRaw` (flate.ts's here; index.ts's unzip passes its own, which hands an entry of 96 bytes or more to
 * codecs.wasm).
 */
export function unzip(bytes: Uint8Array, inflateRaw: (raw: Uint8Array) => Uint8Array = inflateRawTs): Map<string, () => Uint8Array> {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let p = bytes.length - 22; p >= Math.max(0, bytes.length - 22 - 0xffff); p--) {
    if (v.getUint32(p, true) === 0x06054b50) {
      end = p;
      break;
    }
  }
  if (end < 0) throw new Error("this isn't a zip archive");
  let count = v.getUint16(end + 10, true);
  let at = v.getUint32(end + 16, true);
  // ZIP64: a locator just before the end record points at a ZIP64 end record, which holds the true
  // entry count and directory offset (the 16- and 32-bit fields then read 0xFFFF and 0xFFFFFFFF)
  if (end >= 20 && v.getUint32(end - 20, true) === 0x07064b50) {
    const z = Number(v.getBigUint64(end - 12, true));
    if (z + 56 <= bytes.length && v.getUint32(z, true) === 0x06064b50) {
      count = Number(v.getBigUint64(z + 32, true));
      at = Number(v.getBigUint64(z + 48, true));
    }
  }
  const files = new Map<string, () => Uint8Array>();
  for (let i = 0; i < count; i++) {
    if (at + 46 > bytes.length || v.getUint32(at, true) !== 0x02014b50) throw new Error("the zip archive's directory is damaged");
    const method = v.getUint16(at + 10, true);
    let size = v.getUint32(at + 20, true);
    const uncompressed = v.getUint32(at + 24, true);
    const nameLength = v.getUint16(at + 28, true);
    const extra = v.getUint16(at + 30, true);
    const comment = v.getUint16(at + 32, true);
    let local = v.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    // a ZIP64 entry's 32-bit fields read 0xFFFFFFFF, and their true values come in its extra field
    // (id 0x0001), in the order uncompressed size, compressed size, offset, each only if it is 0xFFFFFFFF
    if (uncompressed === 0xffffffff || size === 0xffffffff || local === 0xffffffff) {
      const stop = at + 46 + nameLength + extra;
      for (let p = at + 46 + nameLength; p + 4 <= stop; ) {
        const id = v.getUint16(p, true);
        const length = v.getUint16(p + 2, true);
        if (id === 0x0001) {
          let q = p + 4;
          if (uncompressed === 0xffffffff) q += 8;
          if (size === 0xffffffff) {
            size = Number(v.getBigUint64(q, true));
            q += 8;
          }
          if (local === 0xffffffff) local = Number(v.getBigUint64(q, true));
        }
        p += 4 + length;
      }
    }
    at += 46 + nameLength + extra + comment;
    files.set(name, () => {
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const data = bytes.subarray(start, start + size);
      if (method === 0) return data;
      if (method !== 8) throw new Error(`the archive holds ${name} compressed in a way that can't be read`);
      // the raw deflate as it stands (inflate of it behind a zlib header gave the same bytes, after a copy)
      return inflateRaw(data);
    });
  }
  return files;
}
