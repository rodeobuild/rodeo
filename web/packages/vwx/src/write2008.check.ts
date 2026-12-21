// Checks write2008.ts (the Vectorworks 2008 writer), the inverse of legacy2008.ts's reader. Run from web/:
//   npx tsx packages/vwx/src/write2008.check.ts
//   OLD_VWX=~/Desktop/openvwx-scratch npx tsx packages/vwx/src/write2008.check.ts           (the public 2008 saves)
//   ROSETTA_DIR=~/Desktop/openvwx-scratch/version-samples/vwx-rosetta npx tsx ...           (the 2027 sources, saved for 2008)
// Sections 1 and 2 need no file: records made here byte by byte (the layout FORMAT.md §1.1b gives), written for 2008,
// read back and compared. Section 3 (OLD_VWX) takes each public 2008 save: it is read, written for 2008, and the
// written records compared with the original's, record by record, in a table per type:
//   identical          the same bytes
//   read the same     the bytes differ, but the reader (legacyOld.ts's oldBody) converts both alike: the difference is in
//                      bytes the reader doesn't use (a solid style where the original has a dash style, which 2008's
//                      writer saves solid, is masked too)
//   other              the reader converts them differently: a real difference
// and the written file is opened again, its layers, classes and objects compared with the original's.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { blankDrawing } from "./blank.ts";
import { concat, setF64, setU16, setU32, setU32be } from "./bytes.ts";
import { readContainer } from "./container.ts";
import { openVwx } from "./index.ts";
import { cutRecords, legacyRecords } from "./legacy.ts";
import { LAYER_2008 } from "./legacy2008.ts";
import { oldBody } from "./legacyOld.ts";
import { exportForAnyYear } from "./oldYearExport.ts";
import { writeFor2013 } from "./write2016.ts";
import { writeFor2010 } from "./write2010.ts";
import { writeFor2008 } from "./write2008.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const MARK = 0x05792ca4;

/** A narrow record of `size` bytes with the 2013 header (size, mark, type, name index, class, owner). */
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
/** A 2008 layer of 628 bytes: name at +0x94, visibility at +0xd4, scale at +0xf4, kind at +0x22e. */
function layer(name: string, visible: number, kind: number): Uint8Array {
  const d = record(LAYER_2008, 31, 0x1000);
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
/** A one-line text of one character at size 3.5, its tail (advance, then the character) at the end (the 2010 text layout). */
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
const drawing = [layer("Plano", -1, 1), line(LIST, 10, 20, 30, 40), polygon(LIST, [[100, 200], [300, 200], [300, 400]]), text(LIST), terminator(LIST)];
const classes = [classRec(7, -1), classRec(8, 0)];
const bodyOf = (recs: Uint8Array[]): Uint8Array => concat(recs);

/** A 2008 file of narrow records: the header of writeFor2008's blank drawing, then the records (the terminator closes the stream). */
function fileOf(recs: Uint8Array[], version = "VW13.0.1 VW13.0.1"): Uint8Array {
  const head = writeFor2008(blankDrawing("mm")).bytes.slice(0, 0x94 + 0x858);
  head.fill(0, 0x0e, 0x2e);
  head.set(new TextEncoder().encode(version), 0x0e);
  const file = concat([head, bodyOf(recs)]);
  setU32be(file, 0x54, file.length);
  return file;
}
const kindsOf = (bytes: Uint8Array) => {
  const doc = openVwx(bytes).doc;
  const k = new Map<string, number>();
  for (const l of doc.layers()) for (const o of doc.objects(l.id)) k.set(o.kind, (k.get(o.kind) ?? 0) + 1);
  return { layers: doc.layers().map((l) => `${l.name}:${l.kind}:${l.scale}:${l.visibility}`), classes: doc.classes().length, kinds: [...k.entries()].sort().map(([a, n]) => `${a}:${n}`).join(" ") };
};

// ---- 1. made-up records: 2008 in, written for 2008, opened again ------------------------------------------
{
  const input = [...classes, ...drawing];
  const direct = legacyRecords("narrow", bodyOf(input), 2008);
  check(!!direct && direct.kind === "2008", "the made-up 2008 drawing reads in the 2008 layout");
  const file = fileOf(input);
  const w = writeFor2008(file);
  const c = readContainer(w.bytes);
  check(c.converted === "2008" && c.savedWith === "VW13.0.1", `a file written for 2008 reads back as one (${c.converted}, ${c.savedWith})`);
  const back = cutRecords("narrow", w.bytes.subarray(0x8ec))!;
  const layerRec = back.find((r) => r[0x0d] === 31);
  check(!!layerRec && layerRec.length === LAYER_2008, `its layer is ${LAYER_2008} bytes (${layerRec?.length})`);
  const classRecs = back.filter((r) => r[0x0d] === 94);
  check(classRecs.length === 2 && classRecs.every((r) => r.length === 0x6c), "its two classes are 108 bytes");
  check(w.bytes[0x36] === 0 && w.bytes[0x37] === 146, "format 146 at 0x36");
  const a = kindsOf(file);
  const b = kindsOf(w.bytes);
  check(JSON.stringify(a) === JSON.stringify(b), `the made-up drawing opens again with the same layers, classes and objects (${b.kinds})`);
  check(w.notes.length > 0 && w.notes.some((n) => n.includes("may not read")), "the made-up save says what it can't promise");
}

// ---- 2. a blank drawing written for 2008 opens again; a dash-styled line is saved solid and noted ----------
{
  const blank = blankDrawing("mm");
  const saved = writeFor2008(blank);
  const c = readContainer(saved.bytes);
  check(c.converted === "2008", `a blank drawing written for 2008 reads as the 2008 layout (${c.converted})`);
  check(JSON.stringify(kindsOf(saved.bytes)) === JSON.stringify(kindsOf(blank)), "the blank drawing's layers and classes come back");
  // a line with a dash style (-1 as a signed byte, 0xff): saved solid, counted in a note
  const dashed = line(LIST, 1, 2, 3, 4);
  dashed[0x28] = 0xff;
  const w = writeFor2008(fileOf([...classes, ...drawing.slice(0, 1), dashed, terminator(LIST)]));
  const back = cutRecords("narrow", w.bytes.subarray(0x8ec))!;
  const lineRec = back.filter((r) => r[0x0d] === 2)[0];
  check(!!lineRec && lineRec[0x28] === 2, "a dash-styled line is written solid");
  check(w.notes.some((n) => n.includes("saved solid")), `and says so in a note (${w.notes.find((n) => n.includes("solid")) ?? "no note"})`);
}

// ---- 3. the public 2008 saves: written, compared record by record, opened again -------------------------------
/** The attribute bytes the reader doesn't use as a dash style: a negative style byte is masked (the writer saves it solid). */
function masked(rec: Uint8Array): Uint8Array {
  const out = rec.slice();
  if ((out[0x0d] === 2 || out[0x0d] === 3 || out[0x0d] === 5 || out[0x0d] === 6 || out[0x0d] === 10 || out[0x0d] === 11 || out[0x0d] === 21) && out[0x28] > 0x80) out[0x28] = 0;
  if (out[0x0d] === 94 && out[0x32] > 0x80) out[0x32] = 0;
  return out;
}

/**
 * Original and written narrow records paired by type, in order within the type (the writer keeps each type's order;
 * class and name indexes may be renumbered, so they are not compared). Originals with no partner are returned by type.
 */
function pairRecords(orig: Uint8Array[], out: Uint8Array[]): { pairs: [Uint8Array, Uint8Array][]; missing: number[] } {
  const byType = (recs: Uint8Array[]) => {
    const m = new Map<number, Uint8Array[]>();
    for (const r of recs) m.set(r[0x0d], [...(m.get(r[0x0d]) ?? []), r]);
    return m;
  };
  const o = byType(orig);
  const w = byType(out);
  const pairs: [Uint8Array, Uint8Array][] = [];
  const missing: number[] = [];
  for (const [t, list] of o) {
    const partner = w.get(t) ?? [];
    // with the same count the pairs are in order; with fewer written, the order can't be trusted, so none is compared
    if (partner.length === list.length) list.forEach((r, i) => pairs.push([r, partner[i]]));
    else for (let i = 0; i < list.length; i++) missing.push(t);
  }
  return { pairs, missing };
}

const root = process.env.OLD_VWX?.replace(/^~/, process.env.HOME ?? "");
if (!root) {
  console.log("skip the public 2008 saves (set OLD_VWX to the openvwx-scratch folder)");
} else {
  const walk = (dir: string): string[] => {
    const out: string[] = [];
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) out.push(...walk(p));
      else if (f.endsWith(".vwx")) out.push(p);
    }
    return out;
  };
  const files = [...walk(join(root, "version-samples/vwx/found-2026-12-21")), ...walk(join(root, "public-vwx/brudgers"))].filter((p) => {
    const b = readFileSync(p);
    return Buffer.from(b.subarray(0x0e, 0x3a)).toString("latin1").includes("VW13");
  });
  const per = new Map<number, { pairs: number; same: number; explained: number; other: number; missing: number }>();
  const otherCases: string[] = [];
  let objectsOk = 0;
  for (const p of files) {
    const name = p.split("/").pop()!;
    const bytes = new Uint8Array(readFileSync(p));
    // the writer takes a 2021-layout drawing: the 2008 save is stepped up first, as the export path does
    const w = writeFor2008(exportForAnyYear(bytes, 2021).bytes);
    const orig = cutRecords("narrow", bytes.subarray(0x8ec))!;
    const out = cutRecords("narrow", w.bytes.subarray(0x8ec))!;
    const { pairs, missing } = pairRecords(orig, out);
    for (const [r, o] of pairs) {
      const t = r[0x0d];
      const s = per.get(t) ?? { pairs: 0, same: 0, explained: 0, other: 0, missing: 0 };
      per.set(t, s);
      s.pairs++;
      if (r.length === o.length && r.every((v, i) => v === o[i])) s.same++;
      else {
        const a = oldBody(t, masked(r), undefined, LAYER_2008);
        const b = oldBody(t, masked(o), undefined, LAYER_2008);
        const alike = JSON.stringify(a, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) === JSON.stringify(b, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
        if (alike) s.explained++;
        else {
          s.other++;
          if (otherCases.length < 12) otherCases.push(`${name} type ${t}: ${r.length} bytes`);
        }
      }
    }
    for (const t of missing) {
      const s = per.get(t) ?? { pairs: 0, same: 0, explained: 0, other: 0, missing: 0 };
      per.set(t, s);
      s.missing++;
    }
    // the written file opened again: the same layers, classes and objects as the original (sheet layers are left out)
    const a = openVwx(bytes).doc;
    const b = openVwx(w.bytes).doc;
    const designOnly = (d: typeof a) => d.layers().filter((l) => l.kind === "design");
    const objs = (d: typeof a, ls: ReturnType<typeof designOnly>) => {
      const k = new Map<string, number>();
      for (const l of ls) for (const o of d.objects(l.id)) k.set(o.kind, (k.get(o.kind) ?? 0) + 1);
      return [...k.entries()].sort().map(([x, n]) => `${x}:${n}`).join(" ");
    };
    const same = designOnly(a).map((l) => l.name).join("|") === designOnly(b).map((l) => l.name).join("|") && objs(a, designOnly(a)) === objs(b, designOnly(b)) && a.classes().length === b.classes().length;
    if (same) objectsOk++;
    else check(false, `${name}: opened again with different design layers, classes or objects (${objs(a, designOnly(a))} vs ${objs(b, designOnly(b))})`);
    console.log(`    ${name}: ${pairs.length} records paired, ${missing.length} not written, notes: ${w.notes.length}`);
  }
  console.log("\ntype  pairs  identical  read the same  other  not written");
  for (const [t, s] of [...per.entries()].sort((x, y) => x[0] - y[0])) {
    if (s.pairs + s.missing === 0) continue;
    console.log(`${String(t).padStart(4)}  ${String(s.pairs).padStart(5)}  ${String(s.same).padStart(9)}  ${String(s.explained).padStart(14)}  ${String(s.other).padStart(5)}  ${String(s.missing).padStart(11)}`);
  }
  if (otherCases.length) console.log("other:\n  " + otherCases.join("\n  "));
  check(objectsOk === files.length, `the written files open again with the same design layers, classes and objects (${objectsOk} of ${files.length})`);
  check(files.length > 0, `${files.length} public VW13 saves found under OLD_VWX`);
}

// ---- 4. ROSETTA_DIR: the 2027 sources, stepped to 2021, saved for 2008 (and 2013 and 2010 for comparison) ----
const dir = process.env.ROSETTA_DIR?.replace(/^~/, process.env.HOME ?? "");
if (!dir) {
  console.log("skip the rosetta sources (set ROSETTA_DIR to the vwx-rosetta folder)");
} else {
  const sources = join(dir, "sources");
  const only = process.env.ROSETTA_ONLY;
  const names = readdirSync(sources).filter((n) => n.endsWith(".vwx") && (!only || n.includes(only))).sort();
  const years = ["2013", "2010", "2008"] as const;
  const tally = new Map<string, { same: number; failed: number; lost: Map<string, number>; cases: Map<string, string[]> }>();
  for (const y of years) tally.set(y, { same: 0, failed: 0, lost: new Map(), cases: new Map() });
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
    const stepped = exportForAnyYear(src, 2021).bytes;
    for (const year of years) {
      const t = tally.get(year)!;
      try {
        const bytes = year === "2013" ? writeFor2013(stepped).bytes : year === "2010" ? writeFor2010(stepped).bytes : writeFor2008(stepped).bytes;
        const back = summary(bytes);
        const gone = lost(before.kinds, back.kinds);
        if (back.layers === before.layers && back.classes === before.classes && gone.length === 0) t.same++;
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
  console.log(`\nrosetta: ${names.length} sources saved for 2013, 2010 and 2008 and opened again`);
  console.log("year   same  failed  objects lost by kind");
  for (const [year, t] of tally) console.log(`${year}  ${String(t.same).padStart(5)}  ${String(t.failed).padStart(6)}  ${[...t.lost].map(([k, n]) => `${k}:${n}`).join(" ") || "-"}`);
  if (process.env.VWX_SHOW) {
    for (const [year, t] of tally) for (const [k, list] of t.cases) console.log(`  ${year} ${k}: ${list.slice(0, 12).join(", ")}${list.length > 12 ? ` (+${list.length - 12})` : ""}`);
  }
}

console.log(failures ? `\n${failures} failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
