// The Rodeo file (.rodeo): Rodeo's own drawing file, specified in docs/RODEO-FORMAT.md. A ZIP archive of
// stored entries with ZIP64 sizes: `mimetype` first, the drawing Rodeo edits (`model/drawing`), every file
// the drawing came from byte for byte (`sources/<id>/<name>`), what an exporter needs to write one back
// (`extras/<id>/<key>.json`), and the manifest `rodeo.json` last. Written a piece at a time to a sink that
// can go back and patch (a file, or parts in memory), read by range (each entry is one run of bytes). No DOM.

import { NO_WASM } from "@rodeo.build/format";
import { crc32, crc32Update, setU16, setU32, u16, u32 } from "./bytes.ts";
import type { ByteSource, VwxSink } from "./container.ts";
import { wasm } from "./wasm.ts";

/** The extension a Rodeo file is given. */
export const RODEO_EXT = "rodeo";
/** The media type, which is also the text of the `mimetype` entry. */
export const RODEO_MIME = "application/vnd.rodeo.drawing";
/** The version of docs/RODEO-FORMAT.md this writes, and the newest it reads. */
export const RODEO_VERSION = 1;
/** Where the drawing is, and the manifest. */
export const RODEO_MODEL_PATH = "model/drawing";
export const RODEO_MANIFEST_PATH = "rodeo.json";
/** What goes with the drawing outside its records (its saved views, its place on the Earth…), a JSON object by name. */
export const RODEO_SETTINGS_PATH = "model/settings.json";
/** How `model/drawing` is written in version 1: the record store Rodeo's drawing engine edits. */
export const RODEO_MODEL_ENCODING = "vwx-records";

/** How a file a drawing came from came in. */
export type RodeoRole = "opened" | "imported";

/** A file the drawing came from, as the manifest lists it. */
export interface RodeoSourceInfo {
  /** "s1", "s2"…: unique in the file */
  readonly id: string;
  /** its own file name */
  readonly name: string;
  /** the converter's id for its format (convert/formats.ts), or "" */
  readonly format: string;
  readonly role: RodeoRole;
  /** when it came in, ISO 8601 */
  readonly at: string;
  /** whether the drawing has changed since it came in */
  readonly edited: boolean;
  /** its entry */
  readonly path: string;
  readonly size: number;
  readonly crc32: number;
  /** a key (as "rhino-prints") to the path of an entry under extras/<id>/ */
  readonly extras: Readonly<Record<string, string>>;
}

/** `rodeo.json`. */
export interface RodeoManifest {
  readonly format: "rodeo";
  readonly version: number;
  /** what wrote it ("Rodeo main-CE1Fe6Ck") */
  readonly app: string;
  /** when, ISO 8601 */
  readonly saved: string;
  readonly model: {
    readonly path: string;
    readonly encoding: string;
    readonly size: number;
  };
  readonly sources: readonly RodeoSourceInfo[];
}

/** A file to keep in a Rodeo file: what the manifest says of it, its bytes, and its extras as JSON values. */
export interface RodeoSourceInput {
  readonly id: string;
  readonly name: string;
  readonly format: string;
  readonly role: RodeoRole;
  readonly at: string;
  readonly edited: boolean;
  readonly data: Blob | Uint8Array;
  readonly extras?: Readonly<Record<string, unknown>>;
}

/** Where a Rodeo file is written, in order; `patch` puts bytes back over ones already written. */
export interface RodeoSink {
  write(bytes: Uint8Array): Promise<void>;
  patch(at: number, bytes: Uint8Array): Promise<void>;
}

/** What to write. */
export interface RodeoPlan<T> {
  /** what is writing it ("Rodeo <build>") */
  readonly app: string;
  /**
   * Writes the drawing to the sink given, as writeVwx writes one: positions are the model's own (0 is its
   * first byte), and a patch may only go back into the first piece written (the header).
   */
  readonly model: (sink: VwxSink) => Promise<T>;
  readonly sources?: readonly RodeoSourceInput[];
  /** what goes with the drawing outside its records, as JSON values by name (RODEO_SETTINGS_PATH); no entry when absent */
  readonly settings?: Readonly<Record<string, unknown>>;
  readonly signal?: AbortSignal;
  /** the time stamped on the entries and the manifest; now by default */
  readonly now?: Date;
}

/** Where an entry's bytes are in a Rodeo file. */
export interface RodeoEntry {
  readonly path: string;
  /** its first byte's offset in the file */
  readonly at: number;
  readonly size: number;
  readonly crc32: number;
}

/** What writeRodeo wrote. */
export interface RodeoWritten<T> {
  readonly size: number;
  readonly manifest: RodeoManifest;
  /** where the model is: a held part the model's writer placed at `p` is at `model.at + p` in the file */
  readonly model: RodeoEntry;
  /** each source's entry, by id */
  readonly sources: ReadonlyMap<string, RodeoEntry>;
  /** what the model's writer returned */
  readonly modelResult: T;
}

/** A Rodeo file's directory and manifest. */
export interface RodeoIndex {
  readonly manifest: RodeoManifest;
  readonly entries: ReadonlyMap<string, RodeoEntry>;
  readonly model: RodeoEntry;
}

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const END64 = 0x06064b50;
const LOCATOR64 = 0x07064b50;
const ZIP64_TAG = 0x0001;
const NEEDS = 45;
const UTF8 = 0x0800;
const FULL32 = 0xffffffff;
/** how much of a kept file is read at once */
const PIECE = 8 << 20;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// ---- CRC-32 of two runs joined (zlib's crc32_combine), for the model whose header is patched after the rest is written

const POLY = 0xedb88320;

/** a(x) b(x) modulo the CRC polynomial, reflected */
function multModP(a: number, b: number): number {
  let m = 0x80000000;
  let p = 0;
  for (;;) {
    if (a & m) {
      p ^= b;
      if ((a & (m - 1)) === 0) break;
    }
    m >>>= 1;
    b = b & 1 ? (b >>> 1) ^ POLY : b >>> 1;
  }
  return p >>> 0;
}

let x2n: number[] | null = null;

/** x^(n 2^k) modulo the polynomial */
function x2nModP(n: number, k: number): number {
  if (!x2n) {
    x2n = [];
    let p = 0x40000000;
    x2n.push(p);
    for (let i = 1; i < 32; i++) x2n.push((p = multModP(p, p)));
  }
  let p = 0x80000000;
  while (n > 0) {
    if (n % 2 === 1) p = multModP(x2n[k & 31], p);
    n = Math.floor(n / 2);
    k++;
  }
  return p;
}

/** The CRC-32 of A followed by B, from A's CRC, B's CRC and B's length. */
export function crc32Combine(
  crcA: number,
  crcB: number,
  lengthB: number,
): number {
  return (multModP(x2nModP(lengthB, 3), crcA) ^ crcB) >>> 0;
}

// ---- little-endian 64-bit fields (exact to 2^53)

function setU64le(b: Uint8Array, at: number, v: number): void {
  setU32(b, at, v % 0x100000000);
  setU32(b, at + 4, Math.floor(v / 0x100000000));
}

function getU64le(b: Uint8Array, at: number): number {
  return u32(b, at) + u32(b, at + 4) * 0x100000000;
}

function dosTime(d: Date): { time: number; date: number } {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date:
      ((Math.max(1980, d.getFullYear()) - 1980) << 9) |
      ((d.getMonth() + 1) << 5) |
      d.getDate(),
  };
}

/** A name safe as one path segment: no slashes, no control characters, never "." or "..". */
export function entryName(name: string): string {
  const safe = name.replace(/[\\/\u0000-\u001f\u007f]+/g, "_").trim();
  return safe === "" || safe === "." || safe === ".." ? "file" : safe;
}

/** An entry written, for the central directory. */
export interface RodeoWrittenEntry {
  readonly name: Uint8Array;
  readonly local: number;
  readonly size: number;
  readonly crc: number;
  /** written with ZIP64 sizes (every entry but `mimetype`) */
  readonly zip64: boolean;
}

/** An entry's local header; with ZIP64 sizes its 32-bit sizes are FULL32 and the extra field holds them. */
export function rodeoLocalHeader(
  name: Uint8Array,
  crc: number,
  size: number,
  zip64: boolean,
  time: number,
  date: number,
): Uint8Array {
  const h = new Uint8Array(30 + name.length + (zip64 ? 20 : 0));
  setU32(h, 0, LOCAL);
  setU16(h, 4, zip64 ? NEEDS : 20);
  setU16(h, 6, UTF8);
  setU16(h, 8, 0);
  setU16(h, 10, time);
  setU16(h, 12, date);
  setU32(h, 14, crc);
  setU32(h, 18, zip64 ? FULL32 : size);
  setU32(h, 22, zip64 ? FULL32 : size);
  setU16(h, 26, name.length);
  setU16(h, 28, zip64 ? 20 : 0);
  h.set(name, 30);
  if (zip64) {
    const e = 30 + name.length;
    setU16(h, e, ZIP64_TAG);
    setU16(h, e + 2, 16);
    setU64le(h, e + 4, size);
    setU64le(h, e + 12, size);
  }
  return h;
}

/**
 * The central directory of the entries written, then the ZIP64 end record, its locator and the classic end, as one run
 * of bytes for a file whose directory starts at `directoryAt`.
 */
export function rodeoDirectory(
  entries: readonly RodeoWrittenEntry[],
  time: number,
  date: number,
  directoryAt: number,
): Uint8Array {
  const records: Uint8Array[] = [];
  let directorySize = 0;
  for (const e of entries) {
    const extra = e.zip64 ? 28 : 0;
    const c = new Uint8Array(46 + e.name.length + extra);
    setU32(c, 0, CENTRAL);
    setU16(c, 4, (3 << 8) | (e.zip64 ? NEEDS : 20));
    setU16(c, 6, e.zip64 ? NEEDS : 20);
    setU16(c, 8, UTF8);
    setU16(c, 10, 0);
    setU16(c, 12, time);
    setU16(c, 14, date);
    setU32(c, 16, e.crc);
    setU32(c, 20, e.zip64 ? FULL32 : e.size);
    setU32(c, 24, e.zip64 ? FULL32 : e.size);
    setU16(c, 28, e.name.length);
    setU16(c, 30, extra);
    // external attributes: a regular file, rw-r--r--
    setU32(c, 38, (0o100644 << 16) >>> 0);
    setU32(c, 42, e.zip64 ? FULL32 : e.local);
    c.set(e.name, 46);
    if (e.zip64) {
      const x = 46 + e.name.length;
      setU16(c, x, ZIP64_TAG);
      setU16(c, x + 2, 24);
      setU64le(c, x + 4, e.size);
      setU64le(c, x + 12, e.size);
      setU64le(c, x + 20, e.local);
    }
    records.push(c);
    directorySize += c.length;
  }
  const end64At = directoryAt + directorySize;
  const out = new Uint8Array(directorySize + 56 + 20 + 22);
  let at = 0;
  for (const c of records) {
    out.set(c, at);
    at += c.length;
  }
  const end64 = out.subarray(at, at + 56);
  setU32(end64, 0, END64);
  setU64le(end64, 4, 44);
  setU16(end64, 12, (3 << 8) | NEEDS);
  setU16(end64, 14, NEEDS);
  setU64le(end64, 24, entries.length);
  setU64le(end64, 32, entries.length);
  setU64le(end64, 40, directorySize);
  setU64le(end64, 48, directoryAt);
  const locator = out.subarray(at + 56, at + 76);
  setU32(locator, 0, LOCATOR64);
  setU64le(locator, 8, end64At);
  setU32(locator, 16, 1);
  // the classic end: its own values where they fit (readers that don't know ZIP64 still list a small file)
  const end = out.subarray(at + 76, at + 98);
  setU32(end, 0, END);
  setU16(end, 8, Math.min(entries.length, 0xffff));
  setU16(end, 10, Math.min(entries.length, 0xffff));
  setU32(end, 12, directorySize < FULL32 ? directorySize : FULL32);
  setU32(end, 16, directoryAt < FULL32 ? directoryAt : FULL32);
  return out;
}

/**
 * Writes a Rodeo file to `sink`: `mimetype`, the model as `plan.model` writes it, each source read a piece at a
 * time, their extras, then the manifest and the directory. Nothing is held in memory but a piece at a time and
 * the model's first piece. Throws when the signal aborts, a source can't be read, or a model patch goes
 * past its first piece.
 */
export async function writeRodeo<T>(
  sink: RodeoSink,
  plan: RodeoPlan<T>,
): Promise<RodeoWritten<T>> {
  const now = plan.now ?? new Date();
  const { time, date } = dosTime(now);
  const entries: RodeoWrittenEntry[] = [];
  let at = 0;
  const put = async (bytes: Uint8Array): Promise<void> => {
    await sink.write(bytes);
    at += bytes.length;
  };

  const localHeader = (
    name: Uint8Array,
    crc: number,
    size: number,
    zip64: boolean,
  ): Uint8Array => rodeoLocalHeader(name, crc, size, zip64, time, date);
  /** patches an entry's CRC and sizes into its local header, once they are known */
  const patchLocal = async (
    local: number,
    nameLength: number,
    crc: number,
    size: number,
  ): Promise<void> => {
    const c = new Uint8Array(4);
    setU32(c, 0, crc);
    await sink.patch(local + 14, c);
    const s = new Uint8Array(16);
    setU64le(s, 0, size);
    setU64le(s, 8, size);
    await sink.patch(local + 30 + nameLength + 4, s);
  };
  /** an entry whose bytes are all here */
  const whole = async (
    path: string,
    data: Uint8Array,
    zip64 = true,
  ): Promise<RodeoEntry> => {
    plan.signal?.throwIfAborted();
    const name = encoder.encode(path);
    const crc = crc32(data);
    const local = at;
    const header = localHeader(name, crc, data.length, zip64);
    await put(header);
    const start = at;
    await put(data);
    entries.push({ name, local, size: data.length, crc, zip64 });
    return { path, at: start, size: data.length, crc32: crc };
  };

  await whole("mimetype", encoder.encode(RODEO_MIME), false);

  // the model: its first piece is kept to fold a patch into the CRC (writeVwx patches its size into its header)
  const modelName = encoder.encode(RODEO_MODEL_PATH);
  const modelLocal = at;
  await put(localHeader(modelName, 0, 0, true));
  const modelAt = at;
  let first: Uint8Array | null = null;
  let restCrc = 0;
  let restLength = 0;
  const modelSink: VwxSink = {
    write: async (bytes) => {
      plan.signal?.throwIfAborted();
      if (first === null) first = bytes.slice();
      else {
        restCrc = crc32Update(restCrc, bytes);
        restLength += bytes.length;
      }
      await put(bytes);
    },
    patch: async (p, bytes) => {
      if (!first || p < 0 || p + bytes.length > first.length)
        throw new Error("the drawing's writer patched past its first piece");
      first.set(bytes, p);
      await sink.patch(modelAt + p, bytes);
    },
  };
  const modelResult = await plan.model(modelSink);
  const modelSize = at - modelAt;
  const head: Uint8Array | null = first;
  const modelCrc = head ? crc32Combine(crc32(head), restCrc, restLength) : 0;
  await patchLocal(modelLocal, modelName.length, modelCrc, modelSize);
  entries.push({
    name: modelName,
    local: modelLocal,
    size: modelSize,
    crc: modelCrc,
    zip64: true,
  });
  const model: RodeoEntry = {
    path: RODEO_MODEL_PATH,
    at: modelAt,
    size: modelSize,
    crc32: modelCrc,
  };

  if (plan.settings)
    await whole(
      RODEO_SETTINGS_PATH,
      encoder.encode(JSON.stringify(plan.settings)),
    );

  // the sources, a piece at a time, and their extras
  const sources = new Map<string, RodeoEntry>();
  const infos: RodeoSourceInfo[] = [];
  const ids = new Set<string>();
  for (const s of plan.sources ?? []) {
    if (!/^[A-Za-z0-9_-]+$/.test(s.id) || ids.has(s.id))
      throw new Error(
        `a kept file's id "${s.id}" isn't one id of letters and digits`,
      );
    ids.add(s.id);
    const path = `sources/${s.id}/${entryName(s.name)}`;
    const name = encoder.encode(path);
    const local = at;
    const expected = s.data instanceof Uint8Array ? s.data.length : s.data.size;
    await put(localHeader(name, 0, expected, true));
    const start = at;
    let crc = 0;
    if (s.data instanceof Uint8Array) {
      crc = crc32(s.data);
      await put(s.data);
    } else {
      for (let o = 0; o < expected; o += PIECE) {
        plan.signal?.throwIfAborted();
        const piece = new Uint8Array(
          await s.data.slice(o, Math.min(expected, o + PIECE)).arrayBuffer(),
        );
        crc = crc32Update(crc, piece);
        await put(piece);
      }
    }
    const size = at - start;
    if (size !== expected)
      throw new Error(
        `${s.name} changed while it was being kept (${size} bytes read of ${expected})`,
      );
    await patchLocal(local, name.length, crc, size);
    entries.push({ name, local, size, crc, zip64: true });
    const entry: RodeoEntry = { path, at: start, size, crc32: crc };
    sources.set(s.id, entry);
    const extras: Record<string, string> = {};
    for (const [key, value] of Object.entries(s.extras ?? {})) {
      const extraPath = `extras/${s.id}/${entryName(key)}.json`;
      await whole(extraPath, encoder.encode(JSON.stringify(value)));
      extras[key] = extraPath;
    }
    infos.push({
      id: s.id,
      name: s.name,
      format: s.format,
      role: s.role,
      at: s.at,
      edited: s.edited,
      path,
      size,
      crc32: crc,
      extras,
    });
  }

  const manifest: RodeoManifest = {
    format: "rodeo",
    version: RODEO_VERSION,
    app: plan.app,
    saved: now.toISOString(),
    model: {
      path: RODEO_MODEL_PATH,
      encoding: RODEO_MODEL_ENCODING,
      size: modelSize,
    },
    sources: infos,
  };
  await whole(
    RODEO_MANIFEST_PATH,
    encoder.encode(JSON.stringify(manifest, null, 2)),
  );

  // the central directory and the end records
  await put(rodeoDirectory(entries, time, date, at));
  return { size: at, manifest, model, sources, modelResult };
}

/** A sink that keeps what is written in memory as pieces, patches and all, for a download or an upload. */
export class MemorySink implements RodeoSink {
  private readonly pieces: Uint8Array[] = [];
  private readonly starts: number[] = [];
  private size = 0;

  async write(bytes: Uint8Array): Promise<void> {
    // a copy: the writer may reuse its buffer
    this.pieces.push(bytes.slice());
    this.starts.push(this.size);
    this.size += bytes.length;
  }

  async patch(at: number, bytes: Uint8Array): Promise<void> {
    if (at < 0 || at + bytes.length > this.size)
      throw new Error("a patch past what was written");
    // the last piece starting at or before `at`, then on through the pieces it spans
    let lo = 0;
    let hi = this.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.starts[mid] <= at) lo = mid;
      else hi = mid - 1;
    }
    let done = 0;
    for (let i = lo; done < bytes.length; i++) {
      const piece = this.pieces[i];
      const from = at + done - this.starts[i];
      const n = Math.min(piece.length - from, bytes.length - done);
      piece.set(bytes.subarray(done, done + n), from);
      done += n;
    }
  }

  /** what was written, as a blob */
  blob(type = RODEO_MIME): Blob {
    return new Blob(this.pieces as BlobPart[], { type });
  }

  /** what was written, in one piece */
  bytes(): Uint8Array {
    const out = new Uint8Array(this.size);
    this.pieces.forEach((p, i) => out.set(p, this.starts[i]));
    return out;
  }
}

/** A Rodeo file written in memory. */
export async function rodeoInMemory<T>(
  plan: RodeoPlan<T>,
): Promise<{ readonly sink: MemorySink; readonly written: RodeoWritten<T> }> {
  const sink = new MemorySink();
  const written = await writeRodeo(sink, plan);
  return { sink, written };
}

/** Whether a file's first bytes (at least 67) are a Rodeo file's: a ZIP whose first entry is `mimetype` saying so. */
export function looksLikeRodeo(head: Uint8Array): boolean {
  const mime = encoder.encode(RODEO_MIME);
  if (head.length < 38 + mime.length || u32(head, 0) !== LOCAL) return false;
  if (
    u16(head, 26) !== 8 ||
    decoder.decode(head.subarray(30, 38)) !== "mimetype"
  )
    return false;
  const at = 30 + 8 + u16(head, 28);
  if (head.length < at + mime.length) return false;
  for (let i = 0; i < mime.length; i++)
    if (head[at + i] !== mime[i]) return false;
  return true;
}

/** Whether a file name is a Rodeo file's. */
export function isRodeoName(name: string): boolean {
  const out = wasm.call(1415, [name]);
  return out === NO_WASM ? isRodeoNameTs(name) : (out as boolean);
}

/** The TypeScript body of isRodeoName: the fallback (no module, or a hand-off). */
export function isRodeoNameTs(name: string): boolean {
  return new RegExp(`\\.${RODEO_EXT}$`, "i").test(name);
}

/** `src` from `at`, `size` bytes long, as a ByteSource of its own (a Rodeo file's model, read as a drawing is). */
export function sliceSource(
  src: ByteSource,
  at: number,
  size: number,
): ByteSource {
  return {
    size,
    read: (start, end) =>
      src.read(at + Math.max(0, start), at + Math.min(size, end)),
    blob: src.blob ? src.blob.slice(at, at + size) : undefined,
  };
}

/** The error for an entry whose bytes aren't the ones its directory's CRC-32 is of. */
function damaged(entry: RodeoEntry): Error {
  return new Error(
    `${entry.path} in this Rodeo file is damaged: its bytes don't match the CRC-32 kept for it`,
  );
}

/** An entry's bytes, checked against its CRC-32 (throws naming the entry when they differ). */
export async function readEntry(
  src: ByteSource,
  entry: RodeoEntry,
): Promise<Uint8Array> {
  const bytes = await src.read(entry.at, entry.at + entry.size);
  if (bytes.length !== entry.size || crc32(bytes) !== entry.crc32)
    throw damaged(entry);
  return bytes;
}

/**
 * Reads an entry through, a piece at a time, and throws naming it when its bytes don't match its CRC-32 (for an
 * entry kept as a slice of the file rather than read into memory).
 */
export async function checkEntry(
  src: ByteSource,
  entry: RodeoEntry,
  signal?: AbortSignal,
): Promise<void> {
  let crc = 0;
  for (let o = 0; o < entry.size; o += PIECE) {
    signal?.throwIfAborted();
    const piece = await src.read(
      entry.at + o,
      entry.at + Math.min(entry.size, o + PIECE),
    );
    if (piece.length !== Math.min(PIECE, entry.size - o)) throw damaged(entry);
    crc = crc32Update(crc, piece);
  }
  if (crc !== entry.crc32) throw damaged(entry);
}

/** Where a ZIP's end record says its directory is, from the file's last bytes (the end record and the comment after it). */
export interface RodeoEnd {
  readonly count: number;
  readonly directorySize: number;
  readonly directoryAt: number;
  /** where the ZIP64 end record is, when a locator comes before the end record */
  readonly end64At: number | null;
}

/** The end record found in a file's last bytes (searched from the end), or null when there is none. */
export function rodeoEnd(tail: Uint8Array): RodeoEnd | null {
  for (let p = tail.length - 22; p >= 0; p--) {
    if (u32(tail, p) !== END) continue;
    const end64At =
      p >= 20 && u32(tail, p - 20) === LOCATOR64
        ? getU64le(tail, p - 20 + 8)
        : null;
    return {
      count: u16(tail, p + 10),
      directorySize: u32(tail, p + 12),
      directoryAt: u32(tail, p + 16),
      end64At,
    };
  }
  return null;
}

/** An entry as the central directory lists it, ZIP64 values read. */
export interface RodeoListed {
  readonly path: string;
  readonly method: number;
  readonly crc: number;
  readonly compressed: number;
  readonly size: number;
  readonly local: number;
}

/**
 * The first `count` entries of a central directory, in order; `damaged` when a record that should be there isn't, and
 * `error` what a read past the directory's end threw (the entries before either are listed, so a reader meets their
 * faults first).
 */
export function rodeoListing(
  dir: Uint8Array,
  count: number,
): {
  readonly entries: RodeoListed[];
  readonly damaged: boolean;
  readonly error?: unknown;
} {
  const entries: RodeoListed[] = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    try {
      if (p + 46 > dir.length || u32(dir, p) !== CENTRAL)
        return { entries, damaged: true };
      const method = u16(dir, p + 10);
      const crc = u32(dir, p + 16);
      let compressed = u32(dir, p + 20);
      let size = u32(dir, p + 24);
      const nameLength = u16(dir, p + 28);
      const extraLength = u16(dir, p + 30);
      const commentLength = u16(dir, p + 32);
      let local = u32(dir, p + 42);
      const path = decoder.decode(dir.subarray(p + 46, p + 46 + nameLength));
      // ZIP64 values: only the fields whose 32-bit value is FULL32, in this order
      for (
        let x = p + 46 + nameLength;
        x + 4 <= p + 46 + nameLength + extraLength;
      ) {
        const tag = u16(dir, x);
        const length = u16(dir, x + 2);
        if (tag === ZIP64_TAG) {
          let v = x + 4;
          if (size === FULL32) ((size = getU64le(dir, v)), (v += 8));
          if (compressed === FULL32)
            ((compressed = getU64le(dir, v)), (v += 8));
          if (local === FULL32) local = getU64le(dir, v);
        }
        x += 4 + length;
      }
      p += 46 + nameLength + extraLength + commentLength;
      entries.push({ path, method, crc, compressed, size, local });
    } catch (error) {
      return { entries, damaged: false, error };
    }
  }
  return { entries, damaged: false };
}

/**
 * Reads a Rodeo file's directory and manifest by range. Throws with a plain reason for a file that isn't
 * one, one a newer Rodeo wrote, one whose entries were compressed (re-zipped by another tool), one with a path
 * listed twice, or one whose manifest is damaged (its CRC-32 differs).
 */
export async function readRodeoIndex(src: ByteSource): Promise<RodeoIndex> {
  const notOne = (why: string): Error =>
    new Error(`this isn't a Rodeo file Rodeo can read: ${why}`);
  const tailFrom = Math.max(0, src.size - (22 + 0xffff + 20));
  const end = rodeoEnd(await src.read(tailFrom, src.size));
  if (!end) throw notOne("it isn't a ZIP archive");
  let { count, directorySize, directoryAt } = end;
  if (end.end64At !== null) {
    const end64 = await src.read(end.end64At, end.end64At + 56);
    if (end64.length < 56 || u32(end64, 0) !== END64)
      throw notOne("its ZIP64 directory record is missing");
    count = getU64le(end64, 32);
    directorySize = getU64le(end64, 40);
    directoryAt = getU64le(end64, 48);
  }
  const dir = await src.read(directoryAt, directoryAt + directorySize);
  if (dir.length < directorySize)
    throw notOne("its directory runs past its end");
  const listing = rodeoListing(dir, count);
  const entries = new Map<string, RodeoEntry>();
  for (const {
    path,
    method,
    crc,
    compressed,
    size,
    local,
  } of listing.entries) {
    if (path.endsWith("/")) continue;
    if (method !== 0 || compressed !== size)
      throw notOne(
        `${path} is compressed in it (was it zipped again by another program?)`,
      );
    const lh = await src.read(local, local + 30);
    if (lh.length < 30 || u32(lh, 0) !== LOCAL)
      throw notOne(`${path}'s entry is damaged`);
    const at = local + 30 + u16(lh, 26) + u16(lh, 28);
    if (at + size > src.size) throw notOne(`${path} runs past the file's end`);
    if (entries.has(path)) throw notOne(`${path} is in it twice`);
    entries.set(path, { path, at, size, crc32: crc });
  }
  if (listing.error !== undefined) throw listing.error;
  if (listing.damaged) throw notOne("its directory is damaged");
  const manifestEntry = entries.get(RODEO_MANIFEST_PATH);
  if (!manifestEntry) throw notOne("it has no rodeo.json");
  const manifestBytes = await readEntry(src, manifestEntry);
  let manifest: RodeoManifest;
  try {
    manifest = JSON.parse(decoder.decode(manifestBytes)) as RodeoManifest;
  } catch {
    throw notOne("its rodeo.json isn't JSON");
  }
  if (manifest.format !== "rodeo")
    throw notOne("its rodeo.json isn't a Rodeo manifest");
  if (!(manifest.version >= 1)) throw notOne("its rodeo.json has no version");
  if (manifest.version > RODEO_VERSION)
    throw new Error(
      `it was saved by a newer Rodeo (Rodeo file version ${manifest.version}; this Rodeo reads up to ${RODEO_VERSION}): update Rodeo to open it`,
    );
  const model = entries.get(manifest.model?.path ?? "");
  if (!model) throw notOne("its drawing is missing");
  if (manifest.model.encoding !== RODEO_MODEL_ENCODING)
    throw new Error(
      `its drawing is written as "${manifest.model.encoding}", which this Rodeo doesn't read: update Rodeo to open it`,
    );
  for (const s of manifest.sources ?? [])
    if (!entries.has(s.path))
      throw notOne(`the kept file ${s.name} is missing from it`);
  return {
    manifest: { ...manifest, sources: manifest.sources ?? [] },
    entries,
    model,
  };
}

/** What goes with the drawing outside its records, by name; null for a file with none (one saved before Rodeo kept it) or a damaged one. */
export async function readSettings(
  src: ByteSource,
  index: RodeoIndex,
): Promise<Record<string, unknown> | null> {
  const entry = index.entries.get(RODEO_SETTINGS_PATH);
  if (!entry) return null;
  try {
    const raw: unknown = JSON.parse(
      decoder.decode(await readEntry(src, entry)),
    );
    return typeof raw === "object" && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : null;
  } catch {
    // the drawing opens without them
    return null;
  }
}

/** A source's extras, read back as the JSON values written. */
export async function readExtras(
  src: ByteSource,
  index: RodeoIndex,
  source: RodeoSourceInfo,
): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const [key, path] of Object.entries(source.extras ?? {})) {
    const entry = index.entries.get(path);
    if (entry)
      out[key] = JSON.parse(decoder.decode(await readEntry(src, entry)));
  }
  return out;
}
