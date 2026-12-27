// The objects of an Archicad 17+ file (the container is read by ../pln.ts), gathered by class, and
// a cursor for reading their payloads. Every object's payload starts with its class GUID (16 bytes,
// the same in every Archicad version), then a 23-byte header (02 00 00, a u32 sequence number, 4
// zero bytes, a u32 stamp, 4 zero bytes, a u32), then the class's own data, which starts with the
// versions of the class and the classes it is built on and so moves from version to version (see
// chainLayout for how 25, 27, 28 and 29 are told apart). Most
// objects sit in compressed groups, so a whole read expands every group. Coordinates are metres.

import { NO_WASM } from "@rodeo.build/format";
import { allocation, allocationPayload, blocksIn, expandGroup, FIRST, groupLength, isAllocation, isGroup, isRof, SYSTEM_TAG, Windowed, type ReadRange } from "./pln.ts";
import { wasm } from "./wasm.ts";

/** One object: its GUID (hex as stored) and its payload, the class GUID first. */
export interface ArchicadObject {
  readonly guid: string;
  readonly data: Uint8Array;
}

/** Objects by class GUID (hex as stored). */
export type ObjectsByClass = ReadonlyMap<string, readonly ArchicadObject[]>;

/** Where the class's own data starts: after the class GUID and the object header. */
export const OBJECT_DATA = 39;

/** The character codes of the hex digits, lower case. */
const HEX_DIGITS = Array.from("0123456789abcdef", (c) => c.charCodeAt(0));
/** A list of character codes for each length of text hex makes, filled again at every call. */
const HEX_UNITS: number[][] = [];

/**
 * `n` bytes from `o` as lower-case hex, a byte past the end as 00. The text is made at once from its
 * character codes: a digit at a time made a string per byte and per pad, and a rope to flatten, for
 * every GUID read (much of the garbage of the second in which Grow's curtain walls and stairs are read).
 */
export function hex(b: Uint8Array, o: number, n: number): string {
  if (!(n > 0)) return "";
  if (n > 64 || (n | 0) !== n) {
    let s = "";
    for (let i = o; i < o + n; i++) s += (b[i] ?? 0).toString(16).padStart(2, "0");
    return s;
  }
  const units = (HEX_UNITS[n] ??= new Array<number>(2 * n).fill(0));
  for (let i = 0; i < n; i++) {
    // a byte past the end reads undefined, which shifts and masks to 0
    const x = b[o + i];
    units[2 * i] = HEX_DIGITS[x >> 4];
    units[2 * i + 1] = HEX_DIGITS[x & 15];
  }
  return String.fromCharCode.apply(null, units);
}

export const u16 = (b: Uint8Array, o: number): number => b[o] | (b[o + 1] << 8);
export const u32 = (b: Uint8Array, o: number): number => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
export const i32 = (b: Uint8Array, o: number): number => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24);
/** Eight bytes read as a little-endian f64 through one shared array: no DataView per read. */
const F64 = new Float64Array(1);
const F64_BYTES = new Uint8Array(F64.buffer);
const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/** The message of a read past the end, as a DataView throws it (objects.rs gives the same message). */
export const DATAVIEW_RANGE = "Offset is outside the bounds of the DataView";

export function f64(b: Uint8Array, o: number): number {
  // past the view's end (a subarray of a bigger buffer included) the read is refused, not taken from the buffer beyond it
  if (!(o >= 0 && o + 8 <= b.length)) throw new RangeError(DATAVIEW_RANGE);
  if (LITTLE_ENDIAN && (o | 0) === o) {
    const t = F64_BYTES;
    t[0] = b[o];
    t[1] = b[o + 1];
    t[2] = b[o + 2];
    t[3] = b[o + 3];
    t[4] = b[o + 4];
    t[5] = b[o + 5];
    t[6] = b[o + 6];
    t[7] = b[o + 7];
    return F64[0];
  }
  return new DataView(b.buffer, b.byteOffset + o, 8).getFloat64(0, true);
}

/** A length-prefixed UTF-16 string at `o` (01 00, a u32 count of code units, the units), and where it ends; null when there isn't one. */
export function utf16At(d: Uint8Array, o: number): { text: string; end: number } | null {
  if (o + 6 > d.length || d[o] !== 1 || d[o + 1] !== 0) return null;
  const n = u32(d, o + 2);
  const end = o + 6 + 2 * n;
  if (n > 1 << 20 || end > d.length) return null;
  let text = "";
  for (let p = o + 6; p < end; p += 2) text += String.fromCharCode(u16(d, p));
  return { text, end };
}

/** Which Archicad's layout an object's class data follows. */
export type ArchicadLayout = 21 | 22 | 25 | 27 | 28 | 29;

/**
 * The layout of an object whose class GUID is repeated at `p` (after a chain ending 8x 00 03 00 00 01),
 * its first section ending at `end`. x is 83 in Archicad 29 and 82 before; the u16 before it is 04 in
 * 25 and 09 after in element classes (00, 01 or 02 in others). 27 and 28 write the same chain,
 * but 28 raised one base class's version to 3 (the fifth from last of the class versions after the
 * GUID: 2 in every 25 and 27 object with 09 there) and that class
 * opens the class data of the elements built on it (walls, slabs, roofs, meshes, morphs, beams,
 * columns, segments, stairs and their parts, railings and their parts, zones, openings) with a block,
 * a u32 m and m bytes (98, all zero, in every sample), before their header. 29 keeps that block,
 * after 16 bytes of its own. Elements built on other classes (2D drafting) have no block in any
 * version and read as 27's. Archicad 22 writes 81 for x (23 and 24 write 25's chain, 82 and 04): the same
 * test project saved back to 22, 23 and 24 from 25 keeps every element's GUID, and only 22's chains differ.
 */
export function chainLayout(d: Uint8Array, p: number, end: number): ArchicadLayout {
  if (d[p - 6] === 0x83) return 29;
  if (d[p - 6] === 0x81) return 22;
  const before = p >= 8 ? u16(d, p - 8) : -1;
  if (before === 4) return 25;
  // classes on another base (segment shapes: 00 before the 82) keep a 3 there in every version
  if (before !== 9) return 27;
  const n = u16(d, p + 16);
  const at = p + 18 + 2 * n;
  return n >= 5 && u16(d, p + 18 + 2 * (n - 5)) >= 3 && at + 4 <= end && at + 4 + u32(d, at) <= end ? 28 : 27;
}

/** Reads a payload in order, every read checked against its end. */
export class Cursor {
  constructor(
    readonly d: Uint8Array,
    public at = 0,
  ) {}

  get left(): number {
    return this.d.length - this.at;
  }

  private need(n: number): number {
    if (this.at + n > this.d.length) throw new Error(`an object ends early (${n} bytes wanted at ${this.at} of ${this.d.length})`);
    const at = this.at;
    this.at += n;
    return at;
  }

  skip(n: number): this {
    this.need(n);
    return this;
  }
  u8(): number {
    return this.d[this.need(1)];
  }
  u16(): number {
    return u16(this.d, this.need(2));
  }
  u32(): number {
    return u32(this.d, this.need(4));
  }
  i32(): number {
    return i32(this.d, this.need(4));
  }
  f64(): number {
    return f64(this.d, this.need(8));
  }
  guid(): string {
    return hex(this.d, this.need(16), 16);
  }
  /** a length-prefixed UTF-16 string (01 00, u32 count, units) */
  utf16(): string {
    const s = utf16At(this.d, this.at);
    if (!s) throw new Error(`no string at ${this.at}`);
    this.at = s.end;
    return s.text;
  }
}

/** The objects of the wanted classes (all, when `wanted` is null) among the allocations held in `b`, expanding groups. */
function gather(b: Uint8Array, from: number, wanted: ReadonlySet<string> | null, into: Map<string, ArchicadObject[]>): void {
  for (const block of blocksIn(b, from)) {
    // an allocation or a group is read within its own bytes (as readObjects reads it by ranges), so a payload that claims
    // more than its allocation holds reads the same whole or by ranges
    const own = b.subarray(block.at, block.at + block.bytes);
    if (block.group) {
      gather(expandGroup(own, 0), 0, wanted, into);
      continue;
    }
    if (block.tag >= SYSTEM_TAG) continue;
    take(own, 0, wanted, into);
  }
}

function take(b: Uint8Array, at: number, wanted: ReadonlySet<string> | null, into: Map<string, ArchicadObject[]>): void {
  const head = allocationPayload(b, at, 16);
  if (!head || head.length < 16) return;
  const cls = hex(head, 0, 16);
  if (wanted && !wanted.has(cls)) return;
  const data = allocationPayload(b, at);
  if (!data) return;
  let list = into.get(cls);
  if (!list) into.set(cls, (list = []));
  list.push({ guid: hex(b, at + 11, 16), data });
}

/**
 * The objects of a whole file held in memory, by class; only the wanted classes when given. The module (archicad.wasm, in
 * Rust) gathers them once a program hands it over: each class's objects come back in the file's order and the Map is rebuilt
 * here, in the same order.
 */
export function objectsInFile(file: Uint8Array, wanted: ReadonlySet<string> | null = null): Map<string, ArchicadObject[]> {
  const rows = wasm.call(10, [file, wanted ? [...wanted] : null]);
  if (rows === NO_WASM) return objectsInFileTs(file, wanted);
  return new Map((rows as [string, [string, Uint8Array][]][]).map(([cls, list]): [string, ArchicadObject[]] => [cls, list.map(([guid, data]) => ({ guid, data }))]));
}

/** objects.ts's objectsInFile in TypeScript alone (the checks compare the module with it). */
export function objectsInFileTs(file: Uint8Array, wanted: ReadonlySet<string> | null = null): Map<string, ArchicadObject[]> {
  if (!isRof(file)) throw new Error("not an Archicad 17 or later file");
  const into = new Map<string, ArchicadObject[]>();
  gather(file, FIRST, wanted, into);
  return into;
}

/**
 * The objects of the wanted classes in a file of `size` bytes read by ranges, every compressed
 * group expanded; `progress` hears how far through the file the walk is (0..1), and `missing` how
 * many bytes short of its last block the file ends (0 for a whole file).
 */
export async function readObjects(read: ReadRange, size: number, wanted: ReadonlySet<string> | null, progress?: (fraction: number) => void, missing?: (bytes: number) => void): Promise<Map<string, ArchicadObject[]>> {
  const file = new Windowed(read, size);
  if (!isRof(await file.at(0, 8))) throw new Error("not an Archicad 17 or later file");
  const into = new Map<string, ArchicadObject[]>();
  let pos = FIRST;
  let step = 0;
  while (pos + 16 <= size) {
    const head = await file.at(pos, Math.min(96, size - pos));
    if (isAllocation(head, 0)) {
      const { bytes, tag } = allocation(head, 0);
      if (!bytes) break;
      if (tag < SYSTEM_TAG && pos + bytes <= size) take(await file.at(pos, bytes), 0, wanted, into);
      pos += bytes;
    } else if (isGroup(head, 0)) {
      const length = await groupLength(file, pos);
      gather(expandGroup(await file.at(pos, length), 0), 0, wanted, into);
      pos += length;
    } else pos += 16;
    if (progress && ++step % 256 === 0) progress(pos / size);
  }
  missing?.(Math.max(0, pos - size));
  progress?.(1);
  return into;
}
