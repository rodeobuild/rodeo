// Which JT files readJtFile sends to jt.wasm (operation 4). Nothing warms jt.wasm (the editor reads JT through parseJt,
// and never calls readJtFile), so the gate is set from fresh starts on both sides (jtFileRoute.check.ts): the module's
// first call costs about 2.3 ms before any work (V8 compiling the functions it reaches), which read.ts spends only on a
// file with packed segments to inflate or decode, where the module's inflate and LZMA2 are 2 to 3 times as fast. So a file
// goes to the module when its packed segments, as its table of contents and their headers say, are large enough, or
// when the whole file is: a peek of a few bytes a segment, which never throws (a file it cannot read is left to the
// reader, which refuses it in either language).

/** Bytes of zlib segments from which the module's first call wins (MODULE_MIN_ZLIB_BYTES). */
export const MODULE_MIN_ZLIB_BYTES = 10_000;
/** Bytes of XZ (LZMA2) segments from which it wins: read.ts's LZMA2 is slower than its inflate. */
export const MODULE_MIN_XZ_BYTES = 4_000;
/** A file this large goes to the module whatever it holds: walking its elements alone wins from here. */
export const MODULE_MIN_BYTES = 128 * 1024;

/** The segment types whose data may be packed (read.ts's COMPRESSIBLE). */
const COMPRESSIBLE = new Set([1, 2, 3, 4, 17, 18, 20, 24, 30]);

/** The bytes of a JT file's zlib and XZ segments, from its table of contents and each segment's header; 0 and 0 where it can't tell. */
export function packedBytes(b: Uint8Array): { zlib: number; xz: number } {
  const out = { zlib: 0, xz: 0 };
  if (b.length < 105 || b[0] !== 0x56) return out;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  // "Version 1" is 10 (only 8, 9 and 10 are read): its table of contents' offsets are 64-bit
  const wide = b[8] === 0x31;
  const toc = wide ? dv.getUint32(85, true) + dv.getUint32(89, true) * 2 ** 32 : dv.getUint32(85, true);
  if (toc + 4 > b.length) return out;
  const count = dv.getInt32(toc, true);
  const entry = wide ? 32 : 28;
  if (count < 0 || toc + 4 + count * entry > b.length) return out;
  for (let i = 0; i < count; i++) {
    const e = toc + 4 + i * entry + 16;
    const offset = wide ? dv.getUint32(e, true) + dv.getUint32(e + 4, true) * 2 ** 32 : dv.getUint32(e, true);
    const type = b[e + (wide ? 15 : 11)];
    if (!COMPRESSIBLE.has(type) || offset + 33 > b.length) continue;
    const flag = dv.getInt32(offset + 24, true);
    const packed = dv.getInt32(offset + 28, true);
    const algo = b[offset + 32];
    if (packed <= 0) continue;
    if (flag === 2 && algo === 2) out.zlib += packed;
    else if (flag === 3 && algo === 3) out.xz += packed;
  }
  return out;
}

/** Whether readJtFile sends this file to the module (once it has one). */
export function jtFileRouted(bytes: Uint8Array): boolean {
  if (bytes.length >= MODULE_MIN_BYTES) return true;
  const { zlib, xz } = packedBytes(bytes);
  return zlib >= MODULE_MIN_ZLIB_BYTES || xz >= MODULE_MIN_XZ_BYTES;
}
