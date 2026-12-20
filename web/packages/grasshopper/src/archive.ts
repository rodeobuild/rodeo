// The Grasshopper archive as a tree: chunks with a name and an optional index, each holding typed
// items and child chunks. The binary .gh form (gh.ts) and the XML .ghx form (ghx.ts) are both read
// into this one shape, and definition.ts turns it into the component graph.
//
// Sources for the layout. Each was read; no code or text was copied from any of them:
// - McNeel, Grasshopper API reference, GH_IO.Serialization namespace (GH_Archive, GH_Chunk, GH_Item):
//   https://developer.rhino3d.com/api/grasshopper/html/N_GH_IO_Serialization.htm
//   Used for the names of the parts and for the fact that .gh and .ghx hold one dictionary tree.
//   McNeel's API reference pages state no licence we could find.
// - McNeel, "Summary: Basic information about Grasshopper file format flavors and utilities":
//   https://wiki.mcneel.com/labs/grasshopper_fileformat
//   Used for the .ghx being XML of the same tree. The page says GH_IO is GPL and its source is not
//   downloadable, so nothing from GH_IO was used.
// - tsevis/gh2ghx: https://github.com/tsevis/gh2ghx (MIT licence)
//   Used only for the observation that a binary .gh is a raw DEFLATE stream (no zlib header).
// - The binary layout itself (chunk = name, index, item count, chunk count, items, chunks; item =
//   name, index, type code, value; .NET 7-bit length-prefixed strings; -1 for no index; colour stored
//   as a little-endian ARGB int32) was worked out from the bytes of the corpus files and confirmed by
//   parsing .gh and .ghx pairs to the same tree (see gh.ts and the scratch census notes).

import { inflate as inflateZlib } from "@rodeo.build/codecs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** Item type codes as the files write them (type_code in .ghx, the int32 after an item name in .gh). */
export const TYPE_NAMES: Record<number, string> = {
  1: "bool",
  2: "byte",
  3: "int32",
  4: "int64",
  5: "single",
  6: "double",
  7: "decimal",
  8: "date",
  9: "guid",
  10: "string",
  20: "bytearray",
  30: "drawing_point",
  31: "drawing_pointf",
  32: "drawing_size",
  33: "drawing_sizef",
  34: "drawing_rectangle",
  35: "drawing_rectanglef",
  36: "drawing_color",
  37: "drawing_bitmap",
  50: "point2d",
  51: "point3d",
  52: "point4d",
  60: "interval1d",
  61: "interval2d",
  70: "line",
  72: "plane",
  80: "version",
};

/** The field names of each composite type, in the order the .gh binary stores them. */
export const COMPOSITE_FIELDS: Record<number, readonly string[]> = {
  30: ["X", "Y"],
  31: ["X", "Y"],
  32: ["W", "H"],
  33: ["W", "H"],
  34: ["X", "Y", "W", "H"],
  35: ["X", "Y", "W", "H"],
  36: ["A", "R", "G", "B"],
  50: ["X", "Y"],
  51: ["X", "Y", "Z"],
  52: ["X", "Y", "Z", "W"],
  60: ["A", "B"],
  61: ["Au", "Bu", "Av", "Bv"],
  70: ["Ax", "Ay", "Az", "Bx", "By", "Bz"],
  72: ["Ox", "Oy", "Oz", "Xx", "Xy", "Xz", "Yx", "Yy", "Yz"],
  80: ["Major", "Minor", "Revision"],
};

/**
 * A value an item holds:
 * bool; byte, int32, single and double as numbers; int64, date and decimal as their decimal text;
 * guid and string as text; bytearray and bitmap as bytes; the composite types as records keyed by
 * the field names above.
 */
export type GhItemValue = boolean | number | string | Uint8Array | Record<string, number>;

export interface GhItem {
  name: string;
  /** null when the item has no index */
  index: number | null;
  /** the type code, see TYPE_NAMES */
  code: number;
  value: GhItemValue;
}

export interface GhChunk {
  name: string;
  /** null when the chunk has no index */
  index: number | null;
  items: GhItem[];
  chunks: GhChunk[];
}

/** A plain error for a file that cannot be read: its message says what is wrong and where. */
export class GhFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GhFormatError";
  }
}

/** The chunk named `name` among `chunks` (the first one, if there are several). */
export function childChunk(parent: GhChunk, name: string, index?: number): GhChunk | undefined {
  return parent.chunks.find((c) => c.name === name && (index === undefined || c.index === index));
}

/** All child chunks named `name`, in file order. */
export function childChunks(parent: GhChunk, name: string): GhChunk[] {
  return parent.chunks.filter((c) => c.name === name);
}

/** The item named `name` in a chunk, or undefined. */
export function itemOf(chunk: GhChunk, name: string, index?: number): GhItem | undefined {
  return chunk.items.find((i) => i.name === name && (index === undefined || i.index === index));
}

/** Deep equality of two archive trees: names, indexes, type codes, values and order. grasshopper.wasm's operation 1 (archive.rs's same_chunk) when the module is in use, else sameChunkTs. */
export function sameChunk(a: GhChunk, b: GhChunk): boolean {
  const same = wasm.call(1, [a, b]);
  return same === NO_WASM ? sameChunkTs(a, b) : (same as boolean);
}

/** sameChunk in TypeScript (the module's operation 1 gives the same answer). */
export function sameChunkTs(a: GhChunk, b: GhChunk): boolean {
  if (a.name !== b.name || a.index !== b.index) return false;
  if (a.items.length !== b.items.length || a.chunks.length !== b.chunks.length) return false;
  for (let i = 0; i < a.items.length; i++) {
    const x = a.items[i];
    const y = b.items[i];
    if (x.name !== y.name || x.index !== y.index || x.code !== y.code || !sameValue(x.value, y.value)) return false;
  }
  for (let i = 0; i < a.chunks.length; i++) if (!sameChunkTs(a.chunks[i], b.chunks[i])) return false;
  return true;
}

function sameValue(a: GhItemValue, b: GhItemValue): boolean {
  if (a instanceof Uint8Array || b instanceof Uint8Array) {
    if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  if (typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => (a as Record<string, number>)[k] === (b as Record<string, number>)[k]);
  }
  if (typeof a === "number" && typeof b === "number") return a === b || (Number.isNaN(a) && Number.isNaN(b));
  return a === b;
}

/** Decimal text of a 96-bit .NET decimal magnitude with a scale and sign (the values keep their scale). */
export function decimalText(lo: number, mid: number, hi: number, flags: number): string {
  let mag = (BigInt(hi >>> 0) << 64n) | (BigInt(mid >>> 0) << 32n) | BigInt(lo >>> 0);
  const scale = (flags >>> 16) & 0xff;
  const negative = (flags & 0x80000000) !== 0;
  let digits = mag.toString();
  if (scale > 0) {
    digits = digits.padStart(scale + 1, "0");
    digits = `${digits.slice(0, digits.length - scale)}.${digits.slice(digits.length - scale)}`;
  }
  return (negative ? "-" : "") + digits;
}

/** Lower-case 8-4-4-4-12 text of a 16-byte .NET Guid (its first three fields are little-endian). */
export function guidText(b: Uint8Array): string {
  const hex = (from: number, to: number) => Array.from(b.subarray(from, to), (x) => x.toString(16).padStart(2, "0")).join("");
  const le = (from: number, n: number) => Array.from({ length: n }, (_, k) => b[from + n - 1 - k].toString(16).padStart(2, "0")).join("");
  return `${le(0, 4)}-${le(4, 2)}-${le(6, 2)}-${hex(8, 10)}-${hex(10, 16)}`;
}

/** Decode a DEFLATE stream with no zlib header (the .gh form). Throws a GhFormatError if it is damaged. */
export function inflateRaw(bytes: Uint8Array): Uint8Array {
  // zip.ts's helper: a zlib header in front of a raw DEFLATE stream (its checksum is not checked)
  const z = new Uint8Array(bytes.length + 2);
  z.set([0x78, 0x9c]);
  z.set(bytes, 2);
  try {
    return inflateZlib(z);
  } catch {
    throw new GhFormatError("the .gh file is damaged: its compressed body does not inflate");
  }
}
