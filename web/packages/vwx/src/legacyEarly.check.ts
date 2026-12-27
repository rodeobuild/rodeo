// Checks legacyEarly.ts on synthetic Vectorworks 2018/2019-format bodies made here (no client data):
// each converted type's fields are written where the 2018/2019 format has them and must come out
// where 2018+ has them, read through Rodeo's own 2018+ readers where there is one. Covers the name
// table, texts with several lines and style runs, 3D polygons, hatches, the types kept as they are,
// the ones that gain the material slot, the ones left out, the dash table and line types, record
// data (48), components (69) and their layers, and how legacy.ts tells these records from the 2017 format's. With VWX_SAMPLES set to
// the public Vectorworks folder (version-samples/vwx), every 2018 save's record data is compared with
// its 2022 save's, record by record. Run from web/:
//   npx tsx packages/vwx/src/legacyEarly.check.ts
//   VWX_SAMPLES=/path/to/version-samples/vwx npx tsx packages/vwx/src/legacyEarly.check.ts

import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { encodeUtf16, f64, setF64, setU16, setU32, setU64, u16, u32 } from "./bytes.ts";
import { encodeFormat, readFormat, readValues, recordFormat, type FormatDef } from "./params.ts";
import { earlyBody, earlyDashes, earlyNames } from "./legacyEarly.ts";
import { readStyleLayers } from "./styleRecords.ts";
import { legacyRecords } from "./legacy.ts";
import { readContainer } from "./container.ts";
import { lineTypeBodies, type OlderRecord } from "./legacyLate.ts";
import { readNameTable } from "./names.ts";
import { Rec, splitRecords } from "./records.ts";
import type { RecordFieldSpec } from "./types.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

/** A body of `size` bytes filled with a pattern, so a byte out of place shows. */
function patterned(size: number): Uint8Array {
  const b = new Uint8Array(size);
  for (let i = 0; i < size; i++) b[i] = (i * 7 + 3) & 0xff;
  return b;
}

/** `body` (a 2018+ one) as the record it sits in. */
function record(body: Uint8Array): Uint8Array {
  const d = new Uint8Array(0x50 + body.length);
  setU64(d, 0, BigInt(d.length));
  d.set(body, 0x50);
  return d;
}

const made = (type: number, body: Uint8Array): Uint8Array => {
  const out = earlyBody(type, body);
  if (!(out instanceof Uint8Array)) throw new Error(`type ${type} gave ${out}`);
  return out;
};

// ---- the name table -------------------------------------------------------------------------------

/** A 2018/2019 name table: +0x08 count, index entries from +0x18, 4 bytes, then the names in order. */
function earlyTable(entries: [number, string][]): Uint8Array {
  const names = entries.map(([, n]) => encodeUtf16(n));
  const out = new Uint8Array(0x18 + 12 * entries.length + 4 + names.reduce((n, b) => n + 4 + b.length, 0));
  setU32(out, 0, 1);
  setU32(out, 0x08, entries.length);
  entries.forEach(([index], k) => setU32(out, 0x18 + 12 * k, index));
  let at = 0x18 + 12 * entries.length + 4;
  for (const b of names) {
    setU32(out, at, b.length);
    out.set(b, at + 4);
    at += 4 + b.length;
  }
  return out;
}

const entries: [number, string][] = [
  [11, "Walls-Exterior"],
  [3, "Dimension"],
  [14, "1/Sht-1"],
  [2, "Étage 1"],
];
const table = earlyTable(entries);
check(JSON.stringify(earlyNames(table)?.map((e) => [e.index, e.name])) === JSON.stringify(entries), "1. the name table's indexes pair with its names in order");
const tableRead = readNameTable({ data: record(made(55, table)) } as Rec);
check(entries.every(([i, n]) => tableRead.get(i) === n) && tableRead.size === entries.length, "   and reads through names.ts as the same names");
check(earlyNames(table.subarray(0, table.length - 2)) === null && earlyBody(55, table.subarray(0, table.length - 2)) === null, "   a table that doesn't end where its names do reads as none");

// ---- texts ----------------------------------------------------------------------------------------

/** A 2018/2019 text body of `lines` lines and `runs` style runs; its sizes are run k's (10 + k, 20 + k). */
function earlyText(lines: number, runs: number, tail: number): Uint8Array {
  const at = 0xb4 + 2 * (lines - 1);
  const b = patterned(at + 26 * runs + tail);
  setU16(b, 0xac, lines);
  setU16(b, 0xae, runs);
  for (let k = 0; k < runs; k++) {
    setU16(b, at + 26 * k, 10 + k);
    setU16(b, at + 26 * k + 2, 20 + k);
  }
  return b;
}

for (const [lines, runs] of [
  [1, 1],
  [3, 2],
  [2, 5],
]) {
  const old = earlyText(lines, runs, 30);
  const out = made(10, old);
  const at = 0xb8 + 2 * (lines - 1);
  let ok = out.length === old.length + 4 + 12 * runs;
  ok &&= same(out.subarray(0, 0x38), old.subarray(0, 0x38)) && u32(out, 0x38) === 0 && same(out.subarray(0x3c, at), old.subarray(0x38, at - 4));
  for (let k = 0; k < runs; k++) {
    const to = at + 38 * k;
    ok &&= f64(out, to) === 10 + k && f64(out, to + 8) === 20 + k && same(out.subarray(to + 16, to + 38), old.subarray(at - 4 + 26 * k + 4, at - 4 + 26 * (k + 1)));
  }
  ok &&= same(out.subarray(out.length - 30), old.subarray(old.length - 30));
  check(ok, `2. a text of ${lines} line(s) and ${runs} run(s): the slot, f64 sizes per run, the rest in place`);
}
check(earlyBody(10, earlyText(1, 40, 0).subarray(0, 0xb4 + 26 * 3)) === null, "   a text whose runs don't fit is left out");

// ---- 3D polygons, hatches -------------------------------------------------------------------------

const poly = patterned(0x7c + 3 * 24);
setU16(poly, 0x3a, 3);
const polyOut = made(25, poly);
check(
  polyOut.length === poly.length + 6 && u32(polyOut, 0x38) === 0 && same(polyOut.subarray(0x3c, 0x3e), poly.subarray(0x38, 0x3a)) && u16(polyOut, 0x3e) === 0 && same(polyOut.subarray(0x40, 0x80), poly.subarray(0x3c, 0x7c)) && u16(polyOut, 0x80) === 3 && same(polyOut.subarray(0x82), poly.subarray(0x7c)),
  "3. a 3D polygon's corner count moves to just before its corners (2018+ record +0xd0)",
);

const hatch = patterned(8 + 2 * 60);
setU16(hatch, 4, 2);
setU16(hatch, 6, 0x101);
const hatchOut = made(66, hatch);
check(u16(hatchOut, 6) === 2 && u16(hatchOut, 4) === 0x101 && same(hatchOut.subarray(8), hatch.subarray(8)), "4. a hatch's line count and ground colour swap places");

// ---- kept, slotted, left out ----------------------------------------------------------------------

const plain = patterned(120);
check([2, 17, 47, 74, 76, 94, 119].every((t) => same(made(t, plain), plain)), "5. lines, loci, record formats, the font list, aux records, classes and previews are kept as they are");
check(
  [3, 5, 6, 11, 18, 21, 24, 31, 122].every((t) => {
    const out = made(t, plain);
    return out.length === 124 && same(out.subarray(0, 0x38), plain.subarray(0, 0x38)) && u32(out, 0x38) === 0 && same(out.subarray(0x3c), plain.subarray(0x38));
  }),
  "   shapes, groups, worksheets, layers and viewports gain the material slot",
);
check([30, 42, 69, 102, 107, 127].every((t) => earlyBody(t, plain) === null), "   profile caches and the dash table, and styles and components of another size, are left out");
{
  const style = Uint8Array.from({ length: 78 }, (_, i) => i + 1);
  const cut = Uint8Array.from([...style.subarray(0, 38), ...style.subarray(42)]);
  check([102, 107, 127].every((t) => same(made(t, style), cut) && same(made(t, cut), cut)), "   wall, slab and roof styles come in: 2018's 78 bytes as 74, 2019's 74 as they are");
}
check(earlyBody(250, plain) === undefined, "   a type not named is not converted here");

// ---- line types -----------------------------------------------------------------------------------

/** A 2018/2019 dash table: u16 count, 268-byte entries (dashes first), then the names in order. */
function dashTable(named: [string, Uint8Array][]): Uint8Array {
  const names = named.map(([n]) => encodeUtf16(n));
  const out = new Uint8Array(2 + 268 * named.length + names.reduce((n, b) => n + 4 + b.length, 0));
  setU16(out, 0, named.length);
  named.forEach(([, dash], k) => out.set(dash, 2 + 268 * k));
  let at = 2 + 268 * named.length;
  for (const b of names) {
    setU32(out, at, b.length);
    out.set(b, at + 4);
    at += 4 + b.length;
  }
  return out;
}
const dashA = patterned(90);
const dashB = patterned(90).map((v) => v ^ 0x55);
const dashes = earlyDashes(dashTable([["CENTER", dashA], ["VW-01 短破線", dashB]]));
check(dashes.size === 2 && same(dashes.get("CENTER")!, dashA) && same(dashes.get("VW-01 短破線")!, dashB), "6. the dash table's entries go by the names after them");
const lineType: OlderRecord = { type: 96, name: 138, body: patterned(18) };
const table30: OlderRecord = { type: 30, name: 0, body: dashTable([["CENTER", dashA], ["VW-01 短破線", dashB]]) };
const lt = lineTypeBodies([lineType, table30], new Map([[138, "VW-01 短破線"]]), earlyDashes).get(lineType);
check(lt !== undefined && lt.length === 274 && same(lt.subarray(16, 106), dashB) && same(lt.subarray(0, 16), lineType.body.subarray(0, 16)), "   a line type gets the dashes of its name's entry");

// ---- telling 2018/2019 records from 2017's --------------------------------------------------------

/** Records under 0x48-byte headers: a name table with `body` and a terminator, in one list. */
function lateBodyOf(nameTable: Uint8Array): Uint8Array {
  const rec = new Uint8Array(0x48 + nameTable.length);
  setU64(rec, 0, BigInt(rec.length));
  rec[0x19] = 55;
  setU64(rec, 0x26, 0x1000n);
  rec.set(nameTable, 0x48);
  rec[0x38] = 1;
  const end = new Uint8Array(0x50);
  setU64(end, 0, 0x50n);
  setU64(end, 0x26, 0x1000n);
  end[0x38] = 2;
  const out = new Uint8Array(rec.length + end.length);
  out.set(rec, 0);
  out.set(end, rec.length);
  return out;
}
const early = legacyRecords("long", lateBodyOf(table));
check(early?.kind === "2019", `7. 0x48-byte records whose name table is UTF-16 are the 2018/2019 format (${early?.kind})`);
const earlyTableRec = early?.records.find((r) => r[0x19] === 55);
check(earlyTableRec !== undefined && readNameTable({ data: earlyTableRec } as Rec).get(14) === "1/Sht-1", "   and their name table comes out as 2018+'s");
// a 2017 table: §1.1's fixed 68-byte entries (u32 index, a length byte, 8-bit name) from +0x50
const old2017 = new Uint8Array(0x50 + 2 * 68);
setU32(old2017, 0x08, 2);
for (const [k, [index, name]] of [
  [0, [5, "Dimension"]],
  [1, [9, "None"]],
] as const) {
  setU32(old2017, 0x50 + 68 * k, index);
  old2017[0x54 + 68 * k] = name.length;
  old2017.set(new TextEncoder().encode(name), 0x55 + 68 * k);
}
const late = legacyRecords("long", lateBodyOf(old2017));
check(late?.kind === "2017", `   the same records with a 2017 name table stay the 2017 format (${late?.kind})`);

// ---- record data (48) -----------------------------------------------------------------------------

// A 2018 format (47): its fields Label (text, at 0) and Height (a dimension, at 8). Made with Rodeo's
// own writer, so the offsets are the ones params.ts reads.
const blankFormat = record(new Uint8Array(0x10));
blankFormat[0x19] = 47;
setU16(blankFormat, 0x1a, 5);
const formatSpecs: RecordFieldSpec[] = [
  { name: "Label", kind: "text", value: "" },
  { name: "Height", kind: "dimension", value: 0 },
];
const formatRec = encodeFormat(blankFormat, formatSpecs);
const format = readFormat(formatRec);
check(format.fields.map((f) => `${f.name}@${f.off}`).join(",") === "Label@0,Height@8", "8. a record format made by params.ts has its fields at 0 and 8");

// A 2018 record data body, as legacy.ts hands it over (from +0x48): format name index 5, the field
// count 0 at +4, no per-field bytes, the values from +6: the text (length 8, pool offset 18), the real
// 3.5, then the pool holding "Hall".
const pool = encodeUtf16("Hall");
const body2018 = new Uint8Array(6 + 18 + pool.length);
setU16(body2018, 0, 5);
setU32(body2018, 6, pool.length);
setU32(body2018, 10, 18);
setF64(body2018, 14, 3.5);
body2018.set(pool, 6 + 18);
const kept = earlyBody(48, body2018);
check(kept instanceof Uint8Array && same(kept, body2018), "   a 2018 record data body with a field count of 0 is kept as it is");
const modern = record(kept as Uint8Array);
const values = readValues(modern, format);
check(
  recordFormat(modern) === 5 && values !== null && JSON.stringify(values.map((v) => [v.name, v.value])) === JSON.stringify([["Label", "Hall"], ["Height", 3.5]]),
  "   and params.ts reads its format, its text and its real back",
);
check(earlyBody(48, body2018.map((b, i) => (i === 4 ? 1 : b))) === null && earlyBody(48, new Uint8Array(5)) === null, "   a field count other than 0, or a body too short for one, is left out");

// ---- components (69) -----------------------------------------------------------------------------

/** A 2018/2019 component body: its count, then 280-byte blocks; each block's edges at +0x8a and +0x92 (2018's places). */
function earlyComponents(count: number, edges: [number, number][]): Uint8Array {
  const b = patterned(2 + 280 * count);
  setU16(b, 0, count);
  edges.forEach(([start, end], k) => {
    setF64(b, 2 + 280 * k + 0x8a, start);
    setF64(b, 2 + 280 * k + 0x92, end);
  });
  return b;
}

const comps = earlyComponents(2, [[75, -75], [20, 5]]);
const compsOut = made(69, comps);
check(compsOut.length === 2 + 284 * 2 && u16(compsOut, 0) === 2, "9. a component body of 2 blocks of 280 bytes becomes 2 blocks of 284 (the count kept)");
check(
  u16(compsOut, 2 + 0x80) === u16(comps, 2 + 0x86) &&
    same(compsOut.subarray(2 + 0x82, 2 + 0x88), comps.subarray(2 + 0x80, 2 + 0x86)) &&
    u32(compsOut, 2 + 0x88) === 0 &&
    same(compsOut.subarray(2 + 0x8c, 2 + 284), comps.subarray(2 + 0x88, 2 + 280)),
  "   the u16 at +0x86 moves to +0x80, the six bytes before it to +0x82, four zero bytes come in at +0x88",
);
const compsRead = readStyleLayers(record(compsOut));
check(
  compsRead !== null && compsRead.length === 2 && compsRead[0].start === 75 && compsRead[0].end === -75 && compsRead[1].start === 20 && compsRead[1].end === 5,
  "   and styleRecords.ts reads both layers' edges (2018's +0x8a and +0x92 are 2022's +0x8e and +0x96)",
);
const badCount = earlyComponents(2, []);
setU16(badCount, 0, 3);
check(earlyBody(69, badCount) === null && earlyBody(69, new Uint8Array(1)) === null && earlyBody(69, comps.subarray(0, comps.length - 1)) === null, "   a count that isn't the block count, or a body that isn't whole blocks, is left out");

// The public Vectorworks files: each 2018 save's record data against its 2022 save of the same
// drawing (the name with _2022 in place of _2018), records paired by GUID. Read through readContainer
// as the opener does, so the 2018 side is the converted one.

/** The number of type-48 records in a file's body, read with no conversion. */
function rawRecordDataCount(data: Uint8Array): number {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let p = dv.getUint32(8) + dv.getUint32(0);
  let n = 0;
  while (p + 0x48 <= data.length) {
    const size = Number(dv.getBigUint64(p, true));
    if (size < 0x48 || p + size > data.length) break;
    if (data[p + 0x19] === 48) n++;
    p += size;
  }
  return n;
}

const guidKey = (d: Uint8Array): string => Array.from(d.subarray(0x38, 0x48), (b) => b.toString(16).padStart(2, "0")).join("");

function formatsOf(recs: readonly Rec[]): Map<number, FormatDef> {
  const out = new Map<number, FormatDef>();
  for (const r of recs) if (r.type === 47) out.set(r.nameIndex, readFormat(r.data));
  return out;
}

const samples = process.env.VWX_SAMPLES;
if (!samples) {
  console.log("   (VWX_SAMPLES not set: the 2018 saves against their 2022 saves are not compared)");
} else {
  const dir18 = join(samples, "vw-2018");
  const dir22 = join(samples, "vw-2022");
  const found = join(samples, "found-2026-12-07");
  const jobs: { file: string; twin: string | null }[] = [];
  for (const f of existsSync(dir18) ? readdirSync(dir18).filter((n) => n.endsWith(".vwx")).sort() : []) {
    const twin = join(dir22, f.replace("_2018.", "_2022."));
    jobs.push({ file: join(dir18, f), twin: existsSync(twin) ? twin : null });
  }
  for (const f of existsSync(found) ? readdirSync(found).filter((n) => n.endsWith(".vwx")).sort() : []) {
    if (/2018/.test(f)) jobs.push({ file: join(found, f), twin: null });
  }
  console.log("   file                                records  converted  equal  left out  2022 per-field bytes not kept");
  for (const { file, twin } of jobs) {
    const name = file.slice(samples.length + 1);
    const data = new Uint8Array(readFileSync(file));
    const converted = readContainer(data);
    const recs18 = splitRecords(converted.raw);
    const data48 = recs18.filter((r) => r.type === 48);
    const records = rawRecordDataCount(data);
    const f18 = formatsOf(recs18);
    if (!twin) {
      const read = data48.filter((r) => {
        const f = f18.get(recordFormat(r.data));
        return f !== undefined && readValues(r.data, f) !== null;
      }).length;
      console.log(`   ${name.padEnd(36)} ${String(records).padStart(7)} ${String(data48.length).padStart(10)}     no 2022 save; ${read} read`);
      check(read === data48.length && data48.length === records, `   ${name}: every record data converted and read (no 2022 save to compare)`);
      continue;
    }
    const recs22 = splitRecords(readContainer(new Uint8Array(readFileSync(twin))).raw);
    const f22 = formatsOf(recs22);
    const twins = new Map(recs22.filter((r) => r.type === 48).map((r) => [guidKey(r.data), r] as const));
    let equal = 0, lost = 0, paired = 0;
    for (const r of data48) {
      const t = twins.get(guidKey(r.data));
      if (!t) continue;
      paired++;
      const n22 = u16(t.data, 0x54);
      if (Array.from(t.data.subarray(0x56, 0x56 + n22)).some((b) => b !== 0)) lost++;
      const a = f18.get(recordFormat(r.data));
      const b = f22.get(recordFormat(t.data));
      const va = a ? readValues(r.data, a) : null;
      const vb = b ? readValues(t.data, b) : null;
      if (va && vb && JSON.stringify(va) === JSON.stringify(vb)) equal++;
    }
    console.log(`   ${name.padEnd(36)} ${String(records).padStart(7)} ${String(data48.length).padStart(10)} ${String(equal).padStart(6)} ${String(records - data48.length).padStart(9)} ${String(lost).padStart(20)}`);
    // a record under a type left out (a 107, say) goes with it: counted in "left out", not compared
    check(paired === data48.length && equal === data48.length, `   ${name}: every converted record data equals its 2022 twin's values (${equal} of ${data48.length}; ${records - data48.length} left out)`);
  }
}

// Per type, for every record of the types this file converts or leaves out: each 2018 save's records
// read from the raw stream, the body each one converts to (or left out, or not converted here), and
// how many converted bodies equal their 2022 twin's (by GUID, from +0x50). Components (69) are also
// compared with each block's name (+0x00 to +0x80) left out, the one place the Windows pair differs.
if (samples) {
  const TYPES_HERE = [69, 102, 107, 127, 42, 30, 96, 128];
  const rawOf = (data: Uint8Array): { type: number; guid: string; body: Uint8Array }[] => {
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const out: { type: number; guid: string; body: Uint8Array }[] = [];
    let p = dv.getUint32(8) + dv.getUint32(0);
    while (p + 0x48 <= data.length) {
      const size = Number(dv.getBigUint64(p, true));
      if (size < 0x48 || p + size > data.length) break;
      out.push({ type: data[p + 0x19], guid: guidKey(data.subarray(p, p + size)), body: data.subarray(p + 0x48, p + size) });
      p += size;
    }
    return out;
  };
  const dir18 = join(samples, "vw-2018");
  const dir22 = join(samples, "vw-2022");
  const found = join(samples, "found-2026-12-07");
  const files18: { path: string; name: string; twin: string | null }[] = [];
  for (const f of existsSync(dir18) ? readdirSync(dir18).filter((n) => n.endsWith(".vwx")).sort() : []) {
    const twin = join(dir22, f.replace("_2018.", "_2022."));
    files18.push({ path: join(dir18, f), name: `vw-2018/${f}`, twin: existsSync(twin) ? twin : null });
  }
  for (const f of existsSync(found) ? readdirSync(found).filter((n) => /2018/.test(n) && n.endsWith(".vwx")).sort() : []) {
    files18.push({ path: join(found, f), name: `found-2026-12-07/${f}`, twin: null });
  }
  console.log("   per type                                   type  records  converted  equal to 2022  equal but names  left out  not converted");
  for (const { path, name: f, twin: twinPath } of files18) {
    const twinBodies = twinPath
      ? new Map(splitRecords(readContainer(new Uint8Array(readFileSync(twinPath))).raw).map((r) => [guidKey(r.data), r.data.subarray(0x50)] as const))
      : null;
    const recs = rawOf(new Uint8Array(readFileSync(path)));
    for (const t of TYPES_HERE) {
      const mine = recs.filter((r) => r.type === t);
      if (mine.length === 0) continue;
      let conv = 0, eq = 0, eqNames = 0, left = 0, notHere = 0;
      for (const r of mine) {
        const out = earlyBody(t, r.body);
        if (out === undefined) { notHere++; continue; }
        if (out === null) { left++; continue; }
        conv++;
        const twin = twinBodies?.get(r.guid);
        if (!twin) continue;
        if (same(out, twin)) eq++;
        // a component block's name (its first 0x80 bytes, after the count) masked on both sides
        const masked = (a: Uint8Array): Uint8Array => a.map((v, i) => (i >= 2 && (i - 2) % 284 < 0x80 ? 0 : v));
        if (t === 69 && same(masked(out), masked(twin))) eqNames++;
      }
      const label = `${f} (${twinBodies ? "2022 twin" : "no twin"})`;
      console.log(`   ${label.padEnd(42)} ${String(t).padStart(4)} ${String(mine.length).padStart(8)} ${String(conv).padStart(10)} ${twinBodies ? String(eq).padStart(14) : "-".padStart(14)} ${t === 69 && twinBodies ? String(eqNames).padStart(16) : "-".padStart(16)} ${String(left).padStart(9)} ${String(notHere).padStart(14)}`);
      check(left + conv + notHere === mine.length, `   ${f} type ${t}: every record decided (${conv} converted, ${left} left out, ${notHere} not converted here)`);
      if (t === 69 && twinBodies) check(eqNames === conv && conv === mine.length, `   ${f} type 69: every component equals its 2022 twin outside the block names (${eqNames} of ${conv})`);
      if (t !== 69) check(conv === 0, `   ${f} type ${t}: left out as before (no conversion proven)`);
    }
  }
}

console.log(failures ? `\n${failures} failed` : "\nall legacyEarly checks pass");
process.exit(failures ? 1 : 0);
