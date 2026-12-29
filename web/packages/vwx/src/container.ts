// Outer .vwx container: big-endian file header, settings block, Snappy chunks.
// Port of openvwx/container.py.
//
// Layout (file offsets):
//   0x0000  u32be  settings block length
//   0x0008  u32be  settings block offset (0x94)
//   0x000c  u16be  length of the version field, then ASCII "VW<created> VW<saved>"
//   0x003a  ASCII  "VectorWorks"
//   0x0050  u32be  build number
//   0x0054  u32be  total file size (rewritten on save; a file of 2 GB or more may not have it: SIZE_KEPT_BELOW)
//   0x0058  u32be  where the preview picture is: the header's length + its offset in the record stream (preserved)
//   0x005c  u32be  the preview picture's length (preserved)
//   0x0060  ASCII  "BUILD: <n>"
//   0x0094  ...    settings block (little-endian; starts with its own length)
//   0x0094+len     body: repeated [u32le compressed size][raw Snappy block]
//                  each block decompresses to 1 MiB, or more for one long write of
//                  Vectorworks' (24 MB seen), and the last to what is left; concatenated
//                  they form the record stream (see records.ts)
//
// A body that is not Snappy chunks (the uncompressed records Vectorworks wrote before 2018: 2013's
// narrow ones, 2016's and 2017's with 64-bit sizes) is read by legacy.ts, which also gives the
// header a 2018+ one and marks the drawing converted; a file saved before 2013 or in 2014 to 2017
// that still doesn't read says which year it was saved in.
//
// readContainer takes the whole file. readContainerStream reads it a slice at a time instead,
// decodes several slices at once (in workers, when given an inflate that uses them) and cuts the
// stream straight into records, so neither the file nor the stream is ever in memory whole: a
// browser can neither read a file over about 4 GB at once nor hold one buffer much bigger.
// Given `hold`, it also leaves the big parts nothing reads in the file (held.ts), and writeVwx
// writes a drawing out a slice at a time, putting them back.

import { NO_WASM } from "@rodeo.build/format";
import { concat, readAscii, setU32, setU32be, setU64, u32, u32be, u64 } from "./bytes.ts";
import { SIZE_KEPT_BELOW, sizeField } from "./fileSize.ts";
import { CHECK_SPAN, ChunkTable, chunkSum, FileStream, HOLD_HEAD, HeldEntry, type HeldTable, type HoldPlan, Holder, TOKEN, expansion, heldPart } from "./held.ts";
import { legacyHeader, type LegacyKind, type LegacyLayout, type LegacyRead, legacyRead, legacyStart, legacyStop, savedYear, slabs, unreadableMessage } from "./legacy.ts";
import { header2020, is2020, record2020, stream2020 } from "./legacy2020.ts";
import { eachRecord, is2021, opened2021, saved2021 } from "./text2021.ts";
import { unitsName } from "./settings.ts";
import { blockLength, compress, decompress, decompressInto } from "./snappy.ts";
import { wasm } from "./wasm.ts";

// The byte layer (snappy, the chunks, the whole-file read and write) has a Rust port in ../rust (container.rs, snappy.rs):
// the functions below that take bytes and give bytes go there once the program hands over the module (wasm.ts); the
// TypeScript (the ...Ts functions) does the work until then, or when the module hands a file over. Same values to the bit.

export interface Container {
  /** everything before the first Snappy chunk (copied) */
  header: Uint8Array;
  createdWith: string;
  savedWith: string;
  build: number;
  /** decompressed record stream */
  raw: Uint8Array;
  chunkCount: number;
  /** length unit name from the settings block, e.g. "Millimeters" ("" if not found) */
  units: string;
  /**
   * the records the body held when it was an older Vectorworks layout (legacy.ts) and came in
   * converted (or 2020's, legacy2020.ts), null for a file of a later layout: the header is then a new 2018+ one, so saving writes a
   * different file from the one read. The saved-with version can't tell this: a file a newer
   * Vectorworks exported for an older one has "VectorWorks 191" where a saved file names its versions.
   */
  converted: LegacyKind | null;
}

const CHUNK_SIZE = 1 << 20;
const FILE_SIZE_OFFSET = 0x54;
/** the header's fixed part, before the settings block: a file shorter than this has no header to read */
const FIXED_HEAD = 0x94;

function hex(n: number): string {
  return "0x" + n.toString(16);
}

export function hasSignature(data: Uint8Array): boolean {
  let window = "";
  const end = Math.min(0x50, data.length);
  for (let i = 0x30; i < end; i++) window += String.fromCharCode(data[i]);
  return window.includes("VectorWorks");
}

function isAsciiLetter(c: number): boolean {
  return (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
}

/**
 * The length unit's name: from its own field (settings.ts), or else the first UTF-16LE run of
 * at least 4 ASCII letters in header bytes 0x94..0x300.
 */
export function findUnits(header: Uint8Array): string {
  const named = unitsName(header);
  if (named !== null) return named;
  const end = Math.min(0x300, header.length);
  for (let p = 0x94; p < end; p++) {
    let k = 0;
    while (p + 2 * k + 1 < end && isAsciiLetter(header[p + 2 * k]) && header[p + 2 * k + 1] === 0) {
      k++;
    }
    if (k >= 4) {
      let s = "";
      for (let i = 0; i < k; i++) s += String.fromCharCode(header[p + 2 * i]);
      return s;
    }
  }
  return "";
}

function safeDecompress(data: Uint8Array, pos: number, where: string): { data: Uint8Array; end: number } {
  try {
    return decompress(data, pos);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`bad chunk ${where}: ${msg}`);
  }
}

export interface Head {
  /** where the first chunk starts */
  readonly body: number;
  readonly createdWith: string;
  readonly savedWith: string;
  readonly build: number;
  /** whether it names the file's size; one of 2 GB or more may not (fileSize.ts), and is then whole only if its chunks end where it does and its records where they do */
  readonly sized: boolean;
}

/** A size in MB with one decimal, as the messages about a file's size show it. */
function mb(bytes: number): string {
  return (Math.round((bytes / 1048576) * 10) / 10).toFixed(1);
}

/**
 * Whether `data` is a file saved before Vectorworks 2013: refused, or read only in part (2008 and 2010, legacyOld.ts).
 * Checks that walk a folder of samples leave such files out; legacy2008.check.ts and legacyOld.check.ts cover them. False
 * for anything that isn't a readable header.
 */
export function savedBefore2013(data: Uint8Array): boolean {
  try {
    const year = savedYear(readHead(data, data.length).savedWith);
    return year !== null && year < 2013;
  } catch {
    return false;
  }
}

/** Reads the header of a file `size` bytes long from `data`, its first bytes (all of them up to the body, when it says where that is). */
export function readHead(data: Uint8Array, size: number): Head {
  if (Math.min(size, data.length) < FIXED_HEAD) throw new Error("file too small to be a .vwx document");
  const settingsLen = u32be(data, 0);
  const settingsOff = u32be(data, 8);
  if (!hasSignature(data)) {
    throw new Error("it isn't a Vectorworks file; it doesn't start the way one does");
  }
  // the settings block starts after the fixed header and ends by the end of the file (exactly at it, for a file of no records);
  // both are u32s, so their sum is exact in a double
  if (settingsOff < FIXED_HEAD || settingsOff + settingsLen > size) throw new Error("settings block is outside the file");
  const versions = readAscii(data, 0x0e, 0x20).split(/\s+/).filter((s) => s.length > 0);
  const declared = u32be(data, FILE_SIZE_OFFSET);
  // a u32: a file of 4 GB or more can only keep the low 32 bits of its size there
  const sized = declared === size % 2 ** 32;
  if (!sized && size < SIZE_KEPT_BELOW) {
    // too small to be any file's size, as only a file of 2 GB or more has been seen to have
    if (declared < settingsOff + settingsLen) {
      throw new Error(`this file looks cut short: it starts as one of over 2 GB does, but has ${mb(size)} MB. Copy or download it again.`);
    }
    const sizes = `it should be ${mb(declared)} MB but has ${mb(size)} MB. Copy or download it again.`;
    // fewer bytes than the header says: cut off by a download or email limit; more: something was added to it
    throw new Error(declared > size ? `this file is cut short: ${sizes}` : `this file is longer than it should be: ${sizes}`);
  }
  return { body: settingsOff + settingsLen, createdWith: versions[0] ?? "", savedWith: versions[1] ?? "", build: u32be(data, 0x50), sized };
}

/**
 * The error for a file that ends before its drawing does, or goes on after it, when its header couldn't say so (Head.sized):
 * `end` is where the drawing in it ends, when that is known (ChunkWalk.last).
 */
function notWhole(size: number, end: number | null): Error {
  return new Error(
    end !== null && end < size
      ? `this file is longer than it should be: it has ${size - end < 1 << 20 ? `${size - end} bytes` : `${mb(size - end)} MB`} after the end of the drawing. Copy or download it again.`
      : `this file is cut short: it has ${mb(size)} MB and stops partway through the drawing. Copy or download it again.`,
  );
}

/**
 * Where the chunk that ends the stream ends: the first one that decodes to less than CHUNK_SIZE, as only the last does in
 * all 364 public files of chunks. It isn't held to that; it tells bytes added after a drawing from one cut short.
 */
class ChunkWalk {
  last: number | null = null;

  /** Takes the chunk at `p` in `chunks`, which `at` is the file offset of. */
  see(chunks: Uint8Array, p: number, at: number): void {
    if (this.last !== null) return;
    try {
      if (blockLength(chunks, p + 4).size < CHUNK_SIZE) this.last = at + p + 4 + u32(chunks, p);
    } catch {
      // no size to read: decoding it says why
    }
  }
}

/** readContainerTs on a whole file: the module's when it is in use (container.rs), else this. */
export function readContainer(data: Uint8Array): Container {
  const out = wasm.call(49, [data]);
  return out === NO_WASM ? readContainerTs(data) : (out as Container);
}

export function readContainerTs(data: Uint8Array): Container {
  const { body, createdWith, savedWith, build, sized } = readHead(data, data.length);
  const layout = legacyStart(data.subarray(body, body + 16));
  const older = olderRecords(layout, data.subarray(body), savedWith);
  if (older) {
    const { header, units } = legacyHeader(data.subarray(0, body));
    return { header, createdWith, savedWith, build, raw: concat(older.records), chunkCount: 0, units, converted: older.kind };
  }
  const walk = new ChunkWalk();
  try {
    const parts: Uint8Array[] = [];
    let pos = body;
    let chunks = 0;
    while (pos < data.length) {
      const where = `${chunks} at ${hex(pos)}`;
      if (!sized && pos + 4 + (pos + 4 > data.length ? 0 : u32(data, pos)) > data.length) throw notWhole(data.length, walk.last);
      if (pos + 4 > data.length) throw new Error(`bad chunk ${where}: truncated size prefix`);
      const csize = u32(data, pos);
      if (!sized) walk.see(data, pos, 0);
      const res = safeDecompress(data, pos + 4, where);
      if (res.end !== pos + 4 + csize) throw new Error(`bad chunk ${where}: size mismatch`);
      parts.push(res.data);
      pos = res.end;
      chunks++;
    }

    const header = data.slice(0, body);
    if (is2020(header)) {
      const made = header2020(header);
      return { header: made.header, createdWith, savedWith, build, raw: stream2020(concat(parts)), chunkCount: chunks, units: made.units, converted: "2020" };
    }
    const raw = concat(parts);
    return {
      header,
      createdWith,
      savedWith,
      build,
      raw: is2021(header) ? eachRecord(raw, opened2021) : raw,
      chunkCount: chunks,
      units: findUnits(header),
      converted: null,
    };
  } catch (err) {
    const stop = olderStop(layout, data.subarray(body));
    if (!sized) throw unsized(err, data.length, walk, savedWith, stop);
    throw unreadable(err, savedWith, stop?.why ?? null);
  }
}

/**
 * The error for a body that reads as neither legacy records nor Snappy chunks: a file saved before
 * 2013, or in 2014 to 2017, says which year it was saved in; any other error is passed on as it is.
 * `stop` is where a body that starts as older records (legacy.ts) stops reading as them, which
 * replaces the Snappy error such a body gives, so a report says where it went wrong.
 */
function unreadable(err: unknown, savedWith: string, stop: string | null = null): unknown {
  if (!(err instanceof Error) || err.name === "AbortError") return err;
  const message = unreadableMessage(savedWith);
  if (stop !== null) return new Error(`${message ?? "Rodeo could not read this file's records"} (its older layout stops at ${stop})`);
  return message === null ? err : new Error(message);
}

/**
 * The error for a body that is older records from end to end, one of which legacy.ts can't convert
 * (`err` says which and why): the year message when the file's year has one, and the reason after
 * it, so a report says what the reader met.
 */
function unconverted(err: unknown, savedWith: string): unknown {
  if (!(err instanceof Error)) return err;
  const message = unreadableMessage(savedWith);
  return new Error(`${message ?? "Rodeo could not read this file's records"} (${err.message})`);
}

/**
 * unreadable for a file whose header doesn't say its size (Head.sized): records that run past the end of the file, or a chunk
 * that fails after the one that ends the stream (ChunkWalk), say that the file isn't whole. Anything else is as it was.
 */
function unsized(err: unknown, size: number, walk: ChunkWalk, savedWith: string, stop: OlderStop | null = null): unknown {
  if (stop?.cut) return notWhole(size, null);
  if (stop === null && walk.last !== null && walk.last < size && err instanceof Error && err.message.startsWith("bad chunk")) return notWhole(size, walk.last);
  return unreadable(err, savedWith, stop?.why ?? null);
}

type OlderStop = NonNullable<ReturnType<typeof legacyStop>>;

/**
 * Where a body that is older records (legacy.ts) stops reading as them: null when it doesn't start
 * as them, or not even its first record reads whole (a Snappy body can pass legacyStart's look at
 * its first bytes), so that the Snappy error stands.
 */
function olderStop(layout: LegacyLayout | null, body: Uint8Array): OlderStop | null {
  const stop = layout ? legacyStop(layout, body) : null;
  return stop && stop.read > 0 ? stop : null;
}

/**
 * The records of a body in an older layout (legacy.ts), or null when it isn't one (or stops partway,
 * when it is read as Snappy chunks after all). One that fails to convert fails with the year it was saved in.
 */
function olderRecords(layout: LegacyLayout | null, body: Uint8Array, savedWith: string): LegacyRead | null {
  if (!layout) return null;
  try {
    return legacyRead(layout, body, savedYear(savedWith));
  } catch (err) {
    const room = outOfRoom(err, body.length, true);
    throw room === err ? unconverted(err, savedWith) : room;
  }
}

/** A drawing's bytes as it opens, read a slice at a time. */
export interface ByteSource {
  readonly size: number;
  read(start: number, end: number): Promise<Uint8Array>;
  /** the file it reads, when it is one */
  readonly blob?: Blob;
}

/** A file (or any blob) as a ByteSource: each slice is read from it when asked for. */
export function blobSource(blob: Blob): ByteSource {
  return { size: blob.size, read: async (start, end) => new Uint8Array(await blob.slice(start, end).arrayBuffer()), blob };
}

/** Bytes already in memory as a ByteSource. */
export function bytesSource(bytes: Uint8Array): ByteSource {
  return { size: bytes.length, read: async (start, end) => bytes.subarray(start, end) };
}

/** A container read by readContainerStream: the record stream comes already cut into records. */
export interface OpenedContainer extends Omit<Container, "raw"> {
  /** each record's bytes, in stream order */
  readonly records: Uint8Array[];
  /**
   * the index of each run's first record, when the reader knows them (recordRuns.ts): a run's records lie back to back
   * in one buffer, each one's first eight bytes its length
   */
  readonly runs?: readonly number[];
  /** the parts left in the file (`hold`), and the file's stream they are read from; null when none were */
  readonly held: { readonly table: HeldTable; readonly stream: FileStream } | null;
}

/**
 * Decodes `chunks`, a run of whole chunks ([u32le size][Snappy block] each), into their part of
 * the record stream. `first` is the first one's number and `at` its file offset, for errors.
 */
export type Inflate = (chunks: Uint8Array, first: number, at: number) => Promise<Uint8Array>;

export interface StreamOptions {
  /** decodes slices of chunks; by default on this thread */
  readonly inflate?: Inflate;
  /** how many slices are read ahead and decoding at once */
  readonly ahead?: number;
  /** how many bytes of the file are read at once (SLICE) */
  readonly slice?: number;
  /** the share of the file read so far, 0 .. 1 */
  readonly onProgress?: (fraction: number) => void;
  readonly signal?: AbortSignal;
  /** leave the big parts nothing reads in the file (held.ts): `src` must stay readable while the drawing is open */
  readonly hold?: boolean;
  /** parts shorter than this aren't held (HOLD_MIN) */
  readonly holdMin?: number;
  /** `src` again, after a read of it failed (a browser's file once it has changed on disk), for held parts */
  readonly refresh?: () => Promise<ByteSource | null>;
}

/** the most a Snappy block grows: three bytes that copy 64 */
const SNAPPY_MOST = 22;

/** how much of the file is read at once (whole chunks of it are decoded together) */
const SLICE = 8 << 20;

/** The chunks of inflate's `chunks`, decoded into one buffer: the module's when it is in use, else inflateChunksTs. */
export function inflateChunks(chunks: Uint8Array, first = 0, at = 0): Uint8Array {
  const out = wasm.call(44, [chunks, first, at]);
  return out === NO_WASM ? inflateChunksTs(chunks, first, at) : (out as Uint8Array);
}

export function inflateChunksTs(chunks: Uint8Array, first = 0, at = 0): Uint8Array {
  const blocks: { start: number; end: number; size: number; where: string }[] = [];
  let total = 0;
  for (let p = 0, n = first; p < chunks.length; n++) {
    const where = `${n} at ${hex(at + p)}`;
    if (p + 4 > chunks.length) throw new Error(`bad chunk ${where}: truncated size prefix`);
    const end = p + 4 + u32(chunks, p);
    if (end > chunks.length) throw new Error(`bad chunk ${where}: truncated`);
    let length: { size: number; start: number };
    try {
      length = blockLength(chunks.subarray(0, end), p + 4);
    } catch (err) {
      throw new Error(`bad chunk ${where}: ${err instanceof Error ? err.message : String(err)}`);
    }
    blocks.push({ start: length.start, end, size: length.size, where });
    total += length.size;
    p = end;
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const b of blocks) {
    let end: number;
    try {
      end = decompressInto(chunks.subarray(0, b.end), b.start, out.subarray(o, o + b.size));
    } catch (err) {
      throw new Error(`bad chunk ${b.where}: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (end !== b.end) throw new Error(`bad chunk ${b.where}: size mismatch`);
    o += b.size;
  }
  return out;
}

/** How many bytes of `slice` are whole chunks, and how many chunks that is. */
function wholeChunks(slice: Uint8Array): { bytes: number; count: number } {
  let p = 0;
  let count = 0;
  while (p + 4 <= slice.length && p + 4 + u32(slice, p) <= slice.length) {
    p += 4 + u32(slice, p);
    count++;
  }
  return { bytes: p, count };
}

/** Adds the whole chunks of `chunks`, found at file offset `at`, to `table`; stops at one that doesn't read (decoding it says why). */
function addChunks(table: ChunkTable, chunks: Uint8Array, at: number): void {
  for (let p = 0; p + 4 <= chunks.length; ) {
    const end = p + 4 + u32(chunks, p);
    if (end > chunks.length) return;
    let raw: number;
    try {
      raw = blockLength(chunks.subarray(0, end), p + 4).size;
    } catch {
      return;
    }
    table.add(at + p, end - p - 4, raw, chunkSum(chunks.subarray(p + 4, end)));
    p = end;
  }
}

/**
 * Reads a .vwx file from `src` a slice at a time: up to `ahead` slices decode at once, and each,
 * in turn, is cut into records as it comes back.
 */
export async function readContainerStream(src: ByteSource, options: StreamOptions = {}): Promise<OpenedContainer> {
  const size = src.size;
  let start = await src.read(0, Math.min(size, 0x10000));
  const head = readHead(start, size);
  if (head.body > start.length) start = await src.read(0, Math.min(size, head.body));
  const layout = legacyStart(await src.read(head.body, Math.min(size, head.body + 16)));
  const older = layout ? await readBody(src, head) : null;
  const read = older ? olderRecords(layout, older, head.savedWith) : null;
  if (read) {
    const { header, units } = legacyHeader(start.subarray(0, head.body));
    return { header, createdWith: head.createdWith, savedWith: head.savedWith, build: head.build, records: read.records, runs: read.runs, chunkCount: 0, units, converted: read.kind, held: null };
  }
  const walk = new ChunkWalk();
  try {
    return await readChunks(src, options, start, head, walk);
  } catch (err) {
    const stop = older ? olderStop(layout, older) : null;
    if (!head.sized) throw outOfRoom(unsized(err, size, walk, head.savedWith, stop), size);
    throw outOfRoom(unreadable(err, head.savedWith, stop?.why ?? null), size);
  }
}

/** What the engines say when there is no room for a buffer (Chrome and Node; Safari; Firefox), which comes from a worker as a plain Error. */
const NO_ROOM = /^(array buffer allocation failed|invalid (typed )?array length|out of memory|allocation size overflow)/i;
/** a file smaller than this is never too big for a browser: one that asks for that much memory has a spoilt length in it */
const MAY_NOT_FIT = 256 << 20;

/**
 * The error when the browser hasn't the memory for the drawing (its own names no file): what is too
 * big, and what to do, as it is no fault of the file's. `older`: it is a file of older records, which can only be read whole
 * (a newer Vectorworks saves one that isn't). Any other error is passed on.
 */
function outOfRoom(err: unknown, size: number, older = false): unknown {
  if (size < MAY_NOT_FIT || !(err instanceof Error) || !NO_ROOM.test(err.message)) return err;
  const why = `this browser hasn't the memory for this file (${mb(size)} MB).`;
  return new Error(!older ? `${why} Close other drawings and tabs, then open it again.` : `${why} Save it from Vectorworks 2021 or later, then open that.`);
}

/** a body of older records longer than this is read a piece at a time: browsers don't read a file of several GB in one go */
const BODY_AT_ONCE = 1 << 30;
const BODY_PIECE = 64 << 20;

/**
 * The whole body of a file of older records (legacy.ts), which are converted all together.
 */
async function readBody(src: ByteSource, head: Head): Promise<Uint8Array> {
  const length = src.size - head.body;
  if (length <= BODY_AT_ONCE) return src.read(head.body, src.size);
  let body: Uint8Array;
  try {
    body = new Uint8Array(length);
  } catch (err) {
    throw outOfRoom(err, src.size, true);
  }
  for (let at = 0; at < length; at += BODY_PIECE) {
    body.set(await src.read(head.body + at, Math.min(src.size, head.body + at + BODY_PIECE)), at);
  }
  return body;
}

/**
 * readContainerStream for a body of Snappy chunks: `start` is the file's first bytes, `head` its header. `walk` is told of
 * each chunk of a file whose header doesn't say its size.
 */
async function readChunks(src: ByteSource, options: StreamOptions, start: Uint8Array, head: Head, walk: ChunkWalk): Promise<OpenedContainer> {
  const { signal, onProgress } = options;
  const inflate: Inflate = options.inflate ?? (async (chunks, first, at) => inflateChunks(chunks, first, at));
  const ahead = Math.max(1, options.ahead ?? 1);
  const sliceBytes = options.slice ?? SLICE;
  const size = src.size;
  const header = start.slice(0, head.body);
  // the source gave fewer bytes than the header says the settings block needs
  if (header.length !== head.body) throw new Error("truncated settings block");
  // a 2020 file's records are converted, so none of their parts can be left in it
  const older = is2020(header);
  const table = options.hold && !older ? new ChunkTable() : null;
  const stream = table ? new FileStream(src, table, inflate, options.refresh ?? null) : null;
  const holder = stream ? new Holder(stream, options.holdMin) : null;
  const carver = new RecordCarver(holder, size * SNAPPY_MOST);
  /** the slices decoding, in file order, each with where it ends */
  const decoding: { readonly stream: Promise<Uint8Array>; readonly end: number }[] = [];
  let pos = head.body;
  let chunks = 0;
  while (pos < size || decoding.length) {
    signal?.throwIfAborted();
    if (pos < size && decoding.length < ahead) {
      let slice = await src.read(pos, Math.min(size, pos + sliceBytes));
      let whole = wholeChunks(slice);
      if (whole.count === 0) {
        // a chunk longer than a slice, or the file ends inside one
        const where = `${chunks} at ${hex(pos)}`;
        if (!head.sized && (slice.length < 4 || pos + 4 + u32(slice, 0) > size)) throw notWhole(size, walk.last);
        if (slice.length < 4) throw new Error(`bad chunk ${where}: truncated size prefix`);
        const need = 4 + u32(slice, 0);
        if (pos + need > size) throw new Error(`bad chunk ${where}: truncated`);
        slice = await src.read(pos, pos + need);
        whole = { bytes: need, count: 1 };
      }
      const run = slice.subarray(0, whole.bytes);
      if (!head.sized) for (let p = 0; p < run.length; p += 4 + u32(run, p)) walk.see(run, p, pos);
      if (table) addChunks(table, run, pos);
      const decoded = inflate(run, chunks, pos);
      // a failure is seen when its turn comes, not unhandled meanwhile
      decoded.catch(() => {});
      pos += whole.bytes;
      chunks += whole.count;
      decoding.push({ stream: decoded, end: pos });
      continue;
    }
    const next = decoding.shift()!;
    carver.push(await next.stream);
    onProgress?.((next.end - head.body) / Math.max(1, size - head.body));
  }
  const records = finished(carver, head, size);
  if (older) {
    const made = header2020(header);
    const room = slabs();
    const converted = records.map((r) => record2020(r, room.alloc));
    return { header: made.header, createdWith: head.createdWith, savedWith: head.savedWith, build: head.build, records: converted, runs: room.runs, chunkCount: chunks, units: made.units, converted: "2020", held: null };
  }
  return {
    header,
    createdWith: head.createdWith,
    savedWith: head.savedWith,
    build: head.build,
    records,
    runs: is2021(header) ? openTexts(records, carver.runs) : carver.runs,
    chunkCount: chunks,
    units: findUnits(header),
    converted: null,
    held: holder && stream && holder.table.entries.length ? { table: holder.table, stream } : null,
  };
}

/** A 2021 file's texts as Rodeo keeps texts, in their places in `records`; answers its runs, a changed record being one of its own. */
function openTexts(records: Uint8Array[], runs: readonly number[]): number[] {
  const starts = new Set(runs);
  records.forEach((d, i) => {
    const now = opened2021(d);
    if (now === d) return;
    records[i] = now;
    starts.add(i);
    if (i + 1 < records.length) starts.add(i + 1);
  });
  return [...starts].sort((a, b) => a - b);
}

/** The records `carver` cut, once the file has ended: in one whose header doesn't say its size, a last record that isn't whole says the file is cut short. */
function finished(carver: RecordCarver, head: Head, size: number): Uint8Array[] {
  try {
    return carver.finish();
  } catch (err) {
    throw head.sized ? err : notWhole(size, null);
  }
}

/** records up to this long share a SLAB-sized buffer with their neighbours; longer ones have their own */
const SHARED_MAX = 64 << 10;
const SLAB = 8 << 20;

/**
 * Cuts the record stream, arriving a piece at a time, into records: each one's bytes copied out,
 * the small ones into a few large buffers. With a Holder, a long record's start is looked at
 * first (holdPlan), and a part of it to hold is passed over rather than copied.
 */
export class RecordCarver {
  private readonly records: Uint8Array[] = [];
  /**
   * the index of each run's first record (recordRuns.ts): a record cut from where the last one ended in the same piece,
   * or put in the same slab after the last, is in its run. Every record is cut by its size field, so that field is its
   * length, but for one a Holder sealed (its own buffer, so a run of one)
   */
  readonly runs: number[] = [];
  /** the piece or slab the last record is a view of, and where in it that record ends (null after one of its own) */
  private runSource: Uint8Array | null = null;
  private runEnd = 0;
  private slab = new Uint8Array(0);
  private used = 0;
  /** the record being cut: its size (0 between records) and how much of it has come */
  private size = 0;
  private filled = 0;
  /** where its bytes go: all of them, or (with a plan) all but its held part */
  private record: Uint8Array | null = null;
  /** its start, while it is read to decide whether to hold part of it */
  private head: Uint8Array | null = null;
  private plan: HoldPlan | null = null;
  /** the held part's first and last CHECK_SPAN bytes, as they pass */
  private readonly partHead = new Uint8Array(CHECK_SPAN);
  private readonly partTail = new Uint8Array(CHECK_SPAN);
  /** the start of a record whose size field is split between pieces */
  private readonly lead = new Uint8Array(8);
  private leadLength = 0;
  /** the stream offsets of the record being cut and of the record after it */
  private recordAt = 0;
  private at = 0;

  /** `most` is the longest record the file can hold: a longer size is a spoilt one, not a record to make room for */
  constructor(
    private readonly holder: Holder | null = null,
    private readonly most = Infinity,
  ) {}

  push(piece: Uint8Array): void {
    let p = 0;
    while (p < piece.length) {
      if (this.size) {
        p = this.fill(piece, p);
        continue;
      }
      if (this.leadLength === 0 && piece.length - p >= 8) {
        const size = Number(u64(piece, p));
        // a whole record in this piece, with nothing held back (no holder): it is a view of the piece, not a copy into
        // a slab (a drawing of 600,000 records paid a copy and a set for each). The same checks begin makes.
        if (!this.holder && size >= 0x50 && p + size <= piece.length) {
          this.at += size;
          this.noteRun(piece, p, p + size);
          this.records.push(piece.subarray(p, p + size));
          p += size;
          continue;
        }
        this.begin(size);
        continue;
      }
      const n = Math.min(8 - this.leadLength, piece.length - p);
      this.lead.set(piece.subarray(p, p + n), this.leadLength);
      this.leadLength += n;
      p += n;
      if (this.leadLength < 8) continue;
      this.leadLength = 0;
      this.begin(Number(u64(this.lead, 0)));
      this.fill(this.lead, 0);
    }
  }

  finish(): Uint8Array[] {
    if (this.leadLength) throw new Error(`truncated record header at stream offset ${hex(this.at)}`);
    if (this.size) throw new Error(`bad record size ${this.size} at stream offset ${hex(this.recordAt)}`);
    return this.records;
  }

  /** Starts a record `size` bytes long. */
  private begin(size: number): void {
    if (size < 0x50 || size > this.most) throw new Error(`bad record size ${size} at stream offset ${hex(this.at)}`);
    this.size = size;
    this.filled = 0;
    this.recordAt = this.at;
    this.at += size;
    if (this.holder && size >= this.holder.min) {
      this.head = new Uint8Array(Math.min(size, HOLD_HEAD));
      this.record = null;
    } else {
      this.record = this.allocate(size);
    }
  }

  /** Takes the record's bytes from piece[p..]; returns where they end. */
  private fill(piece: Uint8Array, p: number): number {
    const n = Math.min(this.size - this.filled, piece.length - p);
    let bytes = piece.subarray(p, p + n);
    if (this.head) {
      const k = Math.min(this.head.length - this.filled, bytes.length);
      this.head.set(bytes.subarray(0, k), this.filled);
      this.filled += k;
      bytes = bytes.subarray(k);
      if (this.filled < this.head.length) return p + n;
      this.decide();
    }
    this.place(bytes, this.filled);
    this.filled += bytes.length;
    if (this.filled === this.size) this.end();
    return p + n;
  }

  /** The record's start has come: whether part of it is held, and where its bytes go. */
  private decide(): void {
    const head = this.head!;
    this.head = null;
    this.plan = this.holder!.plan(head, this.size);
    this.record = this.plan ? new Uint8Array(this.size - (this.plan.end - this.plan.start) + TOKEN) : this.allocate(this.size);
    this.place(head, 0);
  }

  /** Puts `bytes`, the record's from `from` on, where they go. */
  private place(bytes: Uint8Array, from: number): void {
    const plan = this.plan;
    if (!plan) {
      this.record!.set(bytes, from);
      return;
    }
    const to = from + bytes.length;
    if (from < plan.start) this.record!.set(bytes.subarray(0, Math.min(to, plan.start) - from), from);
    const a = Math.max(from, plan.start);
    const b = Math.min(to, plan.end);
    if (a < b) this.check(bytes.subarray(a - from, b - from), a - plan.start, plan.end - plan.start);
    if (to > plan.end) {
      const c = Math.max(from, plan.end);
      this.record!.set(bytes.subarray(c - from), c - plan.end + plan.start + TOKEN);
    }
  }

  /** Keeps what the held part's check covers of `bytes`, its bytes from `at` on. */
  private check(bytes: Uint8Array, at: number, length: number): void {
    if (at < CHECK_SPAN) this.partHead.set(bytes.subarray(0, CHECK_SPAN - at), at);
    const tail = length - CHECK_SPAN;
    const end = at + bytes.length;
    if (end > tail) {
      const from = Math.max(at, tail);
      this.partTail.set(bytes.subarray(from - at), from - tail);
    }
  }

  private end(): void {
    let record = this.record!;
    if (this.plan) {
      record = this.holder!.seal(record, this.plan, this.recordAt + this.plan.start, this.partHead, this.partTail);
      this.noteRun(null, 0, 0);
    }
    this.records.push(record);
    this.record = null;
    this.plan = null;
    this.size = 0;
  }

  private allocate(size: number): Uint8Array {
    if (size > SHARED_MAX) {
      this.noteRun(null, 0, 0);
      return new Uint8Array(size);
    }
    if (this.used + size > this.slab.length) {
      this.slab = new Uint8Array(SLAB);
      this.used = 0;
    }
    this.noteRun(this.slab, this.used, this.used + size);
    this.used += size;
    return this.slab.subarray(this.used - size, this.used);
  }

  /** Notes where the record about to be pushed lies: [from, to) of `source`, or (null) bytes of its own. */
  private noteRun(source: Uint8Array | null, from: number, to: number): void {
    if (source === null || source !== this.runSource || from !== this.runEnd) this.runs.push(this.records.length);
    this.runSource = source;
    this.runEnd = to;
  }
}

/** Rebuild a .vwx file from an original header and a record stream: the module's when it is in use, else writeContainerTs. */
export function writeContainer(header: Uint8Array, raw: Uint8Array): Uint8Array {
  const out = wasm.call(53, [header, raw]);
  return out === NO_WASM ? writeContainerTs(header, raw) : (out as Uint8Array);
}

export function writeContainerTs(header: Uint8Array, raw: Uint8Array): Uint8Array {
  if (is2021(header)) raw = eachRecord(raw, saved2021);
  const parts: Uint8Array[] = [header];
  for (let i = 0; i < raw.length; i += CHUNK_SIZE) {
    const block = compress(raw.subarray(i, i + CHUNK_SIZE));
    const prefix = new Uint8Array(4);
    setU32(prefix, 0, block.length);
    parts.push(prefix, block);
  }
  const out = concat(parts);
  setU32be(out, FILE_SIZE_OFFSET, sizeField(out.length));
  return out;
}

/** Compresses `raw` into chunks as writeContainer does: the module's when it is in use, else deflateChunksTs. */
export function deflateChunks(raw: Uint8Array): Uint8Array {
  const out = wasm.call(45, [raw]);
  return out === NO_WASM ? deflateChunksTs(raw) : (out as Uint8Array);
}

/** Compresses `raw` into chunks as writeContainer does, CHUNK_SIZE of it in each: [u32le size][Snappy block] each. */
export function deflateChunksTs(raw: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  for (let i = 0; i < raw.length; i += CHUNK_SIZE) {
    const block = compress(raw.subarray(i, i + CHUNK_SIZE));
    const prefix = new Uint8Array(4);
    setU32(prefix, 0, block.length);
    parts.push(prefix, block);
  }
  return concat(parts);
}

/** Compresses a run of the record stream (a whole number of CHUNK_SIZE pieces, but at its end) as deflateChunks does. */
export type Deflate = (raw: Uint8Array) => Promise<Uint8Array>;

/** Where writeVwx writes a file, in order. */
export interface VwxSink {
  write(bytes: Uint8Array): Promise<void>;
  /** puts `bytes` at `at`, over what was written there (the file's size in its header, once it is known) */
  patch(at: number, bytes: Uint8Array): Promise<void>;
}

export interface WriteOptions {
  /** compresses runs of the stream; by default on this thread */
  readonly deflate?: Deflate;
  /** how many runs compress at once */
  readonly ahead?: number;
  /** the share of the stream written so far, 0 .. 1 */
  readonly onProgress?: (fraction: number) => void;
  readonly signal?: AbortSignal;
}

/** What writeVwx wrote. */
export interface Written {
  readonly size: number;
  /** where its chunks are */
  readonly chunks: ChunkTable;
  /** each held part written, and where in the record stream (its first copy's, when copies share one) */
  readonly placed: ReadonlyMap<HeldEntry, number>;
}

/** how much of the stream is compressed in one go: whole chunks */
const RUN = 8 * CHUNK_SIZE;
/** how much of a held part is read back at once */
const PART_PIECE = 8 * CHUNK_SIZE;

/**
 * Writes a .vwx file to `sink` a run at a time: the same bytes writeContainer(header,
 * joinRecords(records)) makes, held parts put back, without the stream or the file ever being in
 * memory whole. `records` must stay as they are while it writes (a drawing's are: edits swap in
 * new buffers). Fails, before writing anything, on a token whose part this page doesn't have.
 */
export async function writeVwx(header: Uint8Array, records: readonly Uint8Array[], sink: VwxSink, options: WriteOptions = {}): Promise<Written> {
  const deflate: Deflate = options.deflate ?? (async (raw) => deflateChunks(raw));
  const ahead = Math.max(1, options.ahead ?? 1);
  const { signal, onProgress } = options;
  if (is2021(header)) records = records.map(saved2021);
  const parts = records.map((d) => {
    const part = heldPart(d);
    return part ? expansion(d, part) : null;
  });
  let total = 0;
  records.forEach((d, i) => (total += parts[i]?.size ?? d.length));
  const chunks = new ChunkTable();
  const placed = new Map<HeldEntry, number>();
  await sink.write(header.slice());
  let fileAt = header.length;
  let rawAt = 0;
  let run = new Uint8Array(Math.min(RUN, Math.max(1, total)));
  let used = 0;
  const compressing: Promise<Uint8Array>[] = [];

  const flushOne = async (): Promise<void> => {
    const out = await compressing.shift()!;
    addChunks(chunks, out, fileAt);
    await sink.write(out);
    fileAt += out.length;
    onProgress?.(chunks.rawEnd / Math.max(1, total));
  };
  const emit = async (): Promise<void> => {
    if (!used) return;
    const done = deflate(used === run.length ? run : run.subarray(0, used));
    done.catch(() => {});
    compressing.push(done);
    run = new Uint8Array(Math.min(RUN, Math.max(1, total - rawAt)));
    used = 0;
    while (compressing.length >= ahead) await flushOne();
    signal?.throwIfAborted();
  };
  const put = async (bytes: Uint8Array): Promise<void> => {
    for (let p = 0; p < bytes.length; ) {
      const n = Math.min(run.length - used, bytes.length - p);
      run.set(bytes.subarray(p, p + n), used);
      used += n;
      p += n;
      rawAt += n;
      if (used === run.length) await emit();
    }
  };

  for (let i = 0; i < records.length; i++) {
    const d = records[i];
    const x = parts[i];
    if (!x) {
      // as joinRecords does
      setU64(d, 0, BigInt(d.length));
      if (used + d.length < run.length) {
        // it fits: no wait, for most of a drawing's records are small
        run.set(d, used);
        used += d.length;
        rawAt += d.length;
      } else await put(d);
      continue;
    }
    await put(x.before);
    if (!placed.has(x.entry)) placed.set(x.entry, rawAt);
    const length = x.entry.length;
    // pieces read one ahead; the last is never shorter than the check's span, so it holds the part's tail whole
    const ends = (o: number): number => (length - o - PART_PIECE < CHECK_SPAN ? length : o + PART_PIECE);
    let next = x.entry.read(0, ends(0));
    let head: Uint8Array | null = null;
    for (let o = 0; o < length; ) {
      const piece = await next;
      const after = o + piece.length;
      if (after < length) next = x.entry.read(after, ends(after));
      head ??= piece.slice(0, CHECK_SPAN);
      if (after === length) x.entry.verify(head, piece.subarray(piece.length - CHECK_SPAN));
      await put(piece);
      o = after;
    }
    await put(x.after);
  }
  await emit();
  while (compressing.length) await flushOne();
  const field = new Uint8Array(4);
  setU32be(field, 0, sizeField(fileAt));
  await sink.patch(FILE_SIZE_OFFSET, field);
  return { size: fileAt, chunks, placed };
}
