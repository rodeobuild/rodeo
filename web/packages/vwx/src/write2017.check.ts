// Checks write2017.ts: the inverse of legacyLate.ts for every type it converts, on made records (no
// client data), and, when OLD_VWX names the public samples, the 2021 drawing written for 2017 and
// compared with the 2017 export record by record (paired by GUID; records without one by their place
// under the paired record before them), the 2017 export read by Rodeo and written back, and the
// written files opened by openVwx. Run from web/:
//   npx tsx packages/vwx/src/write2017.check.ts
//   OLD_VWX=~/Desktop/openvwx-scratch npx tsx packages/vwx/src/write2017.check.ts
// The real-file part reads the 26 MB and 8 MB samples; give Node room: NODE_OPTIONS=--max-old-space-size=8192.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { lateBody, lineTypeBodies, type OlderRecord } from "./legacyLate.ts";
import { bodyFor2017, dashTableOld, headerFor2017, recordsFor2017, writeFor2017, write2017Report, type Write2017Context } from "./write2017.ts";
import { openVwx } from "./index.ts";
import { setU16, setU32, setU64, u16, u32 } from "./bytes.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);
const ctx = (): Write2017Context => ({ report: write2017Report() });

/** A body of `size` bytes filled with a pattern, so a byte out of place shows. */
function patterned(size: number, seed = 0): Uint8Array {
  const b = new Uint8Array(size);
  for (let i = 0; i < size; i++) b[i] = (i * 7 + 3 + seed) & 0xff;
  return b;
}
/** Writes `s` at `at` as a length byte and 8-bit characters, zeroing the slot of `slot` bytes after it. */
function putSlot(b: Uint8Array, at: number, slot: number, s: string): void {
  b.fill(0, at, at + slot);
  b[at] = s.length;
  for (let i = 0; i < s.length; i++) b[at + 1 + i] = s.charCodeAt(i);
}
/** Writes `s` as zero-ended UTF-16 at `at` (2018+ text in a slot), zeroing `slot` bytes. */
function putUtf16(b: Uint8Array, at: number, slot: number, s: string): void {
  b.fill(0, at, at + slot);
  for (let i = 0; i < s.length; i++) setU16(b, at + 2 * i, s.charCodeAt(i));
}
/** The 2017 body of a record (from +0x48) to the 2018+ record it reads as, and back again: must be the body it was. */
function roundTrip(type: number, body17: Uint8Array): Uint8Array | null | undefined {
  const made = lateBody(type, body17);
  if (made === null || made === undefined) return made;
  return bodyFor2017(type, made, ctx());
}

// ---- 1. made bodies: the inverse of lateBody, type by type ----------------------------------------

for (const type of [2, 9, 17, 76, 80, 94, 112, 119, 125]) {
  const b = patterned(90, type);
  check(same(roundTrip(type, b)!, b), `type ${type} goes back as it is`);
}
for (const [type, what] of [
  [3, "rectangle"],
  [5, "polygon"],
  [6, "arc"],
  [10, "text"],
  [11, "group"],
  [21, "polyline"],
  [24, "extrude"],
  [40, "mesh"],
  [84, "solid"],
] as const) {
  const b = patterned(150, type);
  check(same(roundTrip(type, b)!, b), `a ${what} (${type}) loses its material slot and comes back`);
}
{
  // a slotted record's slot is dropped whatever its bytes are: the 2018+ slot is the material, which 2017 lacks
  const b = patterned(120, 9);
  const made = lateBody(3, b)!;
  made.set([1, 2, 3, 4], 0x38);
  check(same(bodyFor2017(3, made, ctx())!, b), "a drawn object's slot comes out whatever it holds");
  check(bodyFor2017(3, new Uint8Array(0x30), ctx()) === null, "a drawn object too short for its slot is dropped");
}
for (const [type, size] of [
  [13, 120],
  [15, 196],
  [34, 272],
  [81, 316],
] as const) {
  const b = patterned(size, type);
  check(same(roundTrip(type, b)!, b), `a type ${type} of ${size} bytes comes back`);
  check(bodyFor2017(type, patterned(size + 8), ctx()) === null, `a type ${type} of another size is dropped`);
}
{
  // layers: the name's slot and the title's slot come back as the slots they were, with the 16 zero bytes before the strings
  const b = patterned(742, 31);
  b.fill(0, 0x78, 0x7c);
  putSlot(b, 0x7c, 52, "Stage Plan");
  putSlot(b, 0x266, 128, "Ground Plan");
  const back = roundTrip(31, b)!;
  check(same(back, b), "a sheet layer's name and title come back in their slots");
  // a 2018+ layer whose name is 60 characters: its 2017 slot keeps 51 of them and says so
  const made = lateBody(31, b)!;
  const nameLen = u32(made, 0x242);
  const long = new Uint8Array(made.length - nameLen + 4 + 120);
  long.set(made.subarray(0, 0x242), 0);
  setU32(long, 0x242, 120);
  for (let i = 0; i < 60; i++) setU16(long, 0x246 + 2 * i, 0x78);
  long.set(made.subarray(0x242 + 4 + nameLen), 0x246 + 120);
  const c = ctx();
  const cutBack = bodyFor2017(31, long, c)!;
  check(cutBack.length === 742 && cutBack[0x7c] === 51 && c.report.notes.some((n) => n.startsWith("a layer's name is cut to 51 characters")), `a longer name is cut to 51 characters and noted (${c.report.notes[0] ?? "no note"})`);
  check(bodyFor2017(31, new Uint8Array(0x30), ctx()) === null, "a layer too short for its fixed part is dropped");
}
{
  // record formats: 2017's 70-byte fields (type, offset, number format at +4, a length byte and the name at +6) as 2018+'s 136 and back
  const b = new Uint8Array(16 + 70 * 2);
  setU16(b, 0, 2);
  setU32(b, 4, 0x61589f60);
  for (const [i, type, offset, format, name] of [
    [0, 2, 0, 0, "Width"],
    [1, 4, 8, 3, "Label"],
  ] as const) {
    const f = 16 + 70 * i;
    setU16(b, f, type);
    setU16(b, f + 2, offset);
    setU16(b, f + 4, format);
    putSlot(b, f + 6, 64, name);
  }
  const made = lateBody(47, b)!;
  check(made.length === 16 + 136 * 2 && u16(made, 16) === 2 && u16(made, 16 + 136 + 6) === 3, "a format of two fields reads as 136-byte fields with the number format at +6");
  const back = bodyFor2017(47, made, ctx())!;
  check(same(back, b), "a format of two fields comes back as it was, its names in their slots");
}
{
  // fonts: 262-byte entries with the id at +2 and the length byte at +4
  const b = new Uint8Array(2 + 518 * 2);
  setU16(b, 0, 2);
  setU16(b, 2 + 2, 42);
  putUtf16(b, 2 + 4, 512, "Arial");
  b[2 + 516] = 1;
  setU16(b, 2 + 518 + 2, 7);
  putUtf16(b, 2 + 518 + 4, 512, "Gill Sans");
  b[2 + 518 + 516] = 1;
  const back = bodyFor2017(74, b, ctx())!;
  check(back.length === 2 + 262 * 2 && u16(back, 4) === 42 && back[6] === 5 && String.fromCharCode(...back.subarray(7, 12)) === "Arial", "two fonts come back as 262-byte entries");
  check(back[2 + 262 + 4] === 9 && String.fromCharCode(...back.subarray(2 + 262 + 5, 2 + 262 + 14)) === "Gill Sans", "the second font's name comes back");
}
{
  // the name table: 68-byte entries (a u32 index, then the length byte and the name in 64 bytes), the count at +0x08
  const names = ["Plan", "__ATS2_Lang", "Stage"];
  const head = new Uint8Array(0x50 + 68 * names.length);
  setU32(head, 0, 1);
  setU32(head, 8, names.length);
  names.forEach((n, k) => {
    setU32(head, 0x50 + 68 * k, 100 + k);
    head[0x50 + 68 * k + 4] = n.length;
    for (let i = 0; i < n.length; i++) head[0x50 + 68 * k + 5 + i] = n.charCodeAt(i);
  });
  const back = roundTrip(55, head)!;
  check(same(back, head), "a 2017 name table of three entries comes back byte for byte");
}
{
  // viewports: 64-byte 8-bit names at +0xdc and +0x11c, the rest after them
  const b = patterned(786, 8);
  putSlot(b, 0xdc, 64, "Plan Viewport");
  putSlot(b, 0x11c, 64, "A");
  check(same(roundTrip(122, b)!, b), "a viewport's two names come back in their 64-byte slots, the rest in place");
  check(bodyFor2017(122, new Uint8Array(0x100), ctx()) === null, "a viewport too short for its names is dropped");
}
{
  // dimensions: 524 bytes; the leader, trailer and third text back in their slots, the 24 bytes and the plan box in place
  const b = patterned(524, 63);
  putSlot(b, 0xe6, 64, "[");
  putSlot(b, 0x126, 64, "] typ.");
  putSlot(b, 0x17e, 64, "");
  const made = lateBody(63, b)!;
  check(made.length === 768 && same(bodyFor2017(63, made, ctx())!, b), "a dimension of 524 bytes comes back");
  check(bodyFor2017(63, patterned(500), ctx()) === null, "a dimension of another size is dropped");
}
{
  // mesh faces: the count's halves at +0x38 and +0x7c, the vertex numbers' block from +0x3c
  const b = patterned(0x78 + 12, 41);
  const made = lateBody(41, b)!;
  check(made.length === b.length + 6 && same(bodyFor2017(41, made, ctx())!, b), "a mesh face comes back");
}
{
  const body = patterned(600, 114);
  const made = lateBody(114, body)!;
  check(made.length === 610 && same(bodyFor2017(114, made, ctx())!, body), "a 3D body loses the ten bytes 2018+ puts at its start");
  const slab = patterned(184, 71);
  const slabMade = lateBody(71, slab)!;
  check(slabMade.length === 190 && same(bodyFor2017(71, slabMade, ctx())!, slab), "a slab comes back without its slot and two zero bytes");
  // the shapes measured in the scenedock pairs (FORMAT §1.3): a component, a style, types 77 and 26, an oval
  const comp21 = new Uint8Array(286);
  comp21[0] = 1;
  check(bodyFor2017(69, comp21, ctx())?.length === 216 && bodyFor2017(69, new Uint8Array(214), ctx()) === undefined, "a component list of 286 bytes is written as 216, another size is kept");
  check(bodyFor2017(102, new Uint8Array(74), ctx())?.length === 78 && bodyFor2017(107, new Uint8Array(450), ctx()) === undefined, "a style list of 74 bytes is written as 78, another size is kept");
  check(bodyFor2017(77, new Uint8Array(164), ctx())?.length === 132 && bodyFor2017(26, new Uint8Array(164), ctx())?.length === 100, "types 77 and 26 are written at their 2017 sizes");
  check(bodyFor2017(4, new Uint8Array(108), ctx())?.length === 104, "an oval of 108 bytes is written as 104");
  // each shape comes back to the 2021 size the reader reads it as
  check(lateBody(69, bodyFor2017(69, comp21, ctx())!)?.length === 286 && lateBody(26, bodyFor2017(26, new Uint8Array(164), ctx())!)?.length === 164, "components and type 26 read back at 2021 sizes");
  check(bodyFor2017(71, patterned(200), ctx()) === null, "a slab of another size is dropped");
}
{
  const def = patterned(258, 16);
  check(same(bodyFor2017(16, lateBody(16, def)!, ctx())!, def), "a symbol definition of 258 bytes comes back");
  const plug = patterned(272, 86);
  check(same(bodyFor2017(86, lateBody(86, plug)!, ctx())!, plug), "a plug-in object of 272 bytes comes back");
}
{
  // line types: 18 bytes in 2017, the dashes in the table; the table is 2 + 324 bytes an entry, and a 24-byte trailer
  const table = new Uint8Array(2 + 324 + 24);
  setU16(table, 0, 1);
  const dashes = patterned(90, 96);
  table.set(dashes, 2);
  putSlot(table, 2 + 260, 64, "Centre");
  const line: OlderRecord = { type: 96, name: 6, body: new Uint8Array([0, 0, 1, 2, 3, 4, 0, 3, 0, 0, 0, 0, 0, 0, 0xf0, 0xbf, 9, 8]) };
  const made = lineTypeBodies([line, { type: 30, name: 0, body: table }], new Map([[6, "Centre"]]))!;
  const body = made.get(line)!;
  check(body.length === 274 && same(bodyFor2017(96, body, ctx())!, line.body), "a line type comes back as its 18 bytes");
  const dash = dashTableOld([{ name: "Centre", body }], ctx());
  check(dash.length === 350 && u16(dash, 0) === 1 && same(dash.subarray(2, 92), dashes) && String.fromCharCode(...dash.subarray(2 + 261, 2 + 267)) === "Centre", "the dash table of that line type: count, the dashes, the name in its slot");
  check(same(dash.subarray(2 + 90, 2 + 260), new Uint8Array(170)), "the table's entry is zero between the dashes and the name");
}
{
  // records: 0x50-byte headers become 0x48 ones with the same GUID, the size a u64, the body as bodyFor2017 gives
  const body = patterned(60, 2);
  const rec = new Uint8Array(0x50 + body.length);
  setU64(rec, 0, BigInt(rec.length));
  rec[0x19] = 2;
  rec.set(patterned(16, 33), 0x38);
  rec.set(body, 0x50);
  const out = recordsFor2017([rec]);
  check(out.length === 1 && out[0].length === 0x48 + body.length && u32(out[0], 0) === out[0].length && same(out[0].subarray(0x38, 0x48), rec.subarray(0x38, 0x48)), "a record comes out with a 0x48-byte header and its GUID");
  check(same(out[0].subarray(0x48), body), "its body is the body");
  const term = new Uint8Array(0x58);
  setU64(term, 0, 0x58n);
  setU64(term, 0x26, 0x1dfa3bc45d0n);
  const t = recordsFor2017([term]);
  check(t.length === 1 && t[0].length === 0x50 && t[0][0x19] === 0, "a terminator is 0x50 bytes: its 0x48 header and a u64");
  check(new DataView(t[0].buffer, t[0].byteOffset).getBigUint64(0x48, true) === 0x1dfa3bc45d0n, "a terminator's u64 body is its owner pointer (+0x26), as 2017 writes it");
  const rep = write2017Report();
  const big = new Uint8Array(0x50 + 0x100);
  setU64(big, 0, BigInt(big.length));
  big[0x19] = 31;
  const none = recordsFor2017([big], rep);
  check(none.length === 0 && rep.dropped.get(31) === 1, "a layer too short to hold its fixed part is dropped and counted");
  const rep2 = write2017Report();
  const kept = new Uint8Array(0x50 + 20);
  setU64(kept, 0, BigInt(kept.length));
  kept[0x19] = 48;
  recordsFor2017([kept], rep2);
  check(rep2.kept.get(48) === 1, "a record type not measured for 2017 is kept and counted");
  const withLine = new Uint8Array(0x50 + 274);
  setU64(withLine, 0, BigInt(withLine.length));
  withLine[0x19] = 96;
  const lineRecs = recordsFor2017([withLine, kept]);
  check(lineRecs.length === 3 && lineRecs[0][0x19] === 96 && lineRecs[1][0x19] === 30 && lineRecs[2][0x19] === 48, "a dash table is made right after the line types");
}
{
  // the container header: 0x94 fixed bytes and the 0x8b8-byte settings block, the stamp "VectorWorks 191"
  const h = new Uint8Array(0xa74);
  h.set(new TextEncoder().encode("VectorWorks 210"), 0x0e);
  setU32(h, 0x94, 0x9e0);
  h[0x36] = 0;
  h[0x37] = 0xd2;
  const out = headerFor2017(h);
  check(out.length === 0x94 + 0x8b8 && new TextDecoder().decode(out.subarray(0x0e, 0x0e + 15)) === "VectorWorks 191", "the 2017 header is 0x94 + 0x8b8 bytes and says VectorWorks 191");
  check(out[0x37] === 0xbf && out[0x36] === 0 && u32(out, 0x94) === 0x8b8 && out[0x90] === 0, "its format is 191 and its settings block is 0x8b8 bytes");
}
{
}

// ---- 2. the real files ----------------------------------------------------------------------------

const OLD = process.env.OLD_VWX;

/** A 0x48-header record stream (u64 sizes) cut into records. */
function cut17(raw: Uint8Array): Uint8Array[] {
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const out: Uint8Array[] = [];
  for (let p = 0; p < raw.length; ) {
    const size = Number(dv.getBigUint64(p, true));
    if (size < 0x48 || p + size > raw.length) throw new Error(`bad record at ${p}`);
    out.push(raw.subarray(p, p + size));
    p += size;
  }
  return out;
}

/** The records of a written or read 2017 file (its records after the header, by the settings block's end). */
function recordsOf2017(file: Uint8Array): Uint8Array[] {
  const settingsLen = (file[0] << 24) | (file[1] << 16) | (file[2] << 8) | file[3];
  const settingsOff = ((file[8] << 24) | (file[9] << 16) | (file[10] << 8) | file[11]) >>> 0;
  return cut17(file.subarray(settingsOff + settingsLen));
}


/** Mesh faces, profile caches, 3D bodies and 124s have no GUID in either year's file (measured on both samples); a reader's made GUID doesn't count. */
const NO_GUID_TYPES = new Set([41, 42, 114, 124]);
const guidOf = (r: Uint8Array): string | null =>
  !NO_GUID_TYPES.has(r[0x19]) && r.subarray(0x38, 0x48).some((b) => b !== 0) ? Buffer.from(r.subarray(0x38, 0x48)).toString("hex") : null;

/**
 * Pairs two record lists: by GUID, and records without one by their place: the k-th of its type
 * after the same paired record (or the start of the list) in both lists. Returns the pairs and the
 * unpaired records of each side.
 */
function pairRecords(a: Uint8Array[], b: Uint8Array[]): { pairs: [Uint8Array, Uint8Array][]; onlyA: Uint8Array[]; onlyB: Uint8Array[] } {
  const byGuidB = new Map<string, Uint8Array>();
  for (const r of b) {
    const g = guidOf(r);
    if (g && !byGuidB.has(g)) byGuidB.set(g, r);
  }
  const pairs: [Uint8Array, Uint8Array][] = [];
  const usedB = new Set<Uint8Array>();
  const onlyA: Uint8Array[] = [];
  // the records without a GUID, by the GUID record before them, in each list
  const under = (rs: Uint8Array[]) => {
    const m = new Map<string, Uint8Array[]>();
    let parent = "start";
    for (const r of rs) {
      const g = guidOf(r);
      if (g) parent = g;
      else {
        const list = m.get(parent) ?? [];
        list.push(r);
        m.set(parent, list);
      }
    }
    return m;
  };
  for (const r of a) {
    const g = guidOf(r);
    if (!g) continue;
    const other = byGuidB.get(g);
    if (other) {
      pairs.push([r, other]);
      usedB.add(other);
    } else onlyA.push(r);
  }
  const underA = under(a);
  const underB = under(b);
  for (const [parent, listA] of underA) {
    const listB = underB.get(parent) ?? [];
    listA.forEach((r, k) => {
      if (k < listB.length) {
        pairs.push([r, listB[k]]);
        usedB.add(listB[k]);
      } else onlyA.push(r);
    });
  }
  const onlyB: Uint8Array[] = b.filter((r) => !usedB.has(r));
  return { pairs, onlyA, onlyB };
}

/** The first offsets where two bodies differ, as a short label. */
function firstDiff(a: Uint8Array, b: Uint8Array): string {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return `+0x${i.toString(16)}`;
  return a.length === b.length ? "" : `length ${a.length} vs ${b.length}`;
}

/** The per-type table: identical, differing (with the first differing offset), and only in one file. */
function tabulate(label: string, written: Uint8Array[], reference: Uint8Array[], headOut: number, headRef: number): { identical: number; total: number } {
  const { pairs, onlyA, onlyB } = pairRecords(written, reference);
  type Row = { pairs: number; identical: number; differing: Map<string, number>; onlyWritten: number; onlyRef: number; headerSame: number };
  const rows = new Map<number, Row>();
  const row = (t: number): Row => {
    let r = rows.get(t);
    if (!r) rows.set(t, (r = { pairs: 0, identical: 0, differing: new Map(), onlyWritten: 0, onlyRef: 0, headerSame: 0 }));
    return r;
  };
  // the header words that are session pointers (size, next mark, aux list, owner) and the 10 bytes copied across before the GUID: not compared
  const isSession = (i: number) => i < 8 || (i >= 8 && i < 0x18) || (i >= 0x26 && i < 0x38);
  for (const [x, y] of pairs) {
    const r = row(x[0x19]);
    r.pairs++;
    const bx = x.subarray(headOut), by = y.subarray(headRef);
    if (same(bx, by)) r.identical++;
    else {
      const key = firstDiff(bx, by);
      r.differing.set(key, (r.differing.get(key) ?? 0) + 1);
    }
    let headerOk = true;
    for (let i = 0; i < headOut && i < headRef; i++) if (!isSession(i) && x[i] !== y[i]) headerOk = false;
    if (headerOk) r.headerSame++;
  }
  for (const r of onlyA) row(r[0x19]).onlyWritten++;
  for (const r of onlyB) row(r[0x19]).onlyRef++;
  let identical = 0, total = 0;
  console.log(`\n${label}: written ${written.length} records, reference ${reference.length}, paired ${pairs.length}`);
  console.log("type   paired  body-identical  header-same(not pointers)  differing(first offset)  only-written  only-reference");
  for (const t of [...rows.keys()].sort((p, q) => p - q)) {
    const r = rows.get(t)!;
    identical += r.identical;
    total += r.pairs;
    const diffs = [...r.differing].sort((p, q) => q[1] - p[1]).slice(0, 3).map(([k, n]) => `${k}x${n}`).join(" ");
    console.log(`${String(t).padStart(4)}  ${String(r.pairs).padStart(6)}  ${String(r.identical).padStart(14)}  ${String(r.headerSame).padStart(24)}  ${(diffs || "-").padEnd(24)}  ${String(r.onlyWritten).padStart(12)}  ${String(r.onlyRef).padStart(14)}`);
  }
  return { identical, total };
}

/** Opens written bytes and the reference, and compares the objects: count per kind, layer and class names. */
function sameObjects(bytes: Uint8Array, reference: Uint8Array, label: string): void {
  const a = openVwx(bytes, "written.vwx").doc;
  const b = openVwx(reference, "reference.vwx").doc;
  const sig = (d: typeof a) => {
    const kinds = new Map<string, number>();
    for (const l of d.layers()) for (const o of d.objects(l.id)) kinds.set(String((o as { kind?: string }).kind ?? "?"), (kinds.get(String((o as { kind?: string }).kind ?? "?")) ?? 0) + 1);
    return JSON.stringify({ layers: d.layers().map((l) => l.name), classes: d.classes().map((c) => c.name), kinds: [...kinds].sort() });
  };
  check(sig(a) === sig(b), `${label} opens with the same layers, classes and objects per kind (${sig(a).length} bytes of summary)`);
  if (sig(a) !== sig(b)) {
    const ka = JSON.parse(sig(a)).kinds as [string, number][], kb = JSON.parse(sig(b)).kinds as [string, number][];
    const la = JSON.parse(sig(a)), lb = JSON.parse(sig(b));
    console.log(`     kinds written ${JSON.stringify(ka)}\n     kinds 2021    ${JSON.stringify(kb)}`);
    console.log(`     layers same ${JSON.stringify(la.layers) === JSON.stringify(lb.layers)}, classes same ${JSON.stringify(la.classes) === JSON.stringify(lb.classes)}`);
  }
}

if (!OLD) {
  console.log("skip  the real-file checks: OLD_VWX is not set (the 2017 and 2021 exports of one drawing are the ground truth)");
} else {
  const root = OLD.replace(/^~(?=$|\/)/, os.homedir());
  const f17 = path.join(root, "public-vwx/old/scenedock-2017/base-sheet-2017.vwx");
  const f21 = path.join(root, "public-vwx/old/scenedock-2021/base-sheet-2021.vwx");
  const bytes17 = new Uint8Array(fs.readFileSync(f17));
  const bytes21 = new Uint8Array(fs.readFileSync(f21));
  const ref17 = recordsOf2017(bytes17);

  // 1. the 2021 drawing written for 2017, against the 2017 export
  const w21 = writeFor2017(bytes21);
  console.log(`\nwritten from 2021: ${w21.bytes.length} bytes; notes:\n  ${w21.notes.join("\n  ") || "none"}`);
  const written = recordsOf2017(w21.bytes);
  const t1 = tabulate("1. 2021 drawing written for 2017 against the 2017 export", written, ref17, 0x48, 0x48);
  check(t1.total > 0 && t1.identical / t1.total > 0.5, `1. most paired records come out byte for byte (${t1.identical} of ${t1.total})`);

  // 2. the 2017 export read by Rodeo, written back for 2017, against the same export
  const w17 = writeFor2017(bytes17);
  const back = recordsOf2017(w17.bytes);
  console.log(`\nround trip notes:\n  ${w17.notes.join("\n  ") || "none"}`);
  const t2 = tabulate("2. 2017 export read by Rodeo, written back for 2017, against the export", back, ref17, 0x48, 0x48);
  check(t2.total > 0, `2. the round trip pairs records with the export (${t2.total})`);

  // 3. the written files open in Rodeo with the same objects as the 2021 drawing
  sameObjects(w21.bytes, bytes21, "3. the 2021 drawing written for 2017");
  // the round trip is compared with Rodeo's own reading of the 2017 export (2021's has 50 more groups: the 2017 export holds fewer)
  sameObjects(w17.bytes, bytes17, "3. the round trip (against the 2017 export as Rodeo reads it)");
}

console.log(failures ? `\n${failures} failed` : "\nall write2017 checks pass");
process.exit(failures ? 1 : 0);
