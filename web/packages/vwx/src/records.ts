// Record stream: length-prefixed object records forming a pre-order tree.
// Port of openvwx/records.py.
//
// Every record starts with a 0x50-byte common header (little-endian):
//   +0x00  u64   record size, including this header
//   +0x08  u64   next-sibling marker: 0 = last item of its list, else NEXT_MARK
//   +0x10  u64   saved memory pointer (preserved)
//   +0x19  u8    object type (TYPE_NAMES)
//   +0x1a  u16   name index into the name table (type 55), 0 = unnamed
//   +0x20  u32   class index into the name table
//   +0x26  u64   owner pointer: address of the parent at save time (unaligned)
//   +0x38  16B   object GUID (UUID with little-endian first three groups)
//   +0x50  ...   type-specific body
//
// The tree is implicit. Records are written in pre-order: a parent, its aux
// records, its children, then a type-0 terminator for containers.

import { concat, setU16, setU32, setU64, u16, u32, u64 } from "./bytes.ts";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import type { Splice } from "./splice.ts";
import { Chunked } from "./chunked.ts";

export const TYPE_NAMES: Record<number, string> = {
  0: "terminator",
  2: "line",
  3: "rectangle",
  5: "polygon",
  6: "arc",
  10: "text",
  11: "group",
  13: "rounded-rectangle",
  14: "image",
  15: "symbol",
  16: "symbol-definition",
  17: "locus",
  21: "polyline",
  24: "extrude",
  9: "3d-locus",
  25: "3d-polygon",
  31: "layer",
  34: "sweep",
  38: "multiple-extrude",
  40: "mesh",
  47: "record-format",
  54: "symbol-library",
  55: "name-table",
  57: "class-list",
  68: "wall",
  71: "slab",
  76: "aux-data",
  80: "layer-list-header",
  81: "light",
  84: "solid",
  86: "plug-in-object",
  92: "symbol-folder",
  94: "class",
  101: "drop-shadow",
  113: "nurbs-surface",
  119: "preview-image",

  122: "viewport",};

/** Value written at +0x08 when a record has a next sibling. */
export const NEXT_MARK = 0x05792ca4n;

function hex(n: number): string {
  return "0x" + n.toString(16);
}

/** Reorder the first three UUID groups between RFC order and bytes_le order.
 *  The permutation is its own inverse. */
function swapGuidGroups(src: Uint8Array): Uint8Array {
  return Uint8Array.of(
    src[3], src[2], src[1], src[0],
    src[5], src[4], src[7], src[6],
    src[8], src[9], src[10], src[11], src[12], src[13], src[14], src[15],
  );
}

/** Each byte as two lower-case hex digits. */
const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));

export function uuidString(u: Uint8Array): string {
  const out = wasm.call(1250, [u]);
  return out === NO_WASM ? uuidStringTs(u) : (out as string);
}

export function uuidStringTs(u: Uint8Array): string {
  const h = HEX;
  return h[u[0]] + h[u[1]] + h[u[2]] + h[u[3]] + "-" + h[u[4]] + h[u[5]] + "-" + h[u[6]] + h[u[7]] + "-" + h[u[8]] + h[u[9]] + "-" + h[u[10]] + h[u[11]] + h[u[12]] + h[u[13]] + h[u[14]] + h[u[15]];
}

/**
 * The GUID stored at `at` (bytes_le order) as uuidString of swapGuidGroups gives it, read in place: no copy and no
 * toString per byte (every object's id is read through it: 200,000 ids 79 ms to 14 in Node, 2026-12-15).
 */
function guidAt(d: Uint8Array, at: number): string {
  // a record too short to hold it: missing bytes read as 0, as swapGuidGroups' copy reads them
  if (at + 16 > d.length) return uuidString(swapGuidGroups(d.subarray(at, at + 16)));
  const h = HEX;
  return (
    h[d[at + 3]] + h[d[at + 2]] + h[d[at + 1]] + h[d[at]] + "-" + h[d[at + 5]] + h[d[at + 4]] + "-" + h[d[at + 7]] + h[d[at + 6]] + "-" +
    h[d[at + 8]] + h[d[at + 9]] + "-" + h[d[at + 10]] + h[d[at + 11]] + h[d[at + 12]] + h[d[at + 13]] + h[d[at + 14]] + h[d[at + 15]]
  );
}

function parseUuid(text: string): Uint8Array {
  const digits = text.replace(/-/g, "");
  if (!/^[0-9a-fA-F]{32}$/.test(digits)) throw new Error(`invalid GUID: ${text}`);
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) out[i] = parseInt(digits.slice(2 * i, 2 * i + 2), 16);
  return out;
}

/**
 * The children of every record that holds nothing, once buildTree has hung the records: one empty
 * list shared by them all, frozen so nothing can be added to it by mistake. Most records hold
 * nothing (a big drawing has a million of them), and a list each is 20 bytes.
 */
const NO_CHILDREN = Object.freeze([]) as unknown as Rec[];

/**
 * One open list in rehangSpliced's walks (buildTree's and rehang's stacks, in arrays): a record whose owner (ownerLo,
 * ownerHi) its records have (kept as the record, not the two numbers, which would each be a boxed number in the list),
 * the record holding it (null for the top level) and the lists open below it.
 *
 * The lists open after a record follow from the tree: a record is hung in the list its holder holds, below which are
 * the lists open after the holder, and a terminator (kind 0) closes that list. So the lists open after `r` are
 * { key: r, holder: r.parent, below: those after r.parent } (those after r.parent alone for a terminator), and none
 * after no record (rehangSpliced, stackAfter). Nothing is kept on the records for it: a field more on each of a big
 * drawing's records cost its first redraw after opening about 8 ms of collection (147,000 records, Node).
 */
interface OpenList {
  readonly key: Rec;
  readonly holder: Rec | null;
  readonly below: OpenList | null;
}

/** The lists open after `r` (null: none), from its holders as they now are. */
function stackAfter(r: Rec | null): OpenList | null {
  const chain: Rec[] = [];
  for (let h = r; h; h = h.parent) chain.push(h);
  let top: OpenList | null = null;
  for (let k = chain.length - 1; k >= 0; k--) {
    const h = chain[k];
    if (h.kind !== 0) top = { key: h, holder: h.parent, below: top };
  }
  return top;
}

/**
 * A chunk of a record list (Chunked<Rec>, chunked.ts), as the records in it hang: `start` is where its first record is in
 * the list adopted last. A chunk is shared by the lists that keep it, so its start is set by adoptList, once per list.
 * `stale`: a record of the chunk has been put elsewhere (or its index set), so its records must be pointed here again
 * before the chunk is adopted (adoptList).
 */
export class RecChunk {
  start = 0;
  stale = false;
}

/** The chunk head of each chunk array (keyed by the array, so a list that keeps a chunk keeps its head). */
const chunkHeads = new WeakMap<readonly Rec[], RecChunk>();

/**
 * Bumped whenever a record's type changes (rekey finds it changed). A chunk's types (chunkTypes) are only read while this is
 * unchanged, so they never answer with a type a record no longer has.
 */
let kindRevision = 0;

/** The types of a chunk's records: each one's in order, and which there are (a bit each: a type is one byte). */
interface ChunkTypes {
  rev: number;
  readonly types: Uint8Array;
  readonly has: Uint32Array;
}

/** Each chunk's types, by the chunk's array: every list that keeps the chunk shares them, so an edit reads only those it made. */
const typeArrays = new WeakMap<readonly Rec[], ChunkTypes>();

/** The types of the records of `chunk` (a Chunked's own array, never changed). */
export function chunkTypes(chunk: readonly Rec[]): ChunkTypes {
  let e = typeArrays.get(chunk);
  if (e && e.rev === kindRevision) return e;
  e = { rev: kindRevision, types: new Uint8Array(chunk.length), has: new Uint32Array(8) };
  for (let j = 0; j < chunk.length; j++) {
    const t = chunk[j]!.type;
    e.types[j] = t;
    e.has[t >>> 5] |= 1 << (t & 31);
  }
  typeArrays.set(chunk, e);
  return e;
}

/** The first record of `list` whose type is `type` and that `pred` (if given) is true of, as `list.find` would give it (in list order). */
export function findRecOfType(list: Chunked<Rec>, type: number, pred?: (r: Rec) => unknown): Rec | undefined {
  for (const c of list.chunkArrays()) {
    const { types, has } = chunkTypes(c);
    if (!(has[type >>> 5]! & (1 << (type & 31)))) continue;
    for (let j = types.indexOf(type); j >= 0; j = types.indexOf(type, j + 1)) if (!pred || pred(c[j]!)) return c[j]!;
  }
  return undefined;
}

/** The records of `list` whose type is `type` and that `pred` (if given) is true of, in list order (as list.filter would give them). */
export function filterRecsOfType(list: Chunked<Rec>, type: number, pred?: (r: Rec) => unknown): Rec[] {
  const out: Rec[] = [];
  for (const c of list.chunkArrays()) {
    const { types, has } = chunkTypes(c);
    if (!(has[type >>> 5]! & (1 << (type & 31)))) continue;
    for (let j = 0; j < types.length; j++) if (types[j] === type && (!pred || pred(c[j]!))) out.push(c[j]!);
  }
  return out;
}

/** The types `isType` accepts, as chunkTypes gives a chunk's. */
function typeBits(isType: (type: number) => boolean): Uint32Array {
  const bits = new Uint32Array(8);
  for (let t = 0; t < 256; t++) if (isType(t)) bits[t >>> 5] |= 1 << (t & 31);
  return bits;
}

/** findRecOfType for a set of types: the first record whose type `isType` accepts (and `pred`, if given, is true of), in list order. */
export function findRecIf(list: Chunked<Rec>, isType: (type: number) => boolean, pred?: (r: Rec) => unknown): Rec | undefined {
  const bits = typeBits(isType);
  for (const c of list.chunkArrays()) {
    const { types, has } = chunkTypes(c);
    if (!has.some((b, k) => b & bits[k]!)) continue;
    for (let j = 0; j < types.length; j++) if (bits[types[j]! >>> 5]! & (1 << (types[j]! & 31)) && (!pred || pred(c[j]!))) return c[j]!;
  }
  return undefined;
}

/** filterRecsOfType for a set of types: the records whose type `isType` accepts and `pred` (if given) is true of, in list order. */
export function filterRecsIf(list: Chunked<Rec>, isType: (type: number) => boolean, pred?: (r: Rec) => unknown): Rec[] {
  const bits = typeBits(isType);
  const out: Rec[] = [];
  for (const c of list.chunkArrays()) {
    const { types, has } = chunkTypes(c);
    if (!has.some((b, k) => b & bits[k]!)) continue;
    for (let j = 0; j < types.length; j++) if (bits[types[j]! >>> 5]! & (1 << (types[j]! & 31)) && (!pred || pred(c[j]!))) out.push(c[j]!);
  }
  return out;
}

export class Rec {
  data: Uint8Array;
  /** the chunk the record is in, in the list adopted last (adoptList), or null: its index is `pos` */
  chunk: RecChunk | null = null;
  /** the record's place in its chunk, or its index when it is in no chunk */
  pos = 0;
  parent: Rec | null = null;
  /** the records it holds. After buildTree a record that holds none shares NO_CHILDREN: give it a new list, don't push to this one. */
  children: Rec[] = NO_CHILDREN;
  /** scratch for Model.rebuild: the rebuild that last placed it, or one more when its children are found again (rehang) */
  mark = 0;
  /**
   * The owner's two 32-bit halves and the type, as the tree walks read them: on the record, not
   * from its bytes, which an import's thousand rebuilds of up to a million records would read
   * again each time. Read again should `data` be another array (`keyed` is the one they are of).
   * The halves are signed (`| 0`), as they are only compared: unsigned, one past 2^31 is a boxed number on each record.
   */
  ownerLo: number;
  ownerHi: number;
  kind: number;
  keyed: Uint8Array;

  constructor(data: Uint8Array, index = 0) {
    this.data = data;
    this.pos = index;
    this.keyed = data;
    this.ownerLo = u32(data, 0x26) | 0;
    this.ownerHi = u32(data, 0x2a) | 0;
    this.kind = data[0x19];
  }

  /** Reads the owner and type again from `data` (see ownerLo). A changed type bumps kindRevision (see chunkTypes). */
  rekey(): void {
    const d = this.data;
    this.keyed = d;
    this.ownerLo = u32(d, 0x26) | 0;
    this.ownerHi = u32(d, 0x2a) | 0;
    const kind = d[0x19];
    if (kind !== this.kind) kindRevision++;
    this.kind = kind;
  }

  /**
   * The record's position in the list it is in: its chunk's start plus its place in the chunk (derived, so an edit moves
   * the records after it by changing the starts of their chunks, not each record). Set, it takes the record out of its
   * chunk: the index is then the one given, and the chunk is stale until adoptList points its records at it again.
   */
  get index(): number {
    const c = this.chunk;
    return c === null ? this.pos : c.start + this.pos;
  }

  set index(v: number) {
    const c = this.chunk;
    if (c !== null) c.stale = true;
    this.chunk = null;
    this.pos = v;
  }

  /**
   * The type byte at 0x19: kept as `kind` (set with the owner by the constructor and rekey, which follow every change of `data`).
   * A write of the type byte into a record's data after it is made must call rekey(), as one of its owner must.
   */
  get type(): number {
    return this.kind;
  }

  get typeName(): string {
    return TYPE_NAMES[this.type] ?? `type-${this.type}`;
  }

  get size(): number {
    return this.data.length;
  }

  get nameIndex(): number {
    return u16(this.data, 0x1a);
  }

  set nameIndex(v: number) {
    setU16(this.data, 0x1a, v);
  }

  get classIndex(): number {
    return u32(this.data, 0x20);
  }

  set classIndex(v: number) {
    setU32(this.data, 0x20, v);
  }

  get owner(): bigint {
    return u64(this.data, 0x26);
  }

  set owner(v: bigint) {
    setU64(this.data, 0x26, v);
    this.rekey();
  }

  get ptr10(): bigint {
    return u64(this.data, 0x10);
  }

  set ptr10(v: bigint) {
    setU64(this.data, 0x10, v);
  }

  get hasNext(): boolean {
    return u64(this.data, 0x08) !== 0n;
  }

  set hasNext(v: boolean) {
    setU64(this.data, 0x08, v ? NEXT_MARK : 0n);
  }

  get guid(): string {
    return guidAt(this.data, 0x38);
  }

  set guid(v: string) {
    keepClosed(this.data);
    this.data.set(swapGuidGroups(parseUuid(v)), 0x38);
  }

  /** Pre-order traversal: self, then children recursively. */
  *walk(): Generator<Rec> {
    yield this;
    for (const c of this.children) yield* c.walk();
  }
}

/**
 * Split the decompressed stream into flat records. Each record owns a copy of its bytes, unless `views`: then each is a
 * view of `raw`, for a caller whose `raw` is its own and changed by nothing else (Model's, read from a file's bytes):
 * one buffer for them all, which a module takes in one copy (HeldMirror.open).
 */
export function splitRecords(raw: Uint8Array, views = false): Rec[] {
  const out: Rec[] = [];
  let pos = 0;
  while (pos < raw.length) {
    if (pos + 8 > raw.length) throw new Error(`truncated record header at stream offset ${hex(pos)}`);
    const size = Number(u64(raw, pos));
    if (size < 0x50 || pos + size > raw.length) {
      throw new Error(`bad record size ${size} at stream offset ${hex(pos)}`);
    }
    out.push(new Rec(views ? raw.subarray(pos, pos + size) : raw.slice(pos, pos + size), out.length));
    pos += size;
  }
  return out;
}

/** Items of a record list read by index, forward: a Chunked list through its cursor (chunked.ts), a flat array as it is. */
function readerOf(list: readonly Rec[] | Chunked<Rec>): (i: number) => Rec {
  if (Array.isArray(list)) return (i: number): Rec => (list as readonly Rec[])[i]!;
  return (list as Chunked<Rec>).monotone() as (i: number) => Rec;
}

/**
 * Makes `list` the list the records are in: each chunk's start is set and its records point at it, for the chunks that
 * are new (or stale: a record left them). Called once per list made current, after the walks that read the old indexes
 * (rehang, rehangSpliced, RecChange) are done; a chunk the list shares with the one before costs its start alone.
 */
export function adoptList(list: Chunked<Rec>): void {
  let at = 0;
  for (const c of list.chunkArrays()) {
    let h = chunkHeads.get(c);
    if (!h || h.stale) {
      if (!h) {
        h = new RecChunk();
        chunkHeads.set(c, h);
      }
      for (let j = 0; j < c.length; j++) {
        const r = c[j]!;
        const old = r.chunk;
        if (old !== null && old !== h) old.stale = true;
        r.chunk = h;
        r.pos = j;
      }
      h.stale = false;
    }
    h.start = at;
    at += c.length;
  }
}

/**
 * adoptList for a one-chunk list that the splices made from `from` (the list the records are in now) kept the length of:
 * the records they kept are where they were, under the chunk head that `from`'s chunk has, so only the records put in
 * (`fresh`, in splice order) are pointed at their places. Changes nothing and returns false when the lists don't fit
 * that (more than one chunk, a head that is stale, or a splice that changes the length).
 */
export function adoptSameLayout(list: Chunked<Rec>, from: Chunked<Rec>, splices: readonly { start: number; del: number; add: number }[], fresh: readonly Rec[]): boolean {
  const lc = list.chunkArrays();
  const fc = from.chunkArrays();
  if (lc.length !== 1 || fc.length !== 1 || list.length !== from.length) return false;
  const h = chunkHeads.get(fc[0]!);
  if (!h || h.stale) return false;
  let put = 0;
  for (const s of splices) {
    if (s.add !== s.del) return false;
    put += s.add;
  }
  if (put !== fresh.length) return false;
  let f = 0;
  for (const s of splices) {
    for (let k = 0; k < s.add; k++, f++) {
      const r = fresh[f]!;
      const old = r.chunk;
      if (old !== null && old !== h) old.stale = true;
      r.chunk = h;
      r.pos = s.start + k;
    }
  }
  chunkHeads.set(lc[0]!, h);
  h.start = 0;
  return true;
}

/** Link parent/children from owner pointers. Returns the top-level records. */
export function buildTree(recs: Rec[]): Rec[] {
  for (let i = 0; i < recs.length; i++) {
    const rec = recs[i];
    rec.index = i;
    rec.parent = null;
    rec.children = NO_CHILDREN;
  }

  const roots: Rec[] = [];
  // each owner as its two 32-bit halves: the same as comparing rec.owner, with no BigInt made for
  // every record at every edit (a big import rebuilds the tree thousands of times)
  const stack: Array<{ lo: number; hi: number; parent: Rec | null }> = [];
  const listOf = (lo: number, hi: number): number => {
    for (let k = stack.length - 1; k >= 0; k--) if (stack[k].lo === lo && stack[k].hi === hi) return k;
    return -1;
  };
  for (let i = 0; i < recs.length; i++) {
    const rec = recs[i];
    if (rec.keyed !== rec.data) rec.rekey();
    const lo = rec.ownerLo;
    const hi = rec.ownerHi;
    const top = stack.length - 1;
    if (top >= 0 && stack[top].lo === lo && stack[top].hi === hi) {
      // sibling of the current list
    } else {
      const k = listOf(lo, hi);
      if (k >= 0) stack.length = k + 1;
      // a new owner opens a list whose parent is the record just before it
      else stack.push({ lo, hi, parent: i > 0 ? recs[i - 1] : null });
    }
    const parent = stack[stack.length - 1].parent;
    rec.parent = parent;
    if (!parent) roots.push(rec);
    else if (parent.children === NO_CHILDREN) parent.children = [rec];
    else parent.children.push(rec);
    if (rec.kind === 0) stack.pop();
  }
  return roots;
}

// rehang's stack of open lists, kept between calls: an owner's halves and the record holding the list
const stackLo: number[] = [];
const stackHi: number[] = [];
const stackHolder: (Rec | null)[] = [];

/**
 * The tree buildTree would hang `recs` in, found again from the tree they hung in before an edit:
 * `gone` are the records that left their place (removed, replaced or moved) and `fresh` those that
 * took one (new, or moved); no record but a fresh one is marked past `stamp` yet. Every record's
 * index and parent are found again (a cheap pass), but a record keeps its list of children unless
 * a child came, went or moved, so an edit that adds a few objects to a big drawing makes a few
 * lists, not one for every record that holds any. Returns the top-level records.
 */
export function rehang(recs: Chunked<Rec>, gone: readonly Rec[], fresh: readonly Rec[], stamp: number): Rec[] {
  const dirty = stamp + 1;
  // a record whose children are found again is marked dirty: the holders of the records gone, and
  // the records new here (one could have hung somewhere else before: it holds nothing yet)
  for (const r of gone) if (r.parent) r.parent.mark = dirty;
  for (const r of fresh) {
    r.parent = null;
    r.mark = dirty;
  }
  const roots: Rec[] = [];
  let top = -1;
  const at = readerOf(recs);
  let prev: Rec | null = null;
  for (let i = 0; i < recs.length; i++) {
    const rec = at(i);
    if (rec.keyed !== rec.data) rec.rekey();
    const lo = rec.ownerLo;
    const hi = rec.ownerHi;
    if (top < 0 || stackLo[top] !== lo || stackHi[top] !== hi) {
      let k = top - 1;
      while (k >= 0 && (stackLo[k] !== lo || stackHi[k] !== hi)) k--;
      if (k >= 0) top = k;
      else {
        top++;
        stackLo[top] = lo;
        stackHi[top] = hi;
        stackHolder[top] = prev;
      }
    }
    const parent = stackHolder[top];
    if (rec.parent !== parent) {
      if (rec.parent) rec.parent.mark = dirty;
      if (parent) parent.mark = dirty;
      rec.parent = parent;
    }
    if (!parent) roots.push(rec);
    if (rec.kind === 0) top--;
    prev = rec;
  }
  stackHolder.fill(null);
  // a holder comes before what it holds, so its list is emptied before its first child is added
  for (let i = 0; i < recs.length; i++) {
    const rec = at(i);
    if (rec.mark === dirty) rec.children = NO_CHILDREN;
    const p = rec.parent;
    if (p && p.mark === dirty) {
      if (p.children === NO_CHILDREN) p.children = [rec];
      else p.children.push(rec);
    }
  }
  return roots;
}

/** Where in `list` (records in order, by their indexes) the first at or past index `at` is. */
function firstFrom(list: readonly Rec[], at: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (list[mid].index < at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * What a walk of rehangSpliced costs, in records rehang hangs for the same time, with room to spare (measured on 30 to
 * 10,000 groups moved or reclassed in drawings of 35,000 to 220,000 records: 64 lost on some). A check sets it to 0 to
 * walk around every edit.
 */
export const rehangTuning = { walkCost: 128 };

/** rehangSpliced's answer: the top-level records, and the records [from, to) the tree can have changed in, [from, was) before. */
export interface Rehung {
  roots: Rec[];
  from: number;
  to: number;
  was: number;
}

/**
 * rehangSpliced for an edit that put a record in the place of each it took out, of the same owner and type (a move, a colour, a
 * layer hidden): what decides where a record hangs is as it was, so every record hangs where it hung, those the new records
 * hold on them. No walk: a layer's or a group's own record changed had everything it holds walked. Null, having changed
 * nothing, for any other edit.
 */
function rehangInPlace(roots: readonly Rec[], gone: readonly Rec[], fresh: readonly Rec[], stamp: number, splices: readonly Splice[]): Rehung | null {
  if (!gone.length || gone.length !== fresh.length) return null;
  for (const s of splices) if (s.del !== s.add) return null;
  for (let k = 0; k < gone.length; k++) {
    const a = gone[k]!;
    const b = fresh[k]!;
    // (a record that only moved is marked as put back)
    if (a.mark !== stamp || a.keyed !== a.data || b.keyed !== b.data || a.kind !== b.kind || a.ownerLo !== b.ownerLo || a.ownerHi !== b.ownerHi) return null;
    // (a new record holds nothing yet)
    if (b.children.length) return null;
  }
  const now = new Map<Rec, Rec>();
  for (let k = 0; k < gone.length; k++) now.set(gone[k]!, fresh[k]!);
  // each holder of a changed record, by the record as it is now, with its list made anew
  const lists = new Map<Rec | null, Rec[]>();
  let to = 0;
  for (let k = 0; k < gone.length; k++) {
    const a = gone[k]!;
    const b = fresh[k]!;
    const holder = a.parent;
    let list = lists.get(holder);
    if (!list) lists.set(holder, (list = (holder ? holder.children : roots).slice()));
    list[firstFrom(holder ? holder.children : roots, a.index)] = b;
    b.parent = holder ? (now.get(holder) ?? holder) : null;
    let last = a;
    while (last.children.length) last = last.children[last.children.length - 1]!;
    if (last.index >= to) to = last.index + 1;
  }
  for (let k = 0; k < gone.length; k++) {
    const a = gone[k]!;
    const b = fresh[k]!;
    b.children = lists.get(a) ?? a.children;
    for (const c of b.children) c.parent = b;
  }
  for (const [holder, list] of lists) if (holder && !now.has(holder)) holder.children = list;
  return { roots: lists.get(null) ?? roots.slice(), from: splices[0]!.start, to, was: to };
}

/**
 * rehang for an edit whose splices are known (Model.rebuild's splicedRecs: `gone` marked `stamp`, `fresh` `stamp + 1`;
 * `splices` each at where it starts in the records before any applies), walking only where the tree can have changed:
 * from each splice (its open lists those after the record before it, stackAfter), through the records it put in, and
 * on until the walk's open lists are those the record had after it before the edit (from the holders as they were).
 * Past that point every record hangs where it hung. The holders whose children came, went or moved (those rehang
 * finds) have their lists made again from their old ones: the old records the walks passed over, found by their old
 * indexes, are replaced by the records the walks hung on them. Indexes change only where the
 * walks went and where the splices moved records along. The same tree as rehang's, with the same lists made anew.
 * `roots`: the top-level records before the edit.
 *
 * Also says where the tree can have changed: outside the records [from, to) after the edit ([from, was) before) every
 * record is the same and hangs where it hung. Null, having changed nothing, with a splice for every
 * rehangTuning.walkCost records or fewer, or past a few thousand splices: rehang it whole.
 */
export function rehangSpliced(recs: Chunked<Rec>, roots: readonly Rec[], gone: readonly Rec[], fresh: readonly Rec[], stamp: number, splices: readonly Splice[]): Rehung | null {
  const same = rehangInPlace(roots, gone, fresh, stamp, splices);
  if (same) return same;
  // A walk costs about what rehang spends on 50 to 100 records (its start, the holders it remakes over it, a few
  // lookups), so with a splice for every rehangTuning.walkCost records or fewer, rehang walks them all for no more
  // (moving or reclassing hundreds or thousands of groups).
  // A list is remade from a few pieces a walk, passed to concat as its arguments: past a few thousand walks, rehang.
  if (splices.length * rehangTuning.walkCost > recs.length || splices.length > 4096) return null;
  const dirty = stamp + 1;
  const n = recs.length;
  const at = readerOf(recs);
  // the records gone: those that left the records, and those that moved (fresh too, so marked `stamp + 1`), which
  // keep what they held where no walk went
  const left = new Set<Rec>();
  const moved = new Set<Rec>();
  for (const r of gone) (r.mark === stamp ? left : moved).add(r);
  // the holders whose children are found again, as rehang marks them: those of the records gone, the records new
  // here (one could have hung somewhere else before: it holds nothing yet), and a record's old and new holder when
  // it changed; `topDirty` for the top-level list
  const holders: Rec[] = [];
  let topDirty = false;
  const touch = (h: Rec | null): void => {
    if (!h) topDirty = true;
    else if (h.mark !== dirty) {
      h.mark = dirty;
      holders.push(h);
    }
  };
  for (const r of gone) touch(r.parent);
  // the fresh records, already marked, are holders[firstFresh ...] in their order
  const firstFresh = holders.length;
  // the holders the records the walks hang had before the edit, where a walk changed them (asBefore)
  const was = new Map<Rec, Rec | null>();
  for (const r of fresh) {
    if (moved.has(r)) was.set(r, r.parent);
    r.parent = null;
    holders.push(r);
  }
  // what the walks hang on each holder, in record order, with the walk each was hung by
  const hung = new Map<Rec | null, { recs: Rec[]; walks: number[] }>();
  // the walks whose old records a holder lost (a record it held hung elsewhere, or gone): with those it got (hung),
  // the only walks its list is remade over, so the lists cost what the walks went over, not holders times walks
  const lost = new Map<Rec | null, number[]>();
  const lose = (h: Rec | null, w: number): void => {
    const l = lost.get(h);
    if (l) l.push(w);
    else lost.set(h, [w]);
  };
  // five numbers a walk: where it starts and ends now, where it started and ended before, and what the splices up to its end put in less what they took out
  const walks: number[] = [];
  let walk = -1;
  let top = null as OpenList | null;
  let from = -1;
  let i = 0;
  const place = (rec: Rec, made: boolean): void => {
    if (rec.keyed !== rec.data) rec.rekey();
    const lo = rec.ownerLo;
    const hi = rec.ownerHi;
    if (!top || top.key.ownerLo !== lo || top.key.ownerHi !== hi) {
      let k: OpenList | null = top ? top.below : null;
      while (k && (k.key.ownerLo !== lo || k.key.ownerHi !== hi)) k = k.below;
      top = k ?? { key: rec, holder: i > 0 ? at(i - 1) : null, below: top };
    }
    const parent = top.holder;
    if (made) {
      touch(parent);
      rec.parent = parent;
    } else if (rec.parent !== parent) {
      touch(rec.parent);
      touch(parent);
      lose(rec.parent, walk);
      if (!was.has(rec)) was.set(rec, rec.parent);
      rec.parent = parent;
    }
    let h = hung.get(parent);
    if (!h) hung.set(parent, (h = { recs: [], walks: [] }));
    h.recs.push(rec);
    h.walks.push(walk);
    if (rec.kind === 0) top = top.below;
  };
  // whether the walk's open lists are those `rec` had after it before the edit (stackAfter with the holders as they were)
  const asBefore = (rec: Rec): boolean => {
    let t = top;
    for (let h: Rec | null = rec; h; ) {
      const ph: Rec | null = was.has(h) ? was.get(h)! : h.parent;
      if (h.kind !== 0) {
        if (!t || t.holder !== ph || t.key.ownerLo !== h.ownerLo || t.key.ownerHi !== h.ownerHi) return false;
        t = t.below;
      }
      h = ph;
    }
    return t === null;
  };
  let net = 0;
  let oldFrom = 0;
  for (let j = 0; j <= splices.length; j++) {
    // the splice's records as they now are, [p, q)
    const p = j < splices.length ? splices[j].start + net : n;
    if (from >= 0) {
      // the records kept after the walk's splices, walked until it is back in step
      for (; i < p; i++) {
        const rec = at(i);
        place(rec, false);
        if (asBefore(rec)) {
          i++;
          walks.push(from, i, oldFrom, i - net, net);
          from = -1;
          break;
        }
      }
    }
    if (j === splices.length) break;
    if (from < 0) {
      i = p;
      top = p > 0 ? stackAfter(at(p - 1)) : null;
      from = p;
      oldFrom = splices[j].start;
      walk++;
    }
    for (const q = p + splices[j].add; i < q; i++) place(at(i), true);
    net += splices[j].add - splices[j].del;
  }
  if (from >= 0) walks.push(from, n, oldFrom, n - net, net);
  // a record gone was in the old records of the walk from its splice (its index is still its old one)
  const nw = walks.length / 5;
  for (const r of gone) {
    let lo = 0;
    let hi = nw;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (walks[5 * mid + 2] <= r.index) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) lose(moved.has(r) ? (was.get(r) ?? null) : r.parent, lo - 1);
  }
  // a holder's list from its old one, whose records still have their old indexes: the old records [oldFrom, oldTo)
  // of each walk replaced by what that walk hung on it
  const remake = (old: readonly Rec[], got: { recs: Rec[]; walks: number[] } | undefined, gave: number[] | undefined): Rec[] => {
    const parts: Rec[][] = [];
    let at = 0;
    let g = 0;
    let x = 0;
    if (gave) gave.sort((p, q) => p - q);
    const ng = got ? got.recs.length : 0;
    const nx = gave ? gave.length : 0;
    // the walks it got records from or lost records to, in order (got's are)
    for (let last = -1; g < ng || x < nx; ) {
      const w = x < nx && (g >= ng || gave![x] < got!.walks[g]) ? gave![x++] : got!.walks[g];
      if (w === last) {
        if (g < ng && got!.walks[g] === w) g++;
        continue;
      }
      last = w;
      const a = firstFrom(old, walks[5 * w + 2]);
      const b = firstFrom(old, walks[5 * w + 3]);
      if (a > at) parts.push(old.slice(at, a));
      const g0 = g;
      while (g < ng && got!.walks[g] === w) g++;
      if (g > g0) parts.push(got!.recs.slice(g0, g));
      at = Math.max(at, b);
    }
    if (at < old.length) parts.push(old.slice(at));
    const out = parts.length === 1 ? parts[0] : ([] as Rec[]).concat(...parts);
    return out.length ? out : NO_CHILDREN;
  };
  for (let k = 0; k < holders.length; k++) {
    const h = holders[k];
    // one that left the records keeps its list, as rehang leaves it; one new here held nothing before
    if (left.has(h)) continue;
    const made = k >= firstFresh && k < firstFresh + fresh.length && !moved.has(h);
    h.children = remake(made ? NO_CHILDREN : h.children, hung.get(h), lost.get(h));
  }
  const tops = topDirty ? remake(roots, hung.get(null), lost.get(null)) : roots.slice();
  // (the indexes are not written here: adoptList writes them, once the old ones have been read)
  const w = walks.length - 5;
  return w < 0 ? { roots: tops, from: 0, to: 0, was: 0 } : { roots: tops, from: walks[0], to: walks[w + 1], was: walks[w + 3] };
}

/**
 * A record's u64 size field written to its length, as joinRecords does: two u32 writes (no BigInt per record, which was
 * most of a save's join on a drawing of 600,000 records). A record shorter than its field throws as the DataView does.
 */
function stampLength(d: Uint8Array): void {
  if (d.length < 8) {
    setU64(d, 0, BigInt(d.length));
    return;
  }
  setU32(d, 0, d.length % 0x1_0000_0000);
  setU32(d, 4, Math.floor(d.length / 0x1_0000_0000));
}

/** Concatenate records after writing each u64 size field to the record's length. */
export function joinRecords(recs: Rec[]): Uint8Array {
  for (const r of recs) stampLength(r.data);
  return concat(recs.map((r) => r.data));
}

/** joinRecords for records held as bytes alone: one after another, each stamped with its length, as an edit may leave an old one there. */
export function joinRecordBytes(records: readonly Uint8Array[]): Uint8Array {
  for (const d of records) stampLength(d);
  return concat([...records]);
}

/**
 * joinRecords for a list's chunks (a Chunked's chunkArrays, read in order: the drawing's own list, which a save need not
 * make flat): the same bytes as joinRecords of the list's records, each record's size written first, then copied in order
 * into one array.
 */
export function joinRecordChunks(chunks: readonly (readonly Rec[])[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) for (const r of chunk) total += r.data.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const chunk of chunks)
    for (const r of chunk) {
      const d = r.data;
      stampLength(d);
      out.set(d, pos);
      pos += d.length;
    }
  return out;
}

/**
 * Whose a record's GUID says it is. Vectorworks' version-4 GUIDs have their version in the byte at +0x3e (every one here,
 * Mac and Windows), Rodeo's in the one after it (setNewGuidBytes); one in 16 of either has it in both. A drawing from
 * before Vectorworks 2018 has GUIDs of no version.
 */
export function maker(d: Uint8Array): "rodeo" | "vectorworks" | "either" | "neither" {
  if (d.length < 0x48 || d.subarray(0x38, 0x48).every((b) => b === 0)) return "rodeo";
  if (d[0x40] >> 6 !== 2) return "neither";
  const theirs = d[0x3e] >> 4 === 4;
  const ours = d[0x3f] >> 4 === 4;
  return theirs && ours ? "either" : theirs ? "vectorworks" : ours ? "rodeo" : "neither";
}

const POLYLINE = 21;

/**
 * Whether a polyline record (21) is closed. Vectorworks closes one by the side from its last vertex back to its first being
 * drawn (0x80 of that vertex's word), and leaves +0x8d at 0; it sets +0x8d on a closed one whose last side isn't drawn, and
 * Rodeo on every closed one. An open one Rodeo drew before 2026-12-29 has the side drawn too, so there only +0x8d says: it
 * is known by its GUID, and where that could be either's by +0x2f, which Vectorworks never leaves at 0.
 */
export function polylineClosed(d: Uint8Array): boolean {
  if (d.length < 0x90) return false;
  if (d[0x8d] !== 0) return true;
  const n = u16(d, 0x8e);
  const word = 0xa0 + 36 * (n - 1);
  if (n < 3 || word >= d.length || (d[word] & 0x80) === 0) return false;
  const who = maker(d);
  return who === "either" ? d[0x2f] !== 0 : who !== "rodeo";
}

/** Before a record takes a new GUID, which no longer says whose it is: a closed polyline is marked as Rodeo marks one. */
export function keepClosed(d: Uint8Array): void {
  if (d[0x19] === POLYLINE && polylineClosed(d)) d[0x8d] = 1;
}

/**
 * `new Rec(d).guid = newGuid()` without the text: the same 16 random bytes from crypto (newGuid's draw), the version and
 * variant bits, and the record's group order (swapGuidGroups), written at 0x38. The text made and parsed back is these bytes.
 */
const guidRandom = new Uint8Array(65536);
let guidRandomTaken = guidRandom.length;

export function setNewGuidBytes(d: Uint8Array): void {
  if (d.length < 0x48) throw new RangeError("a record too short for a GUID");
  keepClosed(d);
  // 16 bytes at a time from one block of random bytes (one getRandomValues call for many GUIDs): the bytes are the
  // ones 16 single calls would draw, in the same order
  if (guidRandomTaken + 16 > guidRandom.length) {
    crypto.getRandomValues(guidRandom);
    guidRandomTaken = 0;
  }
  const o = guidRandomTaken;
  guidRandomTaken += 16;
  const b = guidRandom;
  b[o + 6] = (b[o + 6] & 0x0f) | 0x40;
  b[o + 8] = (b[o + 8] & 0x3f) | 0x80;
  // the record's group order (swapGuidGroups): 3 2 1 0 5 4 7 6, then 8 to 15 as they are
  d[0x38] = b[o + 3];
  d[0x39] = b[o + 2];
  d[0x3a] = b[o + 1];
  d[0x3b] = b[o];
  d[0x3c] = b[o + 5];
  d[0x3d] = b[o + 4];
  d[0x3e] = b[o + 7];
  d[0x3f] = b[o + 6];
  for (let k = 8; k < 16; k++) d[0x38 + k] = b[o + k];
}

/** Random version-4 GUID in the same string format as Rec.guid. */
export function newGuid(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  return uuidString(b);
}
