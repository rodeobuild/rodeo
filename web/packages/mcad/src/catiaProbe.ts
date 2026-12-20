// A read-only walker for CATIA V5 files (.CATPart, .CATProduct): the outer V5_CFV2 header (bytes 0 to 64), the
// stream directories of the outer and the inner V5_CFV2 container, the save release the file states in its
// LastSaveVersion property, the release markers, and the FINJPL segments. It reads no geometry and writes nothing;
// Rodeo's CATIA reader is cadmpeg's module (read.ts). The layout is cadmpeg's catia.md sections 3.1 to 3.4 and 3.3
// (Dassault gives no documentation; cadmpeg's notes are Apache-2.0 and clean-room).

/** The fields of one stream descriptor's extent (catia.md §3.4). */
export interface CatiaExtent {
  /** Physical offset from the container's magic (the outer container's offsets are from file offset 0). */
  physOffset: number;
  physLength: number;
  logOffset: number;
  logLength: number;
  /** The reserved trailing word, kept as read. */
  word: number;
}

/** One stream descriptor in a stream directory, with the stream name the directory gives it. */
export interface CatiaDescriptor {
  name: string;
  /** Where the descriptor header starts in the file. */
  offset: number;
  logicalLength: number;
  extents: CatiaExtent[];
  /** "zero" when every trailing word is 0, "ordinal" when extent i stores i + 1, else "other". */
  form: "zero" | "ordinal" | "other";
  /** The extents' logical lengths add up to the logical length and the logical offsets run in order. */
  sumOk: boolean;
}

/** The release a file states in its LastSaveVersion property (catia.md §3.3). */
export interface CatiaSaveVersion {
  version: string;
  release: string;
  servicePack: string;
  buildDate: string;
  hotFix: string;
}

export interface CatiaProbe {
  size: number;
  outer: {
    magicOk: boolean;
    /** Bytes 0x08..0x0F as two big-endian u32s. */
    directoryOffset: number;
    directoryLength: number;
    /** directoryOffset + directoryLength is the file size. */
    directoryEndsFile: boolean;
    /** Bytes 0x10..0x17 are 0xFF. */
    fillFf: boolean;
    /** Bytes 0x18..0x37 are zero. */
    fillZero: boolean;
    /** Bytes 0x38..0x3F, raw, hex. Not constant across files. */
    flagsHex: string;
    /** Whether the directory at the outer offset starts with "CATIA_V5 CB0001" and ends with "CB__END". */
    directoryOk: boolean;
  };
  /** The first V5_CFV2 after byte 8, or null when there is none. */
  inner: {
    offset: number;
    /** A: the directory offset delta, u32be at inner + 8. */
    directoryDelta: number;
    /** B: the directory length, u32be at inner + 12. */
    directoryLength: number;
    directoryOk: boolean;
  } | null;
  outerDescriptors: CatiaDescriptor[];
  innerDescriptors: CatiaDescriptor[];
  /** Each distinct LastSaveVersion tuple, with how many LastSaveVersion properties carry it. */
  saveVersions: { tuple: CatiaSaveVersion; count: number }[];
  /** The one saved-by version when every LastSaveVersion carries the same tuple, else null. */
  governingVersion: CatiaSaveVersion | null;
  /** The CATIAV5Rnn string after MinimalVersionToRead, or null. */
  minimalVersionToRead: string | null;
  /** The date after CATBuildLevel, or null. */
  buildLevel: string | null;
  /** The offset of the first CNEXTINFOS, or -1. */
  cnextinfosOffset: number;
  /** FINJPL segment markers: each marker's offset and its big-endian type word. */
  finjpl: { offset: number; type: number }[];
}

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

const MAGIC = "V5_CFV2\0";
const DIRECTORY_TITLE = "CATIA_V5 CB0001\0";
const DIRECTORY_END = "CB__END";

function ascii(bytes: Uint8Array, at: number, length: number): string {
  let out = "";
  for (let i = at; i < Math.min(bytes.length, at + length); i++) out += String.fromCharCode(bytes[i]);
  return out;
}

/** Whether `text` (ASCII) appears at `at`. */
function hasAt(bytes: Uint8Array, at: number, text: string): boolean {
  if (at < 0 || at + text.length > bytes.length) return false;
  for (let i = 0; i < text.length; i++) if (bytes[at + i] !== text.charCodeAt(i)) return false;
  return true;
}

/** Whether `text` (ASCII) starts somewhere in [start, end). */
function hasWithin(bytes: Uint8Array, text: string, start: number, end: number): boolean {
  for (let i = start; i + text.length <= end && i + text.length <= bytes.length; i++) if (hasAt(bytes, i, text)) return true;
  return false;
}

/** Each place `text` (ASCII) starts in `bytes`, in order. */
function findAll(bytes: Uint8Array, text: string): number[] {
  const out: number[] = [];
  const first = text.charCodeAt(0);
  for (let i = 0; i + text.length <= bytes.length; i++) {
    if (bytes[i] === first && hasAt(bytes, i, text)) out.push(i);
  }
  return out;
}

const u32be = (bytes: Uint8Array, at: number): number =>
  ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;

/** A printable ASCII byte (0x20 to 0x7E). */
const printable = (b: number): boolean => b >= 0x20 && b <= 0x7e;

/**
 * The stream name a descriptor header at `ds` takes: the run of `<printable ASCII> 00` pairs that ends just before the
 * three bytes `00 00 00` (the name's two-byte UTF-16LE terminator and a padding byte). Null when there is no such
 * tail or the name is shorter than three characters. `floor` bounds the search to the directory.
 */
function nameBefore(bytes: Uint8Array, ds: number, floor: number): string | null {
  if (ds - 3 < floor || bytes[ds - 3] !== 0 || bytes[ds - 2] !== 0 || bytes[ds - 1] !== 0) return null;
  const codes: number[] = [];
  let q = ds - 5;
  while (q >= floor && printable(bytes[q]) && bytes[q + 1] === 0) {
    codes.unshift(bytes[q]);
    q -= 2;
  }
  // a u16le length cell that reads as a printable character is not part of the name: its value is the run's bytes
  // plus the two-byte terminator, that is two bytes per character counting the cell itself
  if (codes.length > 0 && codes[0] === 2 * codes.length) codes.shift();
  return codes.length >= 3 ? String.fromCharCode(...codes) : null;
}

/**
 * The stream descriptors in the directory region [start, end) of a container whose magic is at `base`. A candidate is
 * a descriptor when every extent validates (catia.md §3.4): the physical range lies in the file, is not empty, the
 * logical offsets run from 0 and each logical length equals its physical length, and the lengths add up to the stream's
 * logical length. A header is found by that self-consistency scan, so a false hit would have to pass every check.
 */
export function catiaDescriptors(bytes: Uint8Array, base: number, start: number, end: number): CatiaDescriptor[] {
  const d = wasm.call(4, [bytes, base, start, end]);
  return d === NO_WASM ? catiaDescriptorsTs(bytes, base, start, end) : (d as CatiaDescriptor[]);
}

/** catiaDescriptors in TypeScript (the reference the module is checked against). */
export function catiaDescriptorsTs(bytes: Uint8Array, base: number, start: number, end: number): CatiaDescriptor[] {
  const out: CatiaDescriptor[] = [];
  for (let ds = start + 3; ds + 0x54 <= end; ds++) {
    const k = u32be(bytes, ds + 0x50);
    if (k < 1 || k > 4096 || ds + 0x54 + 20 * k > end) continue;
    const logicalLength = u32be(bytes, ds + 0x0c);
    const name = nameBefore(bytes, ds, start);
    if (name === null) continue;
    const extents: CatiaExtent[] = [];
    let logCursor = 0;
    let sum = 0;
    let ok = true;
    for (let i = 0; i < k && ok; i++) {
      const at = ds + 0x54 + 20 * i;
      const physOffset = u32be(bytes, at);
      const physLength = u32be(bytes, at + 4);
      const logLength = u32be(bytes, at + 8);
      const logOffset = u32be(bytes, at + 12);
      const word = u32be(bytes, at + 16);
      if (physLength === 0 || base + physOffset + physLength > bytes.length) ok = false;
      else if (logOffset !== logCursor || logLength !== physLength) ok = false;
      extents.push({ physOffset, physLength, logOffset, logLength, word });
      logCursor += logLength;
      sum += logLength;
    }
    if (!ok || sum !== logicalLength) continue;
    const zero = extents.every((e) => e.word === 0);
    const ordinal = extents.every((e, i) => e.word === i + 1);
    out.push({
      name,
      offset: ds,
      logicalLength,
      extents,
      form: zero ? "zero" : ordinal ? "ordinal" : "other",
      sumOk: true,
    });
  }
  return out;
}

/** The release tuple in each LastSaveVersion property: tags `<Version>5/<Version>` and so on, ASCII. */
function saveVersionAfter(bytes: Uint8Array, at: number): CatiaSaveVersion {
  const window = ascii(bytes, at, 512);
  const tag = (name: string): string => {
    const m = new RegExp(`<${name}>(.*?)/<${name}>`).exec(window);
    return m ? m[1] : "";
  };
  return {
    version: tag("Version"),
    release: tag("Release"),
    servicePack: tag("ServicePack"),
    buildDate: tag("BuildDate"),
    hotFix: tag("HotFix"),
  };
}

const tupleKey = (t: CatiaSaveVersion): string => [t.version, t.release, t.servicePack, t.buildDate, t.hotFix].join("|");

/**
 * Reads a CATIA V5 file's outer header, its containers' stream directories, its save release and its markers, in
 * catia.rs once `wasm` has the module, else in probeCatiaTs. Throws when the file doesn't open with the V5_CFV2 magic.
 */
export function probeCatia(bytes: Uint8Array): CatiaProbe {
  const out = wasm.call(1, [bytes]);
  return out === NO_WASM ? probeCatiaTs(bytes) : (out as CatiaProbe);
}

/**
 * The TypeScript reading (probeCatia's fallback): a damaged directory gives no descriptors, and is reported by
 * directoryOk; a file without the V5_CFV2 magic throws.
 */
export function probeCatiaTs(bytes: Uint8Array): CatiaProbe {
  if (!hasAt(bytes, 0, MAGIC)) throw new Error("this isn't a CATIA V5 file: it does not open with the V5_CFV2 magic");
  const size = bytes.length;
  const dirOffset = u32be(bytes, 8);
  const dirLength = u32be(bytes, 12);
  const outerDirOk = dirOffset + dirLength <= size && hasAt(bytes, dirOffset, DIRECTORY_TITLE);
  let outerDescriptors: CatiaDescriptor[] = [];
  if (outerDirOk) {
    const endOfDir = dirOffset + dirLength;
    outerDescriptors = catiaDescriptors(bytes, 0, dirOffset, endOfDir);
  }
  const outer = {
    magicOk: true,
    directoryOffset: dirOffset,
    directoryLength: dirLength,
    directoryEndsFile: dirOffset + dirLength === size,
    fillFf: Array.from(bytes.subarray(16, 24)).every((b) => b === 0xff),
    fillZero: Array.from(bytes.subarray(24, 56)).every((b) => b === 0),
    flagsHex: Array.from(bytes.subarray(56, 64), (b) => b.toString(16).padStart(2, "0")).join(""),
    directoryOk: outerDirOk && hasWithin(bytes, DIRECTORY_END, dirOffset, dirOffset + dirLength),
  };

  // the first V5_CFV2 magic after byte 8 is the inner container (catia.md §3.2)
  const innerAt = findAll(bytes, MAGIC).find((i) => i > 8) ?? -1;
  let inner: CatiaProbe["inner"] = null;
  let innerDescriptors: CatiaDescriptor[] = [];
  if (innerAt >= 0) {
    const delta = u32be(bytes, innerAt + 8);
    const length = u32be(bytes, innerAt + 12);
    const diroff = innerAt + delta;
    const ok = diroff + length <= size && hasAt(bytes, diroff, DIRECTORY_TITLE) && hasWithin(bytes, DIRECTORY_END, diroff, diroff + length);
    inner = { offset: innerAt, directoryDelta: delta, directoryLength: length, directoryOk: ok };
    if (ok) innerDescriptors = catiaDescriptors(bytes, innerAt, diroff, diroff + length);
  }

  // save release: the LastSaveVersion property names the release that wrote the file; the tuples are counted
  const tuples = new Map<string, { tuple: CatiaSaveVersion; count: number }>();
  for (const at of findAll(bytes, "LastSaveVersion")) {
    const tuple = saveVersionAfter(bytes, at + "LastSaveVersion".length);
    if (!tuple.version && !tuple.release) continue;
    const key = tupleKey(tuple);
    const seen = tuples.get(key);
    if (seen) seen.count++;
    else tuples.set(key, { tuple, count: 1 });
  }
  const saveVersions = [...tuples.values()];
  const governingVersion = saveVersions.length === 1 ? saveVersions[0].tuple : null;

  const minimalVersionToRead = (() => {
    const at = findAll(bytes, "MinimalVersionToRead")[0];
    if (at === undefined) return null;
    const m = /CATIAV5R\d+/.exec(ascii(bytes, at, 96));
    return m ? m[0] : null;
  })();
  const buildLevel = (() => {
    const at = findAll(bytes, "CATBuildLevel")[0];
    if (at === undefined) return null;
    const m = /\d{2}-\d{2}-\d{4}\.\d{2}\.\d{2}/.exec(ascii(bytes, at, 96));
    return m ? m[0] : null;
  })();

  const cnext = findAll(bytes, "CNEXTINFOS");
  const finjpl = findAll(bytes, "FINJPL  ").map((offset) => ({ offset, type: u32be(bytes, offset + 8) }));

  return {
    size,
    outer,
    inner,
    outerDescriptors,
    innerDescriptors,
    saveVersions,
    governingVersion,
    minimalVersionToRead,
    buildLevel,
    cnextinfosOffset: cnext.length ? cnext[0] : -1,
    finjpl,
  };
}
