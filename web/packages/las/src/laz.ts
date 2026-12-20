// LAZ (LASzip compressed LAS points, versions 1.0 to 1.4), decoded with laz-perf (Apache-2.0): a WebAssembly
// build of hobuinc's LASzip reader. decompressLaz turns a LAZ file into the same file as a LAS one: the public
// header with its counts and offsets set for uncompressed points, the variable-length records except the
// LASzip record (only a decoder needs it), the point records in their own point data format, and the extended
// records a 1.4 file keeps at its end. parseLas (las.ts) then reads the result like any LAS file, so a LAZ file
// and its LAS twin give the same points. The decoder's script and WebAssembly load only when a LAZ file is
// first opened, and each file gets a fresh decoder: one that has aborted on a file cannot be used again.

import { NO_WASM } from "@rodeo.build/format";
import type { VlrRecord } from "./lasVlr.ts";
import { wasm } from "./wasm.ts";

/** The LASzip VLR's user ID and record ID: it says how the points are compressed. */
const LASZIP_USER = "laszip encoded";
const LASZIP_RECORD = 22204;

/** What the LASzip VLR names: the compressor (0 none, 1 pointwise, 2 pointwise chunked, 3 layered chunked), the coder, the version and the items of each point. */
export interface LaszipInfo {
  compressor: number;
  coder: number;
  version: string;
  /** points per chunk; 0xFFFFFFFF is variable (a chunk per the file's own table) */
  chunkSize: number;
  /** the point data items: their type, size and version (item types as the LASzip specification numbers them) */
  items: { type: number; size: number; version: number }[];
}

/** The minimal surface of the laz-perf module Rodeo uses (its Emscripten heap and its LASZip class). */
interface LazPerfDecoder {
  open(data: number, length: number): void;
  getCount(): number;
  getPointLength(): number;
  getPointFormat(): number;
  getPoint(dest: number): void;
  delete(): void;
}
interface LazPerfModule {
  _malloc(size: number): number;
  _free(pointer: number): void;
  HEAPU8: Uint8Array;
  LASZip: new () => LazPerfDecoder;
}

/** The data of a file's LASzip record, if its header records have one. */
function laszipData(bytes: Uint8Array): Uint8Array | undefined {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerSize = dv.getUint16(94, true);
  let at = headerSize;
  for (let i = 0; i < dv.getUint32(100, true) && at + 54 <= bytes.length; i++) {
    const len = dv.getUint16(at + 20, true);
    if (at + 54 + len > bytes.length) return undefined;
    if (dv.getUint16(at + 18, true) === LASZIP_RECORD && textOf(bytes, at + 2, 16) === LASZIP_USER) return bytes.subarray(at + 54, at + 54 + len);
    at += 54 + len;
  }
  return undefined;
}

/** Whether a LAS file's point data is compressed: bit 7 of its point data format byte, or a LASzip record. */
export function isLaz(bytes: Uint8Array): boolean {
  const r = wasm.call(1, [bytes]);
  return r === NO_WASM ? isLazTs(bytes) : (r as boolean);
}

/** isLaz in TypeScript (the reference las.wasm's operation 1 is checked against). */
export function isLazTs(bytes: Uint8Array): boolean {
  if (bytes.length < 227) return false;
  return (bytes[104] & 0x80) !== 0 || laszipData(bytes) !== undefined;
}

/** The LASzip record of a compressed file, as it says how the points are compressed. */
export function laszipOf(bytes: Uint8Array): LaszipInfo | undefined {
  const r = wasm.call(2, [bytes]);
  return r === NO_WASM ? laszipOfTs(bytes) : (r as LaszipInfo | undefined);
}

/** laszipOf in TypeScript (the reference las.wasm's operation 2 is checked against). */
export function laszipOfTs(bytes: Uint8Array): LaszipInfo | undefined {
  const data = laszipData(bytes);
  return data ? laszipInfoTs(data) : undefined;
}

/** The text of `bytes` at `at`, up to `len` bytes, with its NUL and space padding taken off. */
function textOf(bytes: Uint8Array, at: number, len: number): string {
  let end = Math.min(bytes.length, at + len);
  while (end > at && (bytes[end - 1] === 0 || bytes[end - 1] === 32)) end--;
  return new TextDecoder("latin1").decode(bytes.subarray(at, end));
}

/** The LASzip VLR's data as what it says: how the points are compressed, and in which items. */
export function laszipInfo(data: Uint8Array): LaszipInfo {
  const r = wasm.call(3, [data]);
  return r === NO_WASM ? laszipInfoTs(data) : (r as LaszipInfo);
}

/** laszipInfo in TypeScript (the reference las.wasm's operation 3 is checked against). */
export function laszipInfoTs(data: Uint8Array): LaszipInfo {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const items: LaszipInfo["items"] = [];
  // The layout: compressor, coder, version (major, minor, revision), options, chunk size, the special EVLR
  // counts and offset (16 bytes), the item count at 32, then each item as type, size and version.
  const n = data.length >= 34 ? dv.getUint16(32, true) : 0;
  for (let i = 0; i < n && 34 + i * 6 + 6 <= data.length; i++) {
    const at = 34 + i * 6;
    items.push({ type: dv.getUint16(at, true), size: dv.getUint16(at + 2, true), version: dv.getUint16(at + 4, true) });
  }
  return {
    compressor: data.length >= 2 ? dv.getUint16(0, true) : 0,
    coder: data.length >= 4 ? dv.getUint16(2, true) : 0,
    version: data.length >= 8 ? `${data[4]}.${data[5]}r${dv.getUint16(6, true)}` : "",
    chunkSize: data.length >= 16 ? dv.getUint32(12, true) : 0,
    items,
  };
}

/** The LASzip VLR's info in a record list, if the file has one. */
export function findLaszip(records: VlrRecord[]): LaszipInfo | undefined {
  const r = records.find((x) => x.user === LASZIP_USER && x.id === LASZIP_RECORD);
  return r ? laszipInfo(r.data) : undefined;
}

/**
 * Decodes a LAZ file into the LAS file it holds: the same header (its format bit cleared, its counts and
 * offsets set for the points as they now lie), the variable-length records but the LASzip one, the points
 * and the extended records. Throws an Error that says what it could not decode, including a LASzip version
 * the decoder does not read.
 */
export async function decompressLaz(bytes: Uint8Array, wasm?: string): Promise<Uint8Array> {
  if (bytes.length < 227) throw new Error(`not a LAZ file: ${bytes.length} bytes is shorter than a LAS header`);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerSize = dv.getUint16(94, true);
  const minor = bytes[25];
  if (headerSize < 227 || headerSize > bytes.length) throw new Error(`the LAZ file's header says ${headerSize} bytes, which is not a header`);

  // The variable-length records, kept byte for byte but the LASzip one; a record past the end stops the list.
  const vlrs: Uint8Array[] = [];
  let laszip: LaszipInfo | undefined;
  let at = headerSize;
  for (let i = 0; i < dv.getUint32(100, true) && at + 54 <= bytes.length; i++) {
    const len = dv.getUint16(at + 20, true);
    if (at + 54 + len > bytes.length) break;
    const isLaszip = textOf(bytes, at + 2, 16) === LASZIP_USER && dv.getUint16(at + 18, true) === LASZIP_RECORD;
    if (isLaszip) laszip = laszipInfo(bytes.subarray(at + 54, at + 54 + len));
    else vlrs.push(bytes.subarray(at, at + 54 + len));
    at += 54 + len;
  }
  const vlrBytes = vlrs.reduce((n, v) => n + v.length, 0);
  // The extended records at the end of a 1.4 file, copied as they are.
  const evlrAt = minor >= 4 ? Number(dv.getBigUint64(235, true)) : 0;
  const evlrs = evlrAt > 0 && evlrAt < bytes.length ? bytes.subarray(evlrAt) : new Uint8Array(0);

  const { createLazPerf } = (await import("laz-perf")) as unknown as {
    createLazPerf: (options?: { locateFile?: () => string }) => Promise<LazPerfModule>;
  };
  const pointsAt = headerSize + vlrBytes;
  let module: LazPerfModule | undefined;
  let decoder: LazPerfDecoder | undefined;
  let input = 0;
  let pointBuffer = 0;
  let count = 0;
  let length = 0;
  let format = 0;
  let points = new Uint8Array(0);
  try {
    module = await createLazPerf(wasm === undefined ? undefined : { locateFile: () => wasm });
    input = module._malloc(bytes.length);
    module.HEAPU8.set(bytes, input);
    decoder = new module.LASZip();
    decoder.open(input, bytes.length);
    count = decoder.getCount();
    length = decoder.getPointLength();
    format = decoder.getPointFormat();
    if (length < 20 || length > 1000) throw new Error(`the decoder gives ${length} bytes per point`);
    // The point records: each one decoded into the decoder's memory, then copied out.
    pointBuffer = module._malloc(length);
    points = new Uint8Array(count * length);
    for (let i = 0; i < count; i++) {
      decoder.getPoint(pointBuffer);
      points.set(module.HEAPU8.subarray(pointBuffer, pointBuffer + length), i * length);
    }
  } catch (e) {
    // The decoder reports a fault it cannot recover from (an abort, memory out of bounds) in its own words; those
    // say only that it stopped, so the message names the LASzip version and what the decoder gives otherwise.
    const raw = e instanceof Error ? e.message : String(e);
    const why = /exception|abort|out of bounds|memory/i.test(raw) ? "the decoder stopped on the file" : raw;
    const version = laszip ? `LASzip ${laszip.version}, compressor ${laszip.compressor}, coder ${laszip.coder}` : "no LASzip record";
    throw new Error(`this LAZ file could not be decoded (${version}): ${why}. Convert it to .las with LAStools (las2las) or PDAL (pdal translate in.laz out.las)`);
  } finally {
    // After a decoder fault the module may not take calls any more: freeing then is best effort.
    try {
      decoder?.delete();
      if (module && input) module._free(input);
      if (module && pointBuffer) module._free(pointBuffer);
    } catch {
      // the fault is reported above
    }
  }
  // The header (copied), then the records but the LASzip one, the points, and the extended records.
  const out = new Uint8Array(pointsAt + points.length + evlrs.length);
  out.set(bytes.subarray(0, headerSize), 0);
  let v = headerSize;
  for (const r of vlrs) {
    out.set(r, v);
    v += r.length;
  }
  out.set(points, pointsAt);
  out.set(evlrs, pointsAt + points.length);

  // The header, now describing the uncompressed points: the format without the compression bit, the record
  // length the decoder gave, the offsets and counts that follow the records, and no LASzip record.
  const head = new DataView(out.buffer, 0, headerSize);
  out[104] = format;
  head.setUint16(105, length, true);
  head.setUint32(96, pointsAt, true);
  head.setUint32(100, vlrs.length, true);
  head.setUint32(107, count <= 0xffffffff ? count : 0, true);
  if (minor >= 4) {
    head.setBigUint64(247, BigInt(count), true);
    head.setBigUint64(235, BigInt(evlrs.length > 0 ? pointsAt + points.length : 0), true);
  }
  return out;
}
