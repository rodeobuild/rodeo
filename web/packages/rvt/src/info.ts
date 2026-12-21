// What a Revit file is (.rvt projects, .rfa families, .rte and .rft templates), without its reader: its extensions, its
// versions with how far this package reads each, and how its files are told apart. Rodeo's format table and version ledger
// (web/src/convert/formats.ts, versions.ts) take it from here.

import { NO_WASM, versionRow, type FormatSpec } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** The compound file signature every OLE2 file starts with (the Revit file is one). */
const COMPOUND_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/** The FAT and directory chain ends (cfb.ts's END and NONE). */
const END = 0xfffffffe;
const NONE = 0xffffffff;

/** "BasicFileInfo", the name of the stream every Revit file has in its directory, as UTF-16 code units. */
const BASIC_FILE_INFO_UNITS = [..."BasicFileInfo"].map((c) => c.charCodeAt(0));

/**
 * Whether `bytes` is a Revit file: an OLE compound file whose root holds the BasicFileInfo stream, found in the directory
 * (the sectors the directory chain gives, read through the FAT as far as the chain needs: a few sectors of a 200 MB
 * file, not its bytes). A compound file whose directory can't be read falls back to the scan for the name the walk replaced (hasNameBytes).
 * rvt.wasm's op 64 (rust/src/detect.rs) answers from the header and these sectors, the same to the bit: routed for parity
 * (one call per file sniffed; see rvtIsRevitBytesWasm.check.ts). isRevitBytesTs is the TypeScript body.
 */
export function isRevitBytes(bytes: Uint8Array): boolean {
  const d = revitDirectoryOf(bytes);
  if (d !== null) {
    const out = wasm.call(64, [d.header, d.dir]);
    if (out !== NO_WASM) return out as boolean;
  }
  return isRevitBytesTs(bytes);
}

export function isRevitBytesTs(bytes: Uint8Array): boolean {
  const d = revitDirectoryOf(bytes);
  if (d !== null) return rootHasStream(d.dir, BASIC_FILE_INFO_UNITS);
  // a compound file whose directory can't be followed (cut short, a damaged chain): the name anywhere past the header, as
  // every file was read before the walk, so the reader is given it and says what is wrong rather than the file going unknown
  return bytes.length >= 512 && COMPOUND_SIGNATURE.every((b, i) => bytes[i] === b) && hasNameBytes(bytes);
}

/** "BasicFileInfo" in UTF-16LE, for the scan of a compound file whose directory can't be read. */
const BASIC_FILE_INFO_BYTES = BASIC_FILE_INFO_UNITS.flatMap((u) => [u, 0]);

/** Whether the name's UTF-16LE bytes are anywhere from byte 512 (the scan isRevitBytes was before the directory walk). */
function hasNameBytes(bytes: Uint8Array): boolean {
  const first = BASIC_FILE_INFO_BYTES[0]!;
  search: for (let i = 512; i + BASIC_FILE_INFO_BYTES.length <= bytes.length; i++) {
    if (bytes[i] !== first) continue;
    for (let j = 1; j < BASIC_FILE_INFO_BYTES.length; j++) if (bytes[i + j] !== BASIC_FILE_INFO_BYTES[j]) continue search;
    return true;
  }
  return false;
}


/**
 * The compound file's header (its first 512 bytes) and its directory sectors in chain order (the 128-byte entries cfb.ts
 * reads), or null when the bytes aren't a compound file or its tables can't be followed. The FAT is read lazily: only
 * the FAT sectors the directory's chain reaches are looked at, through the header's list and the DIFAT chain.
 */
export function revitDirectoryOf(bytes: Uint8Array): { header: Uint8Array; dir: Uint8Array } | null {
  if (bytes.length < 512 || !COMPOUND_SIGNATURE.every((b, i) => bytes[i] === b)) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (at: number): number => v.getUint32(at, true);
  const shift = v.getUint16(0x1e, true);
  if (shift !== 9 && shift !== 12) return null;
  const size = 1 << shift;
  const perSector = size / 4;
  const sectors = Math.ceil((bytes.length - size) / size);
  const at = (n: number): number => {
    if (n >= sectors) throw new Error("cut short");
    return (n + 1) * size;
  };
  try {
    // the FAT's own sectors: 109 in the header, the rest down the DIFAT chain
    const fatSectors: number[] = [];
    for (let i = 0; i < 109; i++) {
      const n = u32(0x4c + i * 4);
      if (n !== NONE) fatSectors.push(n);
    }
    const seen = new Set<number>();
    for (let d = u32(0x44); d !== END && d !== NONE; d = u32(at(d) + size - 4)) {
      if (seen.has(d)) throw new Error("loop");
      seen.add(d);
      for (let i = 0; i < perSector - 1; i++) {
        const n = u32(at(d) + i * 4);
        if (n !== NONE) fatSectors.push(n);
      }
    }
    const tableLength = fatSectors.length * perSector;
    const next = (n: number): number => {
      if (n >= tableLength) throw new Error("damaged");
      return u32(at(fatSectors[Math.floor(n / perSector)]!) + (n % perSector) * 4);
    };
    const chain: number[] = [];
    for (let n = u32(0x30); n !== END && n !== NONE; n = next(n)) {
      if (n >= tableLength || chain.length > tableLength) throw new Error("damaged");
      chain.push(n);
    }
    const dir = new Uint8Array(chain.length * size);
    chain.forEach((n, i) => dir.set(bytes.subarray(at(n), at(n) + size), i * size));
    return { header: bytes.subarray(0, 512), dir };
  } catch {
    return null;
  }
}

/**
 * Whether the root has a stream of this name: the entries reached from the root's child through the siblings (left and
 * right), as cfb.ts's walk reaches them, a stream (type 2) whose name is the 13 units (name length 28 with its null).
 */
function rootHasStream(dir: Uint8Array, units: readonly number[]): boolean {
  const dv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  const count = dir.length / 128;
  if (count === 0 || dir[0x42] !== 5) return false;
  const visited = new Uint8Array(count);
  const stack = [dv.getUint32(0x4c, true)];
  while (stack.length) {
    const i = stack.pop()!;
    if (i === NONE || i >= count || visited[i]) continue;
    visited[i] = 1;
    const at = i * 128;
    stack.push(dv.getUint32(at + 0x44, true), dv.getUint32(at + 0x48, true));
    if (dir[at + 0x42] === 2 && dv.getUint16(at + 0x40, true) === units.length * 2 + 2 && units.every((u, k) => dv.getUint16(at + 2 * k, true) === u)) return true;
  }
  return false;
}

const REVIT_YEARS = [2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027] as const;

export const rvtSpec: FormatSpec = {
  id: "rvt",
  name: "Revit",
  long: "Revit project",
  extensions: ["rvt", "rfa"],
  mime: "application/octet-stream",
  versions: [
    versionRow("2010", "Revit 2010", 2009, undefined, "part", "no", "thirteen public 2010 projects from an Autodesk content set open: walls, and the other elements as see-through boxes; one holding only details opens empty"),
    versionRow("2011", "Revit 2011", 2010, undefined, "part", "no", "one public 2011 project opens: 315 elements, all see-through boxes; 2011 families show their release only"),
    versionRow("2012", "Revit 2012", 2011, undefined, "part", "no", "two public 2012 projects open, their elements as see-through boxes; 2012 families show their categories and types"),
    versionRow("2013", "Revit 2013", 2012, undefined, "no", "no", "no 2013 project is public; 2013 families show their category and types"),
    versionRow("2014", "Revit 2014", 2013, undefined, "part", "no", "Autodesk's public 2014 sample projects open: 811 and 249 objects, 351 of the first drawn as see-through boxes"),
    ...REVIT_YEARS.map((y) => versionRow(String(y), `Revit ${y}`, y - 1, undefined, "yes", "no")),
  ],
  detect: isRevitBytes,
};
