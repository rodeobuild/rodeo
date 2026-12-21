// Checks write2010.ts (the Vectorworks 2010 writer). Run from web/: npx tsx packages/vwx/src/write2010.check.ts
// Needs no file for sections 1 and 2: records written here byte by byte from the layout FORMAT.md §1.1a gives (the
// ones legacyOld.check.ts builds), and the Rodeo blank drawing.
//   1. made-up 2010 records: read as 2010 (legacyOld's reader), written back for 2010, compared record by record;
//      what differs is listed with its offsets, and each difference is one the reader itself makes (a weight of 0 reads as 1 mil)
//   2. a blank drawing and the made-up drawing (a line, a polygon, a text, a class, a hidden layer), saved for 2010, open
//      again through openVwx with the same layers, classes and objects
//   3. with ROSETTA_DIR set (the public vwx-rosetta corpus): each source, stepped to the 2021 layout as oldYearExport.ts
//      does, saved for 2013 and for 2010, and opened again; a table says, per year, how many open with the same objects
//      and which kinds went missing (OLD_YEARS limits the years, ROSETTA_ONLY the sources by name)

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { blankDrawing } from "./blank.ts";
import { concat, setF64, setU16, setU32, setU32be } from "./bytes.ts";
import { readContainer } from "./container.ts";
import { openVwx } from "./index.ts";
import { cutRecords, legacyRecords } from "./legacy.ts";
import { writeFor2013 } from "./write2016.ts";
import { exportForAnyYear } from "./oldYearExport.ts";
import { recordsFor2010, writeFor2010 } from "./write2010.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const MARK = 0x05792ca4;
const hex = (n: number) => "0x" + n.toString(16);
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

/** A 2010 record of `size` bytes with the narrow header (size, mark, type, name index, class, owner). */
function record(size: number, type: number, owner: number, nameIndex = 0, cls = 0): Uint8Array {
  const d = new Uint8Array(size);
  setU32(d, 0, size);
  setU32(d, 4, MARK);
  d[0x0d] = type;
  setU16(d, 0x0e, nameIndex);
  setU32(d, 0x14, cls);
  setU32(d, 0x1a, owner);
  return d;
}
const terminator = (owner: number): Uint8Array => {
  const d = record(0x2c, 0, owner);
  setU32(d, 4, 0);
  setU32(d, 0x28, 0x1000);
  return d;
};
function planBox(d: Uint8Array, top: number, left: number, bottom: number, right: number): void {
  setF64(d, 0x38, top);
  setF64(d, 0x40, left);
  setF64(d, 0x48, bottom);
  setF64(d, 0x50, right);
}
function layer(name: string, visible: number, kind: number): Uint8Array {
  const d = record(0x2b4, 31, 0x1000);
  d[0x94] = name.length;
  for (let i = 0; i < name.length; i++) d[0x95 + i] = name.charCodeAt(i);
  new DataView(d.buffer).setInt16(0xd4, visible, true);
  setF64(d, 0xf4, 100);
  d[0x22e] = kind;
  return d;
}
function classRec(nameIndex: number, visible: number): Uint8Array {
  const d = record(0x6c, 94, 0x1000, nameIndex);
  new DataView(d.buffer).setInt16(0x6a, visible, true);
  return d;
}
function line(owner: number, top: number, left: number, bottom: number, right: number): Uint8Array {
  const d = record(0x5c, 2, owner, 0, 3);
  planBox(d, top, left, bottom, right);
  return d;
}
function polygon(owner: number, pts: [number, number][]): Uint8Array {
  const d = record(0x5c + 16 * pts.length, 5, owner, 0, 3);
  let [t, l, b, r] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of pts) {
    t = Math.min(t, y);
    b = Math.max(b, y);
    l = Math.min(l, x);
    r = Math.max(r, x);
  }
  planBox(d, t, l, b, r);
  d[0x59] = 1;
  setU16(d, 0x5a, pts.length);
  pts.forEach(([x, y], i) => {
    setF64(d, 0x5c + 16 * i, y);
    setF64(d, 0x5c + 16 * i + 8, x);
  });
  return d;
}
/** A one-line 2010 text of one character "H" at size 3.5, its tail (advance, then the character) at the end. */
function text(owner: number): Uint8Array {
  const d = record(0xf0, 10, owner, 0, 3);
  const dv = new DataView(d.buffer);
  dv.setUint16(0xc2, 1, true);
  dv.setUint16(0xcc, 1, true);
  dv.setUint8(0xb4, 1);
  dv.setUint8(0xb5, 1);
  setF64(d, 0x74, 500);
  setF64(d, 0x76, 20);
  setF64(d, 0x84, 0);
  setF64(d, 0x8c, 1);
  setF64(d, 0xda, 3.5);
  dv.setUint16(0xd4, 1, true);
  setF64(d, 0xe6, 1.0);
  dv.setUint16(0xee, 0x48, true);
  return d;
}

const LIST = 0x2000;
const drawing = [
  layer("Plano", -1, 1),
  line(LIST, 10, 20, 30, 40),
  polygon(LIST, [
    [100, 200],
    [300, 200],
    [300, 400],
  ]),
  text(LIST),
  terminator(LIST),
];
const classes = [classRec(7, -1), classRec(8, 0)];
/** the 2010 body of the records, as a file holds them (the terminator closes the stream) */
const bodyOf = (recs: Uint8Array[]): Uint8Array => concat(recs);

// ---- 1. made-up records: 2010 in, 2010 out ----------------------------------------------------------
{
  const input = [...classes, ...drawing, terminator(0x1000)];
  const body = bodyOf(input);
  const before = cutRecords("narrow", body)!;
  const read = legacyRecords("narrow", body, 2010);
  check(!!read && read.records.length > 0, `the made-up 2010 drawing reads (${read?.records.length} records)`);
  const done = recordsFor2010(read!.records);
  const after = done.records;
  check(after.length === before.length, `the same number of records come back (${after.length} of ${before.length})`);
  const diffs: string[] = [];
  before.forEach((r, i) => {
    const o = after[i];
    if (!o || o.length !== r.length) {
      diffs.push(`record ${i} type ${r[0x0d]}: size ${r.length} -> ${o?.length}`);
      return;
    }
    for (let k = 0; k < r.length; k++) if (r[k] !== o[k]) diffs.push(`record ${i} type ${r[0x0d]} at ${hex(k)}: ${r[k]} -> ${o[k]}`);
  });
  for (const d of diffs) console.log(`      ${d}`);
  // the reader makes a weight of 0 into 1 mil (legacyOld's attributes2010); every other byte comes back as it was
  const onlyWeights = diffs.every((d) => /at 0x29: 0 -> 1$|at 0x33: 0 -> 1$/.test(d));
  check(diffs.length === 0 || onlyWeights, `every 2010 record comes back byte for byte, but for a weight of 0 that reads as 1 mil (${diffs.length} differ)`);
  check(done.dropped.size === 0, "nothing the 2010 reader reads is left out of the made-up drawing");
}

// ---- 1b. the dash table: numbered entries come back with their numbers and bytes, and the drawables' styles with them
{
  const TABLE = 0x3000;
  const dashEntry = (name: string, dashes: number[]): Uint8Array => {
    const e = new Uint8Array(324);
    e[0] = 1;
    e[1] = dashes.length;
    const dv = new DataView(e.buffer);
    dashes.forEach((v, i) => dv.setFloat64(2 + 8 * i, v, true));
    e[260] = name.length;
    for (let i = 0; i < name.length; i++) e[261 + i] = name.charCodeAt(i);
    return e;
  };
  const table = concat([new Uint8Array([2, 0]), dashEntry("Dash Style-1", [1 / 12, 1 / 24]), dashEntry("Dash Style-5", [0.25, 0.125, 0.0625, 0.125])]);
  const tableRec = record(0x28 + table.length, 30, TABLE);
  tableRec.set(table, 0x28);
  const names = record(0x28 + 0x20, 55, TABLE);
  const styled = (style: number) => {
    const d = line(LIST, 1, 2, 3, 4);
    d[0x28] = style & 0xff;
    return d;
  };
  const rows = [names, tableRec, styled(0xff), styled(0xfb), styled(2), terminator(LIST)];
  const body = bodyOf(rows);
  const read = legacyRecords("narrow", body, 2010)!;
  const back = recordsFor2010(read.records);
  const wrote = back.records.find((r) => r[0x0d] === 30);
  check(!!wrote && wrote.length === tableRec.length, `the dash table comes back in a 2010 record of its size (${wrote?.length} of ${tableRec.length})`);
  check(!!wrote && same(wrote.subarray(0x28), table), "the dash table's bytes come back as they were: the two numbered entries, their dashes and names");
  const drawables = back.records.filter((r) => r[0x0d] === 2).map((r) => r[0x28]);
  check(JSON.stringify(drawables) === JSON.stringify([0xff, 0xfb, 2]), `each drawable keeps its style byte (-1, -5, solid): ${drawables.join(", ")}`);
  check(back.dashes === 2 && back.solid === 0, "two line types written, no style left solid");
}

// ---- 2. a blank drawing and the made-up drawing open again through openVwx ------------------------------
{
  const blank = blankDrawing("mm");
  const saved = writeFor2010(blank);
  const c = readContainer(saved.bytes);
  check(c.converted === "2010" && c.savedWith === "VW15.0.2", `a blank drawing saved for 2010 reads as the 2010 layout (${c.converted}, ${c.savedWith})`);
  const doc = openVwx(saved.bytes).doc;
  const base = openVwx(blank).doc;
  check(doc.layers().length === base.layers().length && doc.classes().length === base.classes().length, `the blank's layers and classes come back (${doc.layers().length} layers, ${doc.classes().length} classes)`);
  check(doc.layers().map((l) => l.name).join("|") === base.layers().map((l) => l.name).join("|"), "the blank's layer names come back");

  // the made-up drawing: its records in a file with the 2010 header, as writeFor2010 makes one
  const head = saved.bytes.slice(0, 0x94 + 0x858);
  const body = bodyOf([...classes, ...drawing, terminator(0x1000)]);
  const read = legacyRecords("narrow", body, 2010)!;
  const file = concat([head, ...recordsFor2010(read.records).records]);
  setU32be(file, 0x54, file.length);
  const made = openVwx(file).doc;
  const kinds = (d: typeof doc) => {
    const k = new Map<string, number>();
    for (const l of d.layers()) for (const o of d.objects(l.id)) k.set(o.kind, (k.get(o.kind) ?? 0) + 1);
    return [...k.entries()].sort().map(([a, n]) => `${a}:${n}`).join(" ");
  };
  const direct = openVwx(legacyFile(body)).doc;
  check(kinds(made) === kinds(direct) && kinds(made) !== "", `the made-up drawing opens for 2010 with the same objects (${kinds(made)})`);
  check(made.layers().length === direct.layers().length && made.classes().length === direct.classes().length, `and the same layers and classes (${made.layers().length} layers, ${made.classes().length} classes)`);
}

/** The made-up 2010 body as a 2010 file (header from writeFor2010's blank), for openVwx to read directly. */
function legacyFile(body: Uint8Array): Uint8Array {
  const head = writeFor2010(blankDrawing("mm")).bytes.slice(0, 0x94 + 0x858);
  const file = concat([head, body]);
  setU32be(file, 0x54, file.length);
  return file;
}

// ---- 3. the rosetta sources, saved for 2013 and 2010 and opened again -------------------------------------
const dir = process.env.ROSETTA_DIR;
if (!dir) {
  console.log("skip the rosetta sources (set ROSETTA_DIR to the vwx-rosetta folder)");
} else {
  const sources = join(dir, "sources");
  const only = process.env.ROSETTA_ONLY;
  const names = readdirSync(sources).filter((n) => n.endsWith(".vwx") && (!only || n.includes(only))).sort();
  const years = ["2013", "2010"] as const;
  // "kept as group": an object written as a group counts as kept when its shapes come back, so a symbol (15) or a
  // plug-in object (86) that went in as a group, and was lost by kind alone, is credited up to the number written
  const tally = new Map<string, { same: number; sameGroups: number; failed: number; lost: Map<string, number>; lostGroups: Map<string, number>; cases: Map<string, string[]> }>();
  for (const y of years) tally.set(y, { same: 0, sameGroups: 0, failed: 0, lost: new Map(), lostGroups: new Map(), cases: new Map() });
  const summary = (bytes: Uint8Array) => {
    const doc = openVwx(bytes).doc;
    const kinds = new Map<string, number>();
    for (const l of doc.layers()) for (const o of doc.objects(l.id)) kinds.set(o.kind, (kinds.get(o.kind) ?? 0) + 1);
    return { layers: doc.layers().length, classes: doc.classes().length, kinds };
  };
  const lost = (before: Map<string, number>, after: Map<string, number>): string[] => {
    const out: string[] = [];
    for (const [k, n] of before) if ((after.get(k) ?? 0) < n) out.push(`${k}:${n - (after.get(k) ?? 0)}`);
    return out;
  };
  for (const name of names) {
    const src = new Uint8Array(readFileSync(join(sources, name)));
    let before;
    try {
      before = summary(src);
    } catch {
      continue;
    }
    // the same first step as oldYearExport.ts: a newer drawing stepped down to the 2021 layout
    const stepped = exportForAnyYear(src, 2021).bytes;
    for (const year of years) {
      const t = tally.get(year)!;
      try {
        const written = year === "2013" ? { bytes: writeFor2013(stepped).bytes, grouped: new Map<number, number>() } : writeFor2010(stepped);
        const back = summary(written.bytes);
        const gone = lost(before.kinds, back.kinds);
        const sameLayers = back.layers === before.layers && back.classes === before.classes;
        if (sameLayers && gone.length === 0) t.same++;
        // the losses left once each group written is credited against a lost symbol (kind "symbol") or plug-in object (kind "other")
        const left = new Map<string, number>();
        for (const g of gone) {
          const [k, n] = g.split(":");
          left.set(k, Number(n));
        }
        const credit = (kind: string, n: number) => {
          const c = Math.min(left.get(kind) ?? 0, n);
          if (c > 0) left.set(kind, (left.get(kind) ?? 0) - c);
        };
        credit("symbol", written.grouped.get(15) ?? 0);
        credit("other", written.grouped.get(86) ?? 0);
        if (sameLayers && [...left.values()].every((n) => n === 0)) t.sameGroups++;
        for (const [k, n] of left) if (n > 0) t.lostGroups.set(k, (t.lostGroups.get(k) ?? 0) + n);
        for (const g of gone) {
          const [k, n] = g.split(":");
          t.lost.set(k, (t.lost.get(k) ?? 0) + Number(n));
          t.cases.set(k, [...(t.cases.get(k) ?? []), name.replace(/\.vwx$/, "")]);
        }
        if (back.layers !== before.layers || back.classes !== before.classes) t.cases.set("layers or classes", [...(t.cases.get("layers or classes") ?? []), name]);
      } catch (e) {
        t.failed++;
        t.cases.set("failed", [...(t.cases.get("failed") ?? []), `${name}: ${(e as Error).message.slice(0, 90)}`]);
      }
    }
  }
  console.log(`\nrosetta: ${names.length} sources saved for 2013 and 2010 and opened again`);
  console.log("year   same  same, groups counted  failed  objects lost by kind  lost, groups counted");
  for (const [year, t] of tally) {
    const fmt = (m: Map<string, number>) => [...m].map(([k, n]) => `${k}:${n}`).join(" ") || "-";
    console.log(`${year}  ${String(t.same).padStart(5)}  ${String(t.sameGroups).padStart(19)}  ${String(t.failed).padStart(6)}  ${fmt(t.lost).padEnd(21)} ${fmt(t.lostGroups)}`);
  }
  if (process.env.VWX_SHOW) {
    for (const [year, t] of tally) for (const [k, list] of t.cases) console.log(`  ${year} ${k}: ${list.slice(0, 12).join(", ")}${list.length > 12 ? ` (+${list.length - 12})` : ""}`);
  }
}

console.log(failures ? `\n${failures} failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
