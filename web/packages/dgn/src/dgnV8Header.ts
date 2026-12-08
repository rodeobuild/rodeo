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

import { readCompoundFile } from "@rodeo.build/codecs";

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

/** The reader a zlib stream is inflated through: what the reads and the cancel of an inflate need. */
export interface InflateReader {
  read(): Promise<{ done: boolean; value: Uint8Array }>;
  cancel(reason?: unknown): Promise<void>;
  releaseLock(): void;
}

/**
 * The zlib data inflated through a DecompressionStream, read by its reader (a Blob's stream, which every runtime with
 * DecompressionStream has; typed here as the packages' env declares neither Blob.stream nor pipeThrough on it).
 */
export function inflatedReader(zlib: Uint8Array): InflateReader {
  const source = (new Blob([zlib as BlobPart]) as unknown as { stream(): unknown }).stream();
  const piped = (source as { pipeThrough(t: unknown): unknown }).pipeThrough(new DecompressionStream("deflate"));
  return (piped as { getReader(): InflateReader }).getReader();
}

export async function inflateZlibHead(zlib: Uint8Array, want: number): Promise<Uint8Array> {
  const reader = inflatedReader(zlib);
  const parts: Uint8Array[] = [];
  let got = 0;
  try {
    while (got < want) {
      const { value, done } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  if (got < want) throw new Error("the zlib data ends before the revision");
  const out = new Uint8Array(got);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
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
