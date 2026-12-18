// Readers that measure a few .vwx record fields the ledger (docs/formats/vwx.md, vwx-objects.md)
// is still working out. They read the fields as the public rosetta files show them and return
// the raw values, so a check can compare them across files; nothing here changes a drawing.
// Each takes a record's bytes with its 0x50-byte header (`Rec.data`).

import { NO_WASM } from "@rodeo.build/format";
import { f32, f64, u16, u32 } from "./bytes.ts";
import { wasm } from "./wasm.ts";

const TDMD = "TDMD";
const NDCD = "NDCD";

/** the four ASCII characters at `at`, or "" when they run past the end */
function tagAt(d: Uint8Array, at: number): string {
  if (at + 4 > d.length) return "";
  return String.fromCharCode(d[at], d[at + 1], d[at + 2], d[at + 3]);
}

/** A colour table (the TDMD/NDCD root aux record, type 76) read section by section. */
export interface ColourTable {
  /** the number of colour slots every per-colour section is sized to (section 2's count) */
  slots: number;
  /** section 1: the colours in use (u32) */
  inUse: number;
  /** section 9: the bytes of the name pool in use (u32) */
  poolUsed: number;
  /** section 10: the name pool's allocated bytes */
  poolBytes: number;
  /** section 6: one byte per slot */
  flag(slot: number): number;
  /** sections 2 to 5: C, M, Y and K as float32 (0 to 1) */
  cmyk(slot: number): [number, number, number, number];
  /** section 7: the byte offset of the slot's name in the pool (0 when none) */
  nameOffset(slot: number): number;
  /** section 8: the byte length of the slot's name, its 2-byte terminator included (0 for a free slot, 2 for an unnamed one) */
  nameBytes(slot: number): number;
  /** the slot's name without its terminator, read from the pool as UTF-16LE */
  name(slot: number): string;
}

/** The colour table in a TDMD/NDCD root record, or null when `d` is not one. */
export function colourTable(d: Uint8Array): ColourTable | null {
  if (tagAt(d, 0x50) !== TDMD || tagAt(d, 0x56) !== NDCD || d.length < 0x60) return null;
  const sections = new Map<number, { type: number; count: number; at: number }>();
  const dir = u16(d, 0x5a);
  for (let i = 0; i < dir; i++) {
    const at = 0x60 + u32(d, 0x60 + 6 * i + 2);
    if (at + 6 > d.length) return null;
    sections.set(u16(d, 0x60 + 6 * i), { type: u16(d, at), count: u32(d, at + 2), at: at + 6 });
  }
  const sec = (id: number): { type: number; count: number; at: number } | null => sections.get(id) ?? null;
  const s2 = sec(2), s1 = sec(1), s7 = sec(7), s8 = sec(8), s9 = sec(9), s10 = sec(10), s6 = sec(6);
  if (!s1 || !s2 || !s6 || !s7 || !s8 || !s9 || !s10 || !sec(3) || !sec(4) || !sec(5)) return null;
  const slots = s2.count;
  const at = (s: { at: number }, slot: number, size: number): number => s.at + size * slot;
  return {
    slots,
    inUse: u32(d, s1.at),
    poolUsed: u32(d, s9.at),
    poolBytes: s10.count,
    flag: (slot) => d[at(s6, slot, 1)],
    cmyk: (slot) => [2, 3, 4, 5].map((id) => f32(d, at(sec(id)!, slot, 4))) as [number, number, number, number],
    nameOffset: (slot) => u32(d, at(s7, slot, 4)),
    nameBytes: (slot) => u32(d, at(s8, slot, 4)),
    name: (slot) => {
      const len = u32(d, at(s8, slot, 4));
      const off = u32(d, at(s7, slot, 4));
      let out = "";
      for (let k = 0; k + 1 < len; k += 2) {
        const c = u16(d, s10.at + off + k);
        if (c === 0) break;
        out += String.fromCharCode(c);
      }
      return out;
    },
  };
}

/** One entry of the font list (type 74). */
export interface FontEntry {
  /** the font's id (u16 at +2 of the entry) */
  id: number;
  /** its name, UTF-16LE up to the first 0 character */
  name: string;
  /** the entry's u16 at +514 (zero in the public files, except one stale copy) */
  tail16: number;
  /** the entry's u8 at +516 (1 in every public entry) */
  flag8: number;
  /** the entry's last byte, at +517 */
  last8: number;
}

/** The font list's entries (518 bytes each from +0x52, after a u16 count at +0x50). */
export function fontEntries(d: Uint8Array): FontEntry[] {
  const out = wasm.call(1371, [d]);
  return out === NO_WASM ? fontEntriesTs(d) : (out as FontEntry[]);
}

export function fontEntriesTs(d: Uint8Array): FontEntry[] {
  const out: FontEntry[] = [];
  const n = u16(d, 0x50);
  for (let i = 0; i < n; i++) {
    const p = 0x52 + 518 * i;
    if (p + 518 > d.length) break;
    let name = "";
    for (let q = p + 4; q + 1 < p + 514; q += 2) {
      const c = u16(d, q);
      if (c === 0) break;
      name += String.fromCharCode(c);
    }
    out.push({ id: u16(d, p + 2), name, tail16: u16(d, p + 514), flag8: d[p + 516], last8: d[p + 517] });
  }
  return out;
}

/**
 * The four angle fields of a sweep (type 34, 356 bytes). Measured on the public rosetta sweeps:
 * `at140` is the pitch (4.25 in the case titled "Sweep of 287.5 degrees with pitch 4.25"), `at148`
 * the segment angle, `at150` the start angle (12.5, the case's first BeginSweep argument) and `at158`
 * the arc. The order follows the case's arguments (start, arc, segment, pitch) and its title.
 */
export interface SweepAngles {
  at140: number;
  at148: number;
  at150: number;
  at158: number;
}

export function sweepAngles(d: Uint8Array): SweepAngles {
  const out = wasm.call(1370, [d]);
  return out === NO_WASM ? sweepAnglesTs(d) : (out as SweepAngles);
}

export function sweepAnglesTs(d: Uint8Array): SweepAngles {
  return { at140: f64(d, 0x140), at148: f64(d, 0x148), at150: f64(d, 0x150), at158: f64(d, 0x158) };
}

/**
 * The mesh's vertex words and saved words (type 40). Vertex i is 28 bytes from +0xd4 (x, y, z as
 * f64 and a u32 at +24 of the vertex); `words` holds those u32s. `at8c` and `at94` are the two u64s
 * at +0x8c and +0x94: in the public meshes the first has high dword 5, the second 0x6000 in its high
 * dword, the look of run-time heap addresses.
 */
export interface MeshWords {
  count: number;
  words: number[];
  at8c: bigint;
  at94: bigint;
}

export function meshWords(d: Uint8Array): MeshWords {
  const p = wasm.call(1372, [d]);
  if (p === NO_WASM) return meshWordsTs(d);
  const parts = p as { count: number; words: number[]; lo8c: number; hi8c: number; lo94: number; hi94: number };
  return {
    count: parts.count,
    words: parts.words,
    at8c: (BigInt(parts.hi8c) << 32n) | BigInt(parts.lo8c),
    at94: (BigInt(parts.hi94) << 32n) | BigInt(parts.lo94),
  };
}

export function meshWordsTs(d: Uint8Array): MeshWords {
  const count = u32(d, 0xd0);
  const words: number[] = [];
  for (let i = 0; i < count && 0xd4 + 28 * i + 28 <= d.length; i++) words.push(u32(d, 0xd4 + 28 * i + 24));
  const big = (p: number): bigint => (BigInt(u32(d, p + 4)) << 32n) | BigInt(u32(d, p));
  return { count, words, at8c: big(0x8c), at94: big(0x94) };
}
