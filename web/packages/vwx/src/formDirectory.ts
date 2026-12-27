// Record 33, the drawing's directory of named records: a u32 count at +0x50, then an entry of 12 bytes for every name index
// from 0 to count - 1, the saved address of the record that has the index (the owner its attached records and members carry)
// and a u32. A class, layer, symbol, format or style is found by its index, so this is where an object's class number leads.
//
// All 370 files here that Vectorworks 2020 to 2027 saved keep to it: as many entries as the count says, the count past every
// index in use, an address for each of the 19,555 indices in use, and no index on two records. Until December 2026 Rodeo wrote
// the count and entries of its blank whatever a drawing had since been given, and before 2026-12-05 no record 33 at all.

import { setU32, setU64, u16, u32, u64 } from "./bytes.ts";
import { typeOf } from "./formTree.ts";

const DIRECTORY = 33;
const COUNT = 0x50;
const ENTRIES = 0x54;
const ENTRY = 12;
const NAME = 0x1a;
const OWNER = 0x26;

/** A record's name index and the address its children know it by, 0 when it has none. */
export type Named = ReadonlyMap<number, { readonly type: number; readonly address: bigint }>;

/** Lines, shapes, texts, pictures, symbols and loci: a few of Vectorworks' own are entered under another address than their attached records'. */
const LOOSE: ReadonlySet<number> = new Set([2, 3, 4, 9, 10, 14, 15, 17, 56]);
const known = (n: { type: number; address: bigint }): boolean => n.address !== 0n && !LOOSE.has(n.type);

/** What is wrong with a drawing's directory, as sentences. */
export function directoryFaults(d: Uint8Array, named: Named): string[] {
  const count = u32(d, COUNT);
  if (d.length !== ENTRIES + ENTRY * count) return [`the directory of names says ${count} entries and has ${(d.length - ENTRIES) / ENTRY}`];
  const out: string[] = [];
  const at = (i: number): bigint => u64(d, ENTRIES + ENTRY * i);
  const past = [...named.keys()].filter((i) => i >= count);
  if (past.length) out.push(`the directory of names ends at ${count - 1} and ${past.length} names are past it`);
  const none = [...named.keys()].filter((i) => i < count && at(i) === 0n);
  if (none.length) out.push(`${none.length} names have no address in the directory`);
  const wrong = [...named].filter(([i, n]) => i < count && at(i) !== 0n && known(n) && at(i) !== n.address);
  if (wrong.length) out.push(`${wrong.length} names have another record's address in the directory`);
  return out;
}

/** An empty directory: the numbers of its entries, by index, and no addresses yet. */
export function emptyDirectory(like: Uint8Array, numbers: ReadonlyMap<number, number>): Uint8Array {
  const count = Math.max(0, ...numbers.keys()) + 1;
  const d = new Uint8Array(ENTRIES + ENTRY * count);
  d.set(like.subarray(0, COUNT));
  setU64(d, 0, BigInt(d.length));
  setU32(d, COUNT, count);
  for (const [i, n] of numbers) setU32(d, ENTRIES + ENTRY * i + 8, n);
  return d;
}

/** The number in each entry of a directory. */
export function directoryNumbers(d: Uint8Array): Map<number, number> {
  const out = new Map<number, number>();
  const count = Math.min(u32(d, COUNT), Math.floor((d.length - ENTRIES) / ENTRY));
  for (let i = 0; i < count; i++) out.set(i, u32(d, ENTRIES + ENTRY * i + 8));
  return out;
}

/** `records` with a directory that has every name in it; the same array when it has already. */
export function writeDirectory(records: Uint8Array[], named: Named): Uint8Array[] {
  const where = records.findIndex((d) => typeOf(d) === DIRECTORY);
  if (where < 0 || directoryFaults(records[where], named).length === 0) return records;
  const old = records[where];
  const had = Math.floor((old.length - ENTRIES) / ENTRY);
  const count = Math.max(had, ...[...named.keys()].map((i) => i + 1));
  const d = new Uint8Array(ENTRIES + ENTRY * count);
  d.set(old.subarray(0, ENTRIES + ENTRY * had));
  setU64(d, 0, BigInt(d.length));
  setU32(d, COUNT, count);
  // an address for a record nothing hangs from: one no other has
  let top = 0n;
  for (const r of records) {
    const o = u64(r, OWNER);
    if (o > top) top = o;
  }
  for (let i = 0; i < had; i++) {
    const o = u64(old, ENTRIES + ENTRY * i);
    if (o > top) top = o;
  }
  top = (top / 0x20n) * 0x20n;
  const taken = new Set([...named.values()].map((n) => n.address));
  for (const [i, n] of named) {
    const at = ENTRIES + ENTRY * i;
    const now = u64(d, at);
    if (now !== 0n && !(known(n) && now !== n.address)) continue;
    let address = n.address;
    if (address === 0n) {
      do top += 0x20n;
      while (taken.has(top));
      address = top;
      taken.add(address);
    }
    setU64(d, at, address);
  }
  const out = [...records];
  out[where] = d;
  return out;
}

export const nameOf = (d: Uint8Array): number => u16(d, NAME);
