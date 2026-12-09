// The format revision of a MicroStation V8 design file, read from its "Dgn~H" stream. cadkit-wasm reads
// that stream but does not expose the revision (its inspect() gives "V8" only), so this reads it here.
//
// The stream is 20 bytes of header (its first four bytes 01 00 04 00, the rest zero), then one zlib
// stream. Inflated, that stream is about 1,576 bytes, and the writer's build number sits at byte 280 as a
// little-endian u32. On the public files in docs/formats/dgn.md that value is 5 (MicroStation 8.1.1.9 and
// Teigha DGN 4.02), 9 (8.9.3), 102 (8.11.5), 103 (8.11.7), 104 (8.11.9) and 202 (MicroStation and
// OpenRoads 10.x), in step with each writer's version string. The revision is therefore read from the
// file, not from its application name, which cadkit's summary gives as text.
//
// Inflating uses the browser's DecompressionStream (the zlib format is "deflate" there), so no
// dependency is added. Any problem gives null: the revision is a fact the file may not state, and an
// import must not fail for it.

import { inflate, readCompoundFile } from "@rodeo.build/codecs";

/** Where the zlib stream starts in the Dgn~H stream. */
const ZLIB_AT = 20;
/** Where the revision sits in the inflated stream. */
const REVISION_AT = 280;
/** The inflated stream is at least this long when it carries a revision. */
const MIN_INFLATED = REVISION_AT + 4;

/**
 * The revision in an inflated Dgn~H stream, or null when the stream is too short to hold one. A value
 * of zero is returned as zero: the caller decides whether a zero is a fact or a blank.
 */
export function revisionOfInflated(inflated: Uint8Array): number | null {
  if (inflated.length < MIN_INFLATED) return null;
  const v = new DataView(inflated.buffer, inflated.byteOffset, inflated.byteLength);
  return v.getUint32(REVISION_AT, true);
}

/**
 * The first `want` bytes of the inflated zlib data (codecs' inflate: trailing bytes after the stream's end are ignored,
 * and the adler trailer is not checked). Throws the inflate's message when the data is damaged, and when it ends before
 * `want` bytes. The whole stream is inflated, not read a chunk at a time: a DecompressionStream drops the output it has
 * not delivered when it fails, so its result on a damaged stream depended on the runtime.
 */
export async function inflateZlibHead(zlib: Uint8Array, want: number): Promise<Uint8Array> {
  const out = inflate(zlib);
  if (out.length < want) throw new Error("the zlib data ends before the revision");
  return out.slice(0, want);
}

/**
 * The revision of a V8 design file from its Dgn~H stream, or null when the file has no such stream,
 * its zlib data is damaged, or it is too short to state one. Never throws.
 */
export async function readDgnV8Revision(bytes: Uint8Array): Promise<number | null> {
  try {
    const streams = readCompoundFile(bytes);
    const read = streams.get("Dgn~H");
    if (!read) return null;
    const dgnH = read();
    if (dgnH.length <= ZLIB_AT || dgnH[ZLIB_AT] !== 0x78) return null;
    return revisionOfInflated(await inflateZlibHead(dgnH.subarray(ZLIB_AT), MIN_INFLATED));
  } catch {
    return null;
  }
}
