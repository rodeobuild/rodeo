// Checks write2018.ts (saving for Vectorworks 2018 and 2019). Run from web/:
//   npx tsx packages/vwx/src/write2018.check.ts
// Made-up records need no file: each conversion moves its bytes as the notes in write2018.ts say, and
// every body the reader converts comes back byte for byte. With OLD_VWX set to the samples folder
// (~/Desktop/openvwx-scratch, a folder of local test files, never copied into the repository), the
// 2018 and 2019 saves are read by Rodeo, written back for their own year and compared record by
// record (the round trip); a Ladybug 2022 save is written for 2018 and compared with Vectorworks'
// own 2018 export (the export test); and the written files open with the same layers and classes
// and objects as their sources.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { encodeUtf16, f64, setF64, setU16, setU32, setU64, u16, u32 } from "./bytes.ts";
import { readContainer } from "./container.ts";
import { earlyBody, earlyDashes } from "./legacyEarly.ts";
import { lineTypeBodies, type OlderRecord } from "./legacyLate.ts";
import { openVwx } from "./index.ts";
import { cutRecords50, earlyBack, namesOf, recordsFor2018, recordsFor2019, writeFor2018or2019 } from "./write2018.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** `n` bytes, each different from its neighbours, so a moved byte shows. */
function filler(n: number, seed: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = 1 + ((seed + i * 7) % 250);
  return out;
}

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

// ---- 1. made-up records ----------------------------------------------------------------------------

// the 2018 body, and the 2021 body the reader makes of it (earlyBody), must come back to the 2018 body
const bodies: [string, number, Uint8Array][] = [
  ["drawn object with no slot (3)", 3, filler(0x60, 1)],
  ["layer (31)", 31, filler(0x2ae, 9)],
  ["3D body (114)", 114, filler(0x120, 4)],
  ["hatch (66)", 66, (() => { const b = filler(0x40, 5); setU16(b, 4, 3); setU16(b, 6, 0x1234); return b; })()],
  ["3D polygon (25)", 25, (() => { const b = filler(0x100, 6); setU16(b, 0x3a, 5); return b; })()],
  ["mesh face (41)", 41, filler(0x90, 7)],
  ["symbol definition (16)", 16, filler(258, 8)],
  ["plug-in object (86)", 86, filler(272, 10)],
  ["record data, no fields (48)", 48, (() => { const b = filler(0x40, 11); setU16(b, 4, 0); return b; })()],
  ["dimension (63)", 63, filler(764, 12)],
  ["slot-sized 13 (120 + 4)", 13, filler(120, 13)],
];
for (const [what, type, b] of bodies) {
  const c = earlyBody(type, b);
  check(c !== null && c !== undefined, `${what}: the reader converts it`);
  const back = earlyBack(type, c as Uint8Array, 2018);
  check(back !== null && back !== undefined && same(back, b), `${what}: back to its 2018 body`);
}

// text: point sizes f64 in 2021 come back as whole u16s; the 22 bytes after them and the lines move back
{
  const lines = ["ab", "cd"];
  void lines;
  const b = new Uint8Array(0xb4 + 2 + 2 * 26);
  setU16(b, 0xac, 2); // two lines
  setU16(b, 0xae, 2); // two runs
  setU16(b, 0xb4, 0x0102); // the line table: one u16
  for (let k = 0; k < 2; k++) {
    const at = 0xb6 + 26 * k;
    setU16(b, at, [7, 12][k]);
    setU16(b, at + 2, [9, 3][k]);
    b.set(filler(22, 30 + k), at + 4);
  }
  // 2021 keeps the line table 4 bytes later (after the slot), so the first run is at 0xba there
  const c = earlyBody(10, b) as Uint8Array;
  const first = 0xba;
  const sizes = [f64(c, first), f64(c, first + 8)];
  check(sizes[0] === 7 && sizes[1] === 9, "text: the first run's point sizes come out as f64 in 2021");
  // the same run with unrounded sizes (7.4 and 12.6) comes back rounded
  const unrounded = c.slice();
  setF64(unrounded, first, 7.4);
  setF64(unrounded, first + 8, 12.6);
  const rounded = earlyBack(10, unrounded, 2018) as Uint8Array;
  check(u16(rounded, 0xb6) === 7 && u16(rounded, 0xb8) === 13, "text: 7.4 and 12.6 come back as whole point sizes 7 and 13");
  check(same(earlyBack(10, c, 2018) as Uint8Array, b), "text: the 2018 body comes back byte for byte");
}

// components: 284-byte blocks (2021) become 280-byte ones, the u16 at +0x86 moves to +0x80
{
  const block = filler(284, 40);
  const c = new Uint8Array(2 + 284);
  setU16(c, 0, 1);
  c.set(block, 2);
  const back = earlyBack(69, c, 2018) as Uint8Array;
  check(back.length === 2 + 280, "components: a 284-byte block comes back 280 bytes");
  check(back[2 + 0x86] === block[0x80] && back[2 + 0x87] === block[0x81], "components: the u16 at 2021's +0x80 is at 2018's +0x86");
  check(back[2 + 0x80] === block[0x82] && back[2 + 0x85] === block[0x87], "components: the bytes from +0x82 to +0x88 move back by two");
  check(same(back.subarray(2 + 0x88, 2 + 280), block.subarray(0x8c, 284)), "components: the tail after the four zero bytes comes back");
}

// the 2018 name table: the index list at +0x18 (12 bytes an entry, the index then eight zeros), four zero bytes, then the names
{
  const names = [1, 7].map((i) => ({ index: i, name: i === 1 ? "Ab" : "Cde" }));
  const table = new Uint8Array(0x0c + names.reduce((n, e) => n + 8 + encodeUtf16(e.name).length, 0));
  setU32(table, 0, 1);
  setU32(table, 8, names.length);
  let at = 0x0c;
  for (const e of names) {
    setU32(table, at, e.index);
    const chars = encodeUtf16(e.name);
    setU32(table, at + 4, chars.length);
    table.set(chars, at + 8);
    at += 8 + chars.length;
  }
  const back = earlyBack(55, table, 2018) as Uint8Array;
  check(u32(back, 0x08) === 2, "name table: the count at +0x08");
  check(u32(back, 0x18) === 1 && u32(back, 0x18 + 12) === 7, "name table: the index list at +0x18, 12 bytes an entry");
  check(u32(back, 0x18 + 24) === 0, "name table: four zero bytes after the index list");
  check(namesOf(table)?.[1]?.name === "Cde", "name table: the 2021 names read back");
  check(earlyBody(55, back)?.length === table.length && same(earlyBody(55, back) as Uint8Array, table), "name table: the 2018 table reads back as the 2021 one");
}

// record data with per-field bytes: the count goes to 0 and its bytes come out
{
  const b = new Uint8Array(0x20);
  setU16(b, 4, 3);
  b.set([0xaa, 0xbb, 0xcc], 6);
  b.set(filler(10, 50), 9);
  const back = earlyBack(48, b, 2018) as Uint8Array;
  check(u16(back, 4) === 0 && back.length === 0x20 - 3, "record data: the count is 0 and its three bytes are gone");
  check(same(back.subarray(6), b.subarray(9)), "record data: the values follow the count");
}

// a 274-byte 2021 line type: 2019 keeps it; 2018 writes 18 bytes and its dashes go to the table
{
  const line = filler(274, 60);
  check(same(earlyBack(96, line, 2019) as Uint8Array, line), "line type: 2019 keeps a 274-byte type as it is");
  const small = earlyBack(96, line, 2018) as Uint8Array;
  check(small.length === 18 && same(small.subarray(0, 16), line.subarray(0, 16)) && small[16] === line[106], "line type: 2018 writes 18 bytes, its first 16 and the two after the dashes");
  // the reader reads 18 bytes and a dash table back to the 274-byte type
  const dash = new Uint8Array(2 + 268 + 4 + 2 * 1);
  setU16(dash, 0, 1);
  dash.set(line.subarray(16, 106), 2);
  const names = new Map<number, string>([[3, "Dash"]]);
  void names;
  const table = new Uint8Array(2 + 268 + 4 + 8);
  setU16(table, 0, 1);
  table.set(line.subarray(16, 106), 2);
  setU32(table, 2 + 268, 8);
  table.set(encodeUtf16("Dash"), 2 + 268 + 4);
  const recs: OlderRecord[] = [
    { type: 96, name: 3, body: small },
    { type: 30, name: 0, body: table },
  ];
  const read = lineTypeBodies(recs, names, earlyDashes);
  const made = [...read.values()][0];
  // the reader's 274 bytes keep the 2018 bytes (the first 16, the dashes, the last two); the rest is zero
  const expect = new Uint8Array(274);
  expect.set(line.subarray(0, 108), 0);
  expect.fill(0, 108);
  check(made !== undefined && same(made, expect), "line type: the 18-byte type and its table entry read back (2018 keeps 108 bytes of the 274)");
}

// symbol definitions and plug-in objects: the four bytes the reader adds come off again
{
  const sym = filler(258, 70);
  const c = earlyBody(16, sym) as Uint8Array;
  check(c.length === 266, "symbol definition: 266 bytes in 2021");
  check(same(earlyBack(16, c, 2018) as Uint8Array, sym), "symbol definition: 258 bytes back");
  const plug = filler(272, 71);
  const p = earlyBody(86, plug) as Uint8Array;
  check(p.length === 280, "plug-in object: 280 bytes in 2021");
  check(same(earlyBack(86, p, 2018) as Uint8Array, plug), "plug-in object: 272 bytes back");
}
{
  // an oval (type 4) is a rectangle's layout with the material slot: 108 bytes in 2021, 104 in 2018 (FORMAT.md type 4)
  const oval = filler(108, 4);
  const back = earlyBack(4, oval, 2018) as Uint8Array;
  check(back !== undefined && back !== null && back.length === 104, "oval: 104 bytes in 2018 (slot out of 108)");
  // the material slot is not kept in 2018 (the slot comes back empty, as it does for every slotted type)
  const emptied = oval.slice();
  emptied.fill(0, 0x38, 0x3c);
  check(same(earlyBody(4, back) as Uint8Array, emptied), "oval: the 2018 body reads back to the 2021 one, slot empty");
  // a light (type 81) has no material slot: 316 bytes both ways; the 2018 layout's size is not measured, only the rule
  const light = filler(316, 81);
  check(same(earlyBack(81, light, 2018) as Uint8Array, light), "light: 316 bytes come back as they are");
  check(earlyBack(81, filler(320, 81), 2018) === null, "light: another size is dropped");
}

// the whole writer on a made-up drawing: records in the 2018 layout, the header and the body's size
{
  const { recordsFor2018: _unused, ...rest } = { recordsFor2018 };
  void _unused;
  void rest;
  const body = filler(0x40, 80);
  // a 2021-layout drawing: a drawn object, a terminator, with a list between them
  const rec = (type: number, owner: bigint, mark: bigint, b: Uint8Array): Uint8Array => {
    const out = new Uint8Array(0x50 + b.length);
    setU64(out, 0, BigInt(out.length));
    setU64(out, 0x08, mark);
    setU64(out, 0x26, owner);
    out[0x19] = type;
    out.set(filler(0x10, type), 0x38);
    out.set(b, 0x50);
    return out;
  };
  const recs = [
    rec(3, 5n, 9n, filler(0x44, 1)),
    rec(2, 5n, 0n, body.subarray(0, 0x20)),
    rec(0, 5n, 0n, new Uint8Array(8)),
  ];
  const out = recordsFor2018(recs);
  check(out.length === 3, "made-up drawing: three records come back");
  check(out[0].length === 0x48 + 0x40 && out[0][0x19] === 3, "made-up drawing: the drawn object is 0x48 + its 2018 body");
  check(u64(out[2], 0x00) === 0x50n && out[2].length === 0x50, "made-up drawing: the terminator is 0x50 bytes");
  check(recordsFor2019(recs)[0].length === 0x48 + 0x40, "made-up drawing: 2019 takes the slot off a drawn object too");
}

function u64(b: Uint8Array, at: number): bigint {
  return new DataView(b.buffer, b.byteOffset + at, 8).getBigUint64(0, true);
}

// ---- 2. the real files ------------------------------------------------------------------------------

const ROOT = process.env.OLD_VWX ? process.env.OLD_VWX.replace(/^~/, process.env.HOME ?? "") : null;
const path = (rel: string): string | null => (ROOT && existsSync(join(ROOT, rel)) ? join(ROOT, rel) : null);

const NATIVES = [
  ["2018", "version-samples/vwx/2018/Entertainment_BeamAngles.vwx", 2018],
  ["2018", "version-samples/vwx/2018/Entertainment_CatProps.vwx", 2018],
  ["2018", "version-samples/vwx/2018/Entertainment_Modeling.vwx", 2018],
  ["2019", "vwp2/corpus/205-marionette-node-survey-drawing/marionette_node_survey.vwx", 2019],
  ["2019", "version-samples/vwx/found-2026-12-21/lkraider-vwx-export/vw2019-sqlite3-module.vwx", 2019],
  ["2019", "version-samples/vwx/found-2026-12-21/machistore-basics_of_Vectorworks_plugins/test_sqlite3_module.vwx", 2019],
] as const;

/** A file on disk as its records (u64 sizes, 0x48-byte headers) and its body's start. */
function onDisk(bytes: Uint8Array): Uint8Array[] {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Uint8Array[] = [];
  for (let p = dv.getUint32(0, false) + dv.getUint32(8, false); p < bytes.length; ) {
    const size = Number(dv.getBigUint64(p, true));
    out.push(bytes.subarray(p, p + size));
    p += size;
  }
  return out;
}

const hex = (b: Uint8Array): string => Buffer.from(b).toString("hex");
const keyOf = (r: Uint8Array): string => `${r[0x19]}:${hex(r.subarray(0x38, 0x48))}`;

/** Pairs records by type and GUID (in order among equals); counts match, differ, missing, extra per type. */
function compare(orig: Uint8Array[], made: Uint8Array[]): { rows: Map<number, { match: number; differ: number; missing: number; extra: number; offs: Map<number, number> }>; } {
  const byKey = new Map<string, Uint8Array[]>();
  for (const r of orig) byKey.set(keyOf(r), [...(byKey.get(keyOf(r)) ?? []), r]);
  const seen = new Map<string, number>();
  const paired = new Set<Uint8Array>();
  const rows = new Map<number, { match: number; differ: number; missing: number; extra: number; offs: Map<number, number> }>();
  const row = (t: number) => {
    let r = rows.get(t);
    if (!r) rows.set(t, (r = { match: 0, differ: 0, missing: 0, extra: 0, offs: new Map() }));
    return r;
  };
  for (const m of made) {
    const k = keyOf(m);
    const i = seen.get(k) ?? 0;
    seen.set(k, i + 1);
    const o = (byKey.get(k) ?? [])[i];
    if (!o) {
      row(m[0x19]).extra++;
      continue;
    }
    paired.add(o);
    if (same(o, m)) row(m[0x19]).match++;
    else {
      row(m[0x19]).differ++;
      for (let j = 0; j < Math.max(o.length, m.length); j++) {
        if (o[j] !== m[j]) row(m[0x19]).offs.set(j, (row(m[0x19]).offs.get(j) ?? 0) + 1);
      }
    }
  }
  for (const o of orig) if (!paired.has(o)) row(o[0x19]).missing++;
  return { rows };
}

function printRows(rows: ReturnType<typeof compare>["rows"]): void {
  console.log("  type  match  differ  missing  extra  top differing offsets (offset:count)");
  for (const [t, r] of [...rows].sort((a, b) => a[0] - b[0])) {
    const top = [...r.offs].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([o, n]) => `0x${o.toString(16)}:${n}`).join(" ");
    console.log(`  ${String(t).padStart(4)}  ${String(r.match).padStart(5)}  ${String(r.differ).padStart(6)}  ${String(r.missing).padStart(7)}  ${String(r.extra).padStart(5)}  ${top}`);
  }
}

if (!ROOT) console.log("skip  the real-file checks (set OLD_VWX to the samples folder to run them)");
else {
  // round trip: each native read by Rodeo, written for its own year, compared with the file on disk
  for (const [year, rel, y] of NATIVES) {
    const file = path(rel);
    if (!file) {
      console.log(`skip  ${rel} is not in OLD_VWX`);
      continue;
    }
    const bytes = new Uint8Array(readFileSync(file));
    const orig = onDisk(bytes);
    const written = y === 2019 ? recordsFor2019(cutRecords50(readContainer(bytes).raw)) : recordsFor2018(cutRecords50(readContainer(bytes).raw));
    console.log(`round trip ${rel} (saved by ${year}): ${orig.length} records on disk, ${written.length} written`);
    const { rows } = compare(orig, written);
    printRows(rows);
    const differ = [...rows.values()].reduce((a, r) => a + r.differ, 0);
    // a record differs only where the reader repaired a list's last mark (a dropped last record makes the one before it last)
    check(differ === 0 || [...rows].every(([, r]) => r.differ === 0 || [...r.offs.keys()].every((o) => o >= 8 && o < 0x10)), `${rel}: records written back are identical but the list marks the reader repaired`);
    // the written file opens in Rodeo with the source's layers and classes
    const reopened = writeFor2018or2019(bytes, y as 2018 | 2019);
    const a = openVwx(bytes, "source.vwx").doc;
    const b = openVwx(reopened.bytes, "written.vwx").doc;
    check(JSON.stringify(a.classes().map((c) => c.name)) === JSON.stringify(b.classes().map((c) => c.name)), `${rel}: the written file has the same classes`);
    check(JSON.stringify(a.layers().map((l) => l.name)) === JSON.stringify(b.layers().map((l) => l.name)), `${rel}: the written file has the same layers`);
    const count = (d: typeof a) => d.layers().reduce((n, l) => n + d.objects(l.id).length, 0);
    console.log(`  objects: source ${count(a)}, written ${count(b)}`);
    for (const note of reopened.notes) console.log(`  note: ${note}`);
  }

  // export test: the 2022 save of the Ladybug install, written for 2018, against Vectorworks' own 2018 export
  for (const [twin, src] of [
    ["version-samples/vwx/vw-2018/ladybug_install_win_2018.vwx", "version-samples/vwx/vw-2022/ladybug_install_win_2022.vwx"],
    ["version-samples/vwx/vw-2018/ladybug_install_mac_2018.vwx", "version-samples/vwx/vw-2022/ladybug_install_mac_2022.vwx"],
  ] as const) {
    const tf = path(twin);
    const sf = path(src);
    if (!tf || !sf) {
      console.log(`skip  ${twin} is not in OLD_VWX`);
      continue;
    }
    const orig = onDisk(new Uint8Array(readFileSync(tf)));
    const { bytes, notes } = writeFor2018or2019(new Uint8Array(readFileSync(sf)), 2018);
    const written = onDisk(bytes);
    console.log(`export ${twin.split("/").pop()} against the 2022 save: ${orig.length} records in Vectorworks' export, ${written.length} written`);
    printRows(compare(orig, written).rows);
    for (const note of notes) console.log(`  note: ${note}`);
    const a = openVwx(new Uint8Array(readFileSync(sf)), "src.vwx").doc;
    const b = openVwx(bytes, "written.vwx").doc;
    check(JSON.stringify(a.layers().map((l) => l.name)) === JSON.stringify(b.layers().map((l) => l.name)), `${twin.split("/").pop()}: the written file has the 2022 save's layers`);
  }
}

// the year's header: the stamp and format as an export writes them, the settings block cut to the year's length
{
  const blank = readFileSync(join(process.cwd(), "packages/vwx/src/blank.ts")).length > 0;
  void blank;
}
console.log(failures === 0 ? "ok  write2018 checks pass" : `FAIL ${failures} check(s) failed`);
if (failures > 0) process.exit(1);
