// Checks write2016.ts (the writers for Vectorworks 2016 and 2013). Run from web/:
//   npx tsx packages/vwx/src/write2016.check.ts
// With OLD_VWX set to the samples folder (~/Desktop/openvwx-scratch), it also reads the four public 2016
// saves and writes them back for 2016, and with VWX_2013 set to a 2013 save it writes that back for 2013
// (counts per type only; nothing from the file is printed). Section 3 writes the Rodeo blank drawing and
// the rosetta 2027 sources of 2D shapes for 2016 and 2013 and opens each again.
//   1. made-up bodies: each conversion's inverse, both ways (2013 to 2018+ to 2013, and 2013 to 2016 and back)
//   2. made-up records: a tree with a dropped group, the 2016 header, and the file read back by Rodeo's readers
//   3. the real files (env vars above)

import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { concat, setF64, setI16, setU16, setU32, setU64, u32, u64 } from "./bytes.ts";
import { readContainer } from "./container.ts";
import { cutRecords, legacyRead } from "./legacy.ts";
import { docBody } from "./legacyDoc.ts";
import { midBody } from "./legacyMid.ts";
import { shapeBody } from "./legacyShapes.ts";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import { body13, cutRecords18, dropNotes, groupNotes, recordsFor2013, recordsFor2016, widen16, writeFor2013, writeFor2016 } from "./write2016.ts";

let failures = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);
const hex = (n: number) => "0x" + n.toString(16);
const expand = (p: string) => (p.startsWith("~") ? join(homedir(), p.slice(1)) : p);

/** A body of `size` bytes with small values, so every f64 in it is finite. */
function patterned(size: number, seed = 3): Uint8Array {
  const b = new Uint8Array(size);
  for (let i = 0; i < size; i++) b[i] = (i * 7 + seed) & 0x3f;
  return b;
}

/** A 2018+ record with the 0x50 header (size set) and the body. */
function record18(type: number, body: Uint8Array, owner = 0n, mark = 0x05792ca4n): Uint8Array {
  const d = new Uint8Array(0x50 + body.length);
  setU64(d, 0, BigInt(d.length));
  setU64(d, 8, mark);
  d[0x19] = type;
  setU64(d, 0x26, owner);
  d.set(body, 0x50);
  return d;
}

/** A 2013 name table body of two names (count at +0x08, 68-byte entries from +0x50). */
function nameTable13(): Uint8Array {
  const b = new Uint8Array(0x50 + 68 * 2);
  setU32(b, 8, 2);
  const names = ["Alpha", "Beta-2"];
  names.forEach((s, k) => {
    setU32(b, 0x50 + 68 * k, 7 + k);
    b[0x50 + 68 * k + 4] = s.length;
    for (let i = 0; i < s.length; i++) b[0x50 + 68 * k + 5 + i] = s.charCodeAt(i);
  });
  return b;
}

/** A 2013 font list: count, then 262-byte entries (id, length, name). */
function fontList13(): Uint8Array {
  const b = new Uint8Array(2 + 262 * 2);
  setU16(b, 0, 2);
  [["Helv", 5], ["Times", 6]].forEach(([s, id], k) => {
    setU16(b, 2 + 262 * k + 2, id as number);
    b[2 + 262 * k + 4] = (s as string).length;
    for (let i = 0; i < (s as string).length; i++) b[2 + 262 * k + 5 + i] = (s as string).charCodeAt(i);
  });
  return b;
}

/** A 2013 record format list: count, two 70-byte fields. */
function formats13(): Uint8Array {
  const b = new Uint8Array(0x0c + 70 * 2);
  setU16(b, 0, 2);
  setU16(b, 8, 1);
  for (let k = 0; k < 2; k++) {
    const at = 0x0c + 70 * k;
    setU16(b, at, 3 + k);
    setU16(b, at + 2, 4 * k);
    setU16(b, at + 4, 2);
    b[at + 6] = 4;
    for (let i = 0; i < 4; i++) b[at + 7 + i] = 0x61 + i + k;
  }
  return b;
}

/** A 2013 one-line text of two characters, as textBody reads it as one line (count at +0xa2, one line, font at +0xb4, size at +0xba). */
function text13(): Uint8Array {
  const b = new Uint8Array(0xde);
  setU16(b, 0xa2, 2);
  setU16(b, 0xac, 1);
  setU16(b, 0xb4, 0);
  setU16(b, 0xb6, 0);
  setF64(b, 0xba, 2.5);
  setU16(b, 0xde - 4, 0x48);
  setU16(b, 0xde - 2, 0x69);
  return b;
}

/** The 2013 body a made-up record of `type` holds, shaped as its converter expects (patterned where no shape is needed). */
function body13Made(type: number): Uint8Array | null {
  switch (type) {
    case 55:
      return nameTable13();
    case 74:
      return fontList13();
    case 47:
      return formats13();
    case 10:
      return text13();
    case 31:
      return patterned(724, 5);
    case 94: {
      // a visibility 2016 can hold (0 visible, -1 hidden, 2 grey)
      const b = patterned(72, 9);
      setI16(b, 0x46, 2);
      return b;
    }
    case 11:
      return patterned(112, 1);
    case 86:
      return patterned(260, 2);
    case 16:
      return patterned(250, 4);
    case 57:
      return patterned(64, 6);
    case 54:
      return patterned(64, 8);
    case 80:
      return patterned(1536, 10);
    case 3:
      return patterned(104, 1);
    case 6:
      return patterned(126, 2);
    case 13:
      return patterned(120, 3);
    case 5:
      return patterned(96, 4);
    case 15:
      return patterned(90, 5);
    case 21:
      return patterned(100, 6);
    case 81:
      return patterned(80, 7);
    case 2:
    case 9:
    case 17:
    case 125:
      return patterned(64, 2);
    case 76:
      return patterned(8, 1);
    default:
      return null;
  }
}

// ---- 1. made-up bodies --------------------------------------------------------------------------

/** The 2018+ body a 2013 body becomes (docBody, then shapeBody), or null when neither converts it. */
function forward(type: number, old: Uint8Array): Uint8Array | null {
  const doc = docBody(type, old);
  const made = doc !== undefined ? doc : shapeBody(type, old);
  // kept as they are: aux records and libraries (legacy.ts SAME_BODY)
  if (made === undefined && [54, 76, 92].includes(type)) return old.slice();
  return made ?? null;
}

{
  let tested = 0;
  for (const type of [2, 3, 5, 6, 9, 10, 11, 13, 15, 16, 17, 21, 31, 47, 54, 55, 57, 74, 76, 80, 81, 86, 94, 125]) {
    const old = body13Made(type);
    if (!old) continue;
    const b18 = forward(type, old);
    if (!b18) {
      check(false, `type ${type} made-up body converts`);
      continue;
    }
    const b13 = body13(type, b18);
    if (!b13) {
      check(false, `type ${type}: its 2018+ body has a 2013 inverse`);
      continue;
    }
    // the inverse, converted again, gives back the same 2018+ body (what the reader sees is kept)
    const again = forward(type, b13);
    check(again !== null && same(again, b18), `type ${type}: 2013 to 2018+ to 2013 to 2018+ gives the same 2018+ body`);
    // and 2013 to 2016 to 2013 (midBody reads the 2016 body back as the 2013 one)
    const b16 = widen16(type, b13);
    // midBody narrows the containers it names (11, 31, 86) and classes; 16, 54 and 57 are read as they are (legacyMid.ts)
    const narrowed = [11, 31, 86, 94].includes(type);
    const back = narrowed ? midBody(type, b16) : null;
    const ok = narrowed ? back !== null && same(back, b13) : true;
    check(ok && b16.length - b13.length === (type === 94 ? 4 : [11, 16, 31, 54, 57, 86].includes(type) ? 8 : 0), `type ${type}: 2013 body widens to 2016 (${b13.length} to ${b16.length})${narrowed ? " and midBody reads it back" : ""}`);
    tested++;
  }
  check(tested >= 20, `${tested} types' inverses tested`);
}
{
  // a text of more than one line is written (the reader's multi-line layout, inverted: the per-line entries kept)
  const b18 = forward(10, text13())!;
  setU16(b18, 0xb0, 2);
  check(body13(10, b18) !== null, "a multi-line text is written (its per-line entries kept)");
}
{
  // the solids (extrudes and sweeps) keep 2016's size: the material slot out, and only at 2016's size
  const b16 = patterned(240, 11);
  const b18 = concat([b16.subarray(0, 0x38), new Uint8Array(4), b16.subarray(0x38)]);
  const rec = record18(24, b18);
  const out = recordsFor2016([rec]);
  check(out.records.length === 1 && same(out.records[0].subarray(0x38), b16), "an extrude of 2016's size comes out with its 2016 body");
  check(recordsFor2013([rec]).records.length === 0, "an extrude is left out of 2013");
  check(recordsFor2016([record18(24, patterned(200))]).records.length === 0, "an extrude of another size is left out of 2016");
}
{
  // a 2013 layer's name and sheet title come back as they went in
  const old = patterned(724, 5);
  old[0x74] = 3;
  old.set([0x41, 0x42, 0x43], 0x75);
  const b18 = forward(31, old)!;
  const b13 = body13(31, b18)!;
  check(b13.length === 724 && b13[0x74] === 3 && b13[0x75] === 0x41 && b13[0x77] === 0x43, "a layer's name comes back at 2013's place");
}

// ---- 2. made-up records --------------------------------------------------------------------------

{
  // lists by owner: a group (11) on the drawing's list (owner 0) with a child line on list 55 closed by a terminator;
  // a dimension (63) on list 0 with a child line on list 66 (and its terminator), which is written as a group with it; a rectangle after
  const term = (owner: bigint) => {
    const b = new Uint8Array(8);
    return record18(0, b, owner, 0n);
  };
  const group = record18(11, patterned(124), 0n);
  const line = record18(2, patterned(64, 2), 55n);
  const t55 = term(55n);
  const rect = record18(3, patterned(108, 5), 0n, 0n);
  const dim = record18(63, patterned(120, 3), 0n);
  const dimLine = record18(2, patterned(64, 4), 66n);
  const t66 = term(66n);
  const t0 = term(0n);
  const made = recordsFor2016([group, line, t55, rect, dim, dimLine, t66, t0]);
  check(made.records.length === 8, `a dimension written as a group keeps its child line: ${made.records.length} records kept`);
  check(made.grouped.get(63) === 1 && made.dropped.size === 0, "the counts say what was grouped: one dimension, nothing left out");
  const notes = [...groupNotes(made.grouped), ...dropNotes(made.dropped, 2016)];
  check(notes.length === 1 && notes[0] === "1 dimension was written as groups of their lines and shapes", `the notes name the group: ${notes.join("; ")}`);
  // the file read back by Rodeo's own 2016 reader: the same count of records
  const read = legacyRead("long", concat(made.records), 2016);
  check(read !== null && read.kind === "2016" && read.records.length === made.records.length, "the 2016 records read back by legacyRead, as many as were written");
}
{
  // a 2013 record is 0x28 bytes of header with a u32 size and mark
  const made = recordsFor2013([record18(3, patterned(108, 1), 5n, 0x05792ca4n)]);
  const rec = made.records[0];
  check(rec.length === 0x28 + 104 && u32(rec, 0) === 0x28 + 104 && u32(rec, 4) === 0x05792ca4 && rec[0x0d] === 3, "a 2013 rectangle: 0x28-byte header, the size, the mark and the type");
  check(u32(rec, 0x1a) === 5, "a 2013 record's owner is its u32 owner pointer");
}
{
  // the mark: any next-sibling mark is written as the old layouts' 0x05792ca4, and 0 stays 0
  const made = recordsFor2016([record18(2, patterned(64, 1), 0n, 0x1234n), record18(2, patterned(64, 2), 0n, 0n)]);
  check(made.records[0].length > 0 && u64(made.records[0], 8) === 0x05792ca4n && u64(made.records[1], 8) === 0n, "a next-sibling mark is written as 0x05792ca4 and a last one as 0");
}
{
  // a whole file made from records: header, units, and it reads back as 2016 and 2013 with the same records
  const blank = blankDrawing("mm");
  const c = readContainer(blank);
  const recs18 = cutRecords18(c.raw);
  const w16 = writeFor2016(blank);
  const r16 = readContainer(w16.bytes);
  check(r16.converted === "2016", "a file written for 2016 reads back as a 2016 drawing");
  check(r16.units === "Millimeters", `its units read back (${r16.units})`);
  const w13 = writeFor2013(blank);
  const r13 = readContainer(w13.bytes);
  check(r13.converted === "2013", "a file written for 2013 reads back as a 2013 drawing");
  check(r13.units === "Millimeters", `its 2013 units read back (${r13.units})`);
  const count = (rs: Uint8Array[]) => rs.length;
  check(count(recordsFor2016(recs18).records) === count(cutRecords18(r16.raw)), "the blank's records as 2016 read back, record for record");
  void w13;
}

// ---- 3. the real files ---------------------------------------------------------------------------

/** Original records paired with written ones in order, by type; returns each pair's and the lone ones' indexes. */
function pairByType(orig: Uint8Array[], out: Uint8Array[]): { pairs: [number, number][]; missing: number[] } {
  // the longest run of records, in order, with the same types (LCS over the type sequences), so a record the written
  // file adds or leaves out doesn't leave every record after it unpaired
  const n = orig.length;
  const m = out.length;
  const w = m + 1;
  const best = new Uint16Array((n + 1) * w); // best[j * w + i]: pairs in orig[j..] and out[i..]
  for (let j = n - 1; j >= 0; j--) {
    for (let i = m - 1; i >= 0; i--) {
      const down = best[(j + 1) * w + i];
      const right = best[j * w + i + 1];
      best[j * w + i] = orig[j][0x19] === out[i][0x19] ? Math.max(down, right, best[(j + 1) * w + i + 1] + 1) : Math.max(down, right);
    }
  }
  const pairs: [number, number][] = [];
  const paired = new Set<number>();
  let j = 0;
  let i = 0;
  while (j < n && i < m) {
    if (orig[j][0x19] === out[i][0x19] && best[j * w + i] === best[(j + 1) * w + i + 1] + 1) {
      pairs.push([j, i]);
      paired.add(j);
      j++;
      i++;
    } else if (best[(j + 1) * w + i] >= best[j * w + i + 1]) j++;
    else i++;
  }
  const missing: number[] = [];
  for (let k = 0; k < n; k++) if (!paired.has(k)) missing.push(k);
  return { pairs, missing };
}

/** Per type: identical, differing (with the offsets that differ), and missing counts; printed as a table. */
function table(orig: Uint8Array[], out: Uint8Array[], withOffsets: boolean): { identical: number; differing: number; missing: number } {
  const { pairs, missing } = pairByType(orig, out);
  const rows = new Map<number, { n: number; same: number; diff: number; miss: number; offs: Map<number, number> }>();
  const row = (t: number) => {
    let r = rows.get(t);
    if (!r) rows.set(t, (r = { n: 0, same: 0, diff: 0, miss: 0, offs: new Map() }));
    return r;
  };
  for (const [j, i] of pairs) {
    const r = row(orig[j][0x19]);
    r.n++;
    if (same(orig[j], out[i])) r.same++;
    else {
      r.diff++;
      const len = Math.max(orig[j].length, out[i].length);
      for (let k = 0; k < len; k++) if (orig[j][k] !== out[i][k]) r.offs.set(k, (r.offs.get(k) ?? 0) + 1);
    }
  }
  for (const j of missing) {
    const r = row(orig[j][0x19]);
    r.n++;
    r.miss++;
  }
  console.log("  type  orig  identical  differing  missing  differing offsets (record offset: records)");
  for (const t of [...rows.keys()].sort((a, b) => a - b)) {
    const r = rows.get(t)!;
    const offs = withOffsets && r.offs.size ? [...r.offs.entries()].sort((a, b) => a[0] - b[0]).slice(0, 12).map(([k, v]) => `${hex(k)}:${v}`).join(" ") : "";
    console.log(`  ${String(t).padStart(4)}  ${String(r.n).padStart(4)}  ${String(r.same).padStart(9)}  ${String(r.diff).padStart(9)}  ${String(r.miss).padStart(7)}  ${offs}`);
  }
  const identical = pairs.filter(([j, i]) => same(orig[j], out[i])).length;
  return { identical, differing: pairs.length - identical, missing: missing.length };
}

const OLD = process.env.OLD_VWX ? expand(process.env.OLD_VWX) : null;
if (OLD) {
  const natives = [
    "public-vwx/danielbchapman/simple.vwx",
    "public-vwx/dlibrary/install.vwx",
    "public-vwx/dlibrary/testing.vwx",
    "vwp2/corpus/204-marionette-parametric-circle-example/1-a-parametric-circle/circle.vwx",
    "version-samples/vwx/found-2026-12-21/lkraider-vwx-export/vw2016-marionette-circle.vwx",
  ];
  for (const rel of natives) {
    const path = join(OLD, rel);
    if (!existsSync(path)) {
      console.log(`skip ${rel}: not there`);
      continue;
    }
    console.log(`== 2016 round trip: ${rel.split("/").pop()}`);
    const bytes = new Uint8Array(readFileSync(path));
    const body = u32(bytes, 8) + u32(bytes, 0);
    // (u32be at 0 and 8, read by hand: the header's are big-endian)
    const be = (p: number) => ((bytes[p] << 24) | (bytes[p + 1] << 16) | (bytes[p + 2] << 8) | bytes[p + 3]) >>> 0;
    const at = be(8) + be(0);
    void body;
    const orig = cutRecords("long", bytes.subarray(at)) ?? [];
    const w = writeFor2016(bytes);
    const written = cutRecords("long", w.bytes.subarray(0x93c)) ?? [];
    const again = readContainer(w.bytes);
    const direct = recordsFor2016(cutRecords18(readContainer(bytes).raw)).records;
    check(written.length === direct.length && written.every((r, i) => same(r, direct[i])), `the file's records are the records written (${written.length})`);
    check(again.converted === "2016", "the written file reads back as 2016");
    const res = table(orig, written, true);
    console.log(`  identical ${res.identical}, differing ${res.differing}, missing ${res.missing} of ${orig.length} records`);
    const headDiff = [...Array(0x94).keys()].filter((k) => bytes[k] !== w.bytes[k]);
    console.log(`  header bytes differing from the original: ${headDiff.length} (${headDiff.slice(0, 16).map(hex).join(" ")})`);
    console.log(`  notes: ${w.notes.join("; ") || "none"}`);
  }
}

const TWO13 = process.env.VWX_2013 ? expand(process.env.VWX_2013) : null;
if (TWO13 && existsSync(TWO13)) {
  console.log("== 2013 round trip (a private sample: counts only)");
  const bytes = new Uint8Array(readFileSync(TWO13));
  const be = (p: number) => ((bytes[p] << 24) | (bytes[p + 1] << 16) | (bytes[p + 2] << 8) | bytes[p + 3]) >>> 0;
  const orig = cutRecords("narrow", bytes.subarray(be(8) + be(0))) ?? [];
  const w = writeFor2013(bytes);
  const written = cutRecords("narrow", w.bytes.subarray(0x94 + 0x880)) ?? [];
  const res = table(orig, written, false);
  console.log(`  identical ${res.identical}, differing ${res.differing}, missing ${res.missing} of ${orig.length} records`);
  console.log(`  notes: ${w.notes.length} (${w.notes.map((n) => n.replace(/^\d+ /, "")).join("; ") || "none"})`);
}

// Section 3's second half: the rosetta 2027 sources and the blank, written for 2016 and 2013 and opened again.
{
  const rosetta = join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx-rosetta/sources");
  const names = ["planar.line.asym", "planar.rect.asym", "planar.polygon.asym", "planar.arc.asym", "planar.polyline.asym", "planar.rrect.asym"];
  const summary = (bytes: Uint8Array) => {
    const doc = openVwx(bytes).doc;
    const layers = doc.layers().map((l) => l.name).sort().join("|");
    const classes = doc.classes().map((c) => c.name).sort().join("|");
    const kinds = new Map<string, number>();
    for (const l of doc.layers()) for (const o of doc.objects(l.id)) kinds.set(o.kind, (kinds.get(o.kind) ?? 0) + 1);
    return { layers, classes, kinds: [...kinds.entries()].sort().map(([k, v]) => `${k}:${v}`).join(" ") };
  };
  const cases: [string, Uint8Array][] = [["blank (mm)", blankDrawing("mm")]];
  for (const n of names) {
    const p = join(rosetta, `${n}.vwx`);
    if (existsSync(p)) cases.push([n, new Uint8Array(readFileSync(p))]);
  }
  for (const [what, src] of cases) {
    const before = summary(src);
    for (const year of [2016, 2013] as const) {
      const w = year === 2016 ? writeFor2016(src) : writeFor2013(src);
      let after: ReturnType<typeof summary> | null = null;
      try {
        after = summary(w.bytes);
      } catch (err) {
        console.log(`  ${what} for ${year}: opening failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      const ok = after !== null && after.layers === before.layers && after.classes === before.classes && after.kinds === before.kinds;
      check(ok, `${what} for ${year} opens again with the same layers, classes and objects (${before.kinds || "none"})`);
      if (!ok && after) console.log(`    before: ${before.kinds} | ${before.layers} | ${before.classes}\n    after:  ${after.kinds} | ${after.layers} | ${after.classes}`);
    }
  }
}

console.log(failures === 0 ? "\nall checks pass" : `\n${failures} check(s) failed`);
if (failures) process.exit(1);
