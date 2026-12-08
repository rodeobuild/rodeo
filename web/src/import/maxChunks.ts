// The chunk framing of a 3ds Max (.max) scene stream, read from the facts in BlenderMax's
// docs/file-structure.md (GPL-3.0, read for facts only; no code was copied). Each chunk is a
// 2-byte type, then a signed 4-byte size that counts the header: a negative size is a container
// whose payload is more chunks, a positive one a primitive. A zero size is followed by a signed
// 8-byte size. The next sibling starts where this one ends.

import { gunzip } from "@rodeo.build/codecs";

export interface MaxChunk {
  /** the 16-bit chunk type */
  type: number;
  /** true for a container: its `children` are its payload's chunks */
  container: boolean;
  /** the payload after the header (empty for a container) */
  data: Uint8Array;
  /** the chunks a container holds, in file order */
  children: MaxChunk[];
}

/** Largest number of chunks one level may hold, so a damaged size cannot run the reader on. */
const MAX_CHUNKS = 2_000_000;

/**
 * The stream's bytes with its compression envelope taken off. A stream that starts with the bytes
 * 1F 8B is gzip-wrapped (BlenderMax's 0x8B1F root value); anything else is read as it is.
 * The envelope is not checked on a real compressed file: no public compressed sample was found.
 */
export function unwrapStream(data: Uint8Array): Uint8Array {
  if (data.length > 10 && data[0] === 0x1f && data[1] === 0x8b) {
    try {
      return gunzip(data);
    } catch {
      throw new Error("the scene stream is compressed and its compressed data is damaged");
    }
  }
  return data;
}

/**
 * The chunks in `data` from `start` to `end`, as a tree. Throws when a size cannot advance the
 * reader or runs past the end of its container: a damaged scene is refused, not guessed at.
 */
export function readChunks(data: Uint8Array, start = 0, end = data.length, depth = 0): MaxChunk[] {
  if (depth > 64) throw new Error("the scene's chunks are nested too deeply");
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const out: MaxChunk[] = [];
  let at = start;
  while (at < end) {
    if (out.length >= MAX_CHUNKS) throw new Error("the scene has too many chunks in one place");
    if (at + 6 > end) throw new Error("a chunk's header runs past the end of its stream");
    const type = view.getUint16(at, true);
    const raw = view.getInt32(at + 2, true);
    let header = 6;
    let total: number;
    let container: boolean;
    if (raw === 0) {
      if (at + 14 > end) throw new Error("a chunk's 64-bit size runs past the end of its stream");
      const big = view.getBigInt64(at + 6, true);
      container = big < 0n;
      total = Number(big & 0x7fffffffffffffffn);
      header = 14;
    } else {
      container = raw < 0;
      total = raw & 0x7fffffff;
    }
    if (total < header) throw new Error(`a chunk of type 0x${type.toString(16)} is smaller than its header`);
    if (at + total > end) throw new Error(`a chunk of type 0x${type.toString(16)} runs past the end of its container`);
    const body = data.subarray(at + header, at + total);
    out.push(container
      ? { type, container, data: new Uint8Array(0), children: readChunks(data, at + header, at + total, depth + 1) }
      : { type, container, data: body, children: [] });
    at += total;
  }
  return out;
}

/** The first chunk of a type among `chunks`, or null. */
export function firstChunk(chunks: readonly MaxChunk[], type: number): MaxChunk | null {
  return chunks.find((c) => c.type === type) ?? null;
}

/** Every chunk of a type among `chunks`, in order. */
export function chunksOf(chunks: readonly MaxChunk[], type: number): MaxChunk[] {
  return chunks.filter((c) => c.type === type);
}

/** A 32-bit unsigned value at `at` of a chunk's payload. */
export function u32(data: Uint8Array, at = 0): number {
  if (at + 4 > data.length) throw new Error("a chunk's payload is shorter than its fields");
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(at, true);
}

/** A UTF-16LE string of a payload, up to its NUL (or its end). */
export function utf16(data: Uint8Array): string {
  let s = "";
  for (let i = 0; i + 1 < data.length; i += 2) {
    const c = data[i] | (data[i + 1] << 8);
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s;
}
