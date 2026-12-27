// Node check of saving for an older Vectorworks. Run from web/: npx tsx packages/vwx/src/yearExport.check.ts
// Needs no file: a blank drawing (Vectorworks 2026 layout) goes down to each year and opens again,
// and each rule moves the bytes of a made-up record the way FORMAT.md §1.5 says, every other byte
// kept in its order. The rules themselves were measured against Vectorworks' own exports (the
// public rosetta corpus), which this check doesn't hold.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { blankDrawing } from "./blank.ts";
import { concat, encodeUtf16, setU16, setU32, u32be } from "./bytes.ts";
import { readContainer, writeContainer } from "./container.ts";
import { openVwx } from "./index.ts";
import { exportForYear, exportForYearUnchecked, fileYear, headerForYear, madeHeader, recordsForYear, VWX_EXPORT_YEARS, type YearReport } from "./yearExport.ts";

const HEAD = 0x50;

/** `n` bytes, none zero, each different from its neighbours, so a moved byte shows. */
function filler(n: number, seed: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = 1 + ((seed + i * 7) % 250);
  return out;
}

/** A record of `type` over `body`. */
function record(type: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(HEAD + body.length);
  setU32(out, 0, out.length);
  out[0x19] = type;
  out.set(body, HEAD);
  return out;
}

/** A `u32 length + UTF-16` text. */
function text(s: string): Uint8Array {
  const chars = encodeUtf16(s);
  const out = new Uint8Array(4 + chars.length);
  setU32(out, 0, chars.length);
  out.set(chars, 4);
  return out;
}

const newReport = (): YearReport => ({ unfit: new Map(), undetermined: new Map(), flaggedPlugins: 0 });

/** The body of the one record `rec` taken from year `from` to year `to`. */
function down(type: number, body: Uint8Array, from: number, to: number, report = newReport()): Uint8Array {
  const [made] = recordsForYear([record(type, body)], from, to, report);
  assert.equal(new DataView(made.buffer, made.byteOffset).getUint32(0, true), made.length, "the record's size is its length");
  assert.equal(made[0x19], type);
  return made.subarray(HEAD);
}

const cutRecords = (raw: Uint8Array): Uint8Array[] => {
  const out: Uint8Array[] = [];
  for (let p = 0; p < raw.length; ) {
    const size = new DataView(raw.buffer, raw.byteOffset).getUint32(p, true);
    out.push(raw.subarray(p, p + size));
    p += size;
  }
  return out;
};

// ---- the years, and a file's own year ----------------------------------------------------------------

// the years the lead's merge writes: 2023 to 2026 from the year steps, and the older years through oldYearExport.ts
assert.deepEqual([...VWX_EXPORT_YEARS], [2008, 2010, 2013, 2016, 2017, 2018, 2019, 2021, 2022, 2023, 2024, 2025, 2026]);
const blank = blankDrawing("mm");
assert.equal(fileYear(blank), 2026, "a new drawing says format 228, which is 2026");
{
  const native = blank.slice();
  native[0x36] = 0;
  native[0x37] = 232;
  assert.equal(fileYear(native), 2027, "the format number wins over the version text");
  native[0x37] = 99;
  assert.equal(fileYear(native), null, "a format number never seen names no year");
  assert.equal(fileYear(new Uint8Array(8)), null);
}
// a drawing Rodeo started before 2026-12-05: format 0, its own version text, records in the 2026 layout
const oldMade = blank.slice();
oldMade[0x36] = 0;
oldMade[0x37] = 0;
oldMade.fill(0, 0x0e, 0x20);
oldMade.set(new TextEncoder().encode("VW31.2.0 VW31.2.0"), 0x0e);
oldMade.set(new TextEncoder().encode("BUILD: 834101"), 0x62);
oldMade[0xa58] = 0;
assert.equal(fileYear(oldMade), 2026, "format 0 falls back to the version text: VW31 is 2026");
{
  const made = madeHeader(oldMade.subarray(0, 2676))!;
  assert.ok(made, "an old Rodeo header is made a 2026 one");
  assert.equal((made[0x36] << 8) | made[0x37], 228, "format 228");
  assert.equal(new TextDecoder().decode(made.subarray(0x0e, 0x1d)), "VectorWorks 228");
  assert.ok(made.subarray(0x60, 0x90).every((b) => b === 0), "no BUILD text, as in an exported file");
  assert.equal(made[0xa58], 7, "the 2026 settings byte");
  assert.equal(madeHeader(blank.subarray(0, 2676)), null, "a header with a format number is left as it is");
  const fixed = exportForYear(oldMade, 2026);
  assert.deepEqual(fixed.notes, []);
  assert.equal((fixed.bytes[0x36] << 8) | fixed.bytes[0x37], 228, "saved for 2026, an old Rodeo drawing says format 228");
  assert.deepEqual(readContainer(fixed.bytes).raw, readContainer(oldMade).raw, "its records are as they were");
  assert.equal(u32be(fixed.bytes, 0x54), fixed.bytes.length, "the header's file size");
  const opened = openVwx(oldMade, "old.vwx").doc;
  assert.equal((opened.header[0x36] << 8) | opened.header[0x37], 228, "opened, it gets the 2026 header too");
  assert.equal(fileYear(opened.toBytes()), 2026);
}
console.log("ok  a drawing Rodeo started before says format 0: its header is made a 2026 one");
console.log("ok  a file's year comes from its format number, or from its saved-with version");

// ---- a whole drawing ----------------------------------------------------------------------------------

{
  const same = exportForYear(blank, 2026);
  assert.equal(same.bytes, blank, "a 2026 drawing saved for 2026 is the same bytes");
  assert.deepEqual(same.notes, [], "nothing to say: it is the year asked for");
  assert.equal(fileYear(exportForYear(blank, 2022).bytes), 2022, "2022 is stepped to from 2026 by the year steps");
  assert.throws(() => exportForYear(blank, 2031), /doesn't step drawings down to Vectorworks 2031/);
  const unknown = blank.slice();
  unknown[0x37] = 99;
  assert.throws(() => exportForYear(unknown, 2023), /doesn't say which Vectorworks/);
  const newer = oldMade.slice();
  newer.set(new TextEncoder().encode("VW24.0.0 VW33.0.0\0"), 0x0e);
  assert.throws(() => exportForYear(newer, 2023), /newer than Rodeo can save back from/);
}

const before = openVwx(blank, "blank.vwx").doc;
// body sizes by year: layer (31), view settings (43), wall and slab components (69), wall, slab and roof styles (102, 107, 127)
const yearSizes: Record<number, Record<number, number>> = {
  2025: { 31: 636, 43: 271, 69: 296, 102: 749, 107: 749, 127: 837 },
  2024: { 31: 618, 43: 253, 69: 296, 102: 749, 107: 749, 127: 837 },
  2023: { 31: 618, 43: 253, 69: 296, 102: 683, 107: 683, 127: 771 },
};
for (const [year, format] of [[2025, 223], [2024, 220], [2023, 217]] as const) {
  const { bytes, notes } = exportForYear(blank, year);
  assert.deepEqual(notes, [], `nothing to say about a blank drawing saved for ${year}`);
  assert.equal(new TextDecoder().decode(bytes.subarray(0x0e, 0x0e + 15)), `VectorWorks ${format}`);
  assert.ok(bytes.subarray(0x0e + 15, 0x20).every((b) => b === 0), "the version text is zero to its end");
  assert.equal((bytes[0x36] << 8) | bytes[0x37], format, "the format number");
  assert.ok(bytes.subarray(0x60, 0x90).every((b) => b === 0), "no BUILD text, as in an exported file");
  assert.equal(bytes[0xa58], 0);
  assert.equal(u32be(bytes, 0x54), bytes.length, "the header's file size");
  assert.equal(fileYear(bytes), year);
  // the records the year lays out differently (layer, view settings, wall and slab components, style
  // settings) are the year's size; every other record is the blank's own
  const was = cutRecords(readContainer(blank).raw);
  const now = cutRecords(readContainer(bytes).raw);
  assert.equal(now.length, was.length);
  now.forEach((rec, i) => {
    const size = yearSizes[year][rec[0x19]];
    if (size !== undefined) assert.equal(rec.length - HEAD, size, `a type ${rec[0x19]} record's size in ${year}`);
    else assert.deepEqual(rec, was[i], `record ${i} (type ${rec[0x19]}) passes through`);
  });
  // and it opens: the same layer, class and (no) objects
  const after = openVwx(bytes, "older.vwx").doc;
  assert.deepEqual(after.layers().map((l) => [l.name, l.kind, l.scale]), before.layers().map((l) => [l.name, l.kind, l.scale]));
  assert.deepEqual(after.classes().map((c) => c.name), before.classes().map((c) => c.name));
  assert.equal(after.objects(after.layers()[0].id).length, 0);
  // going on down from the result is the same as going straight there
  if (year === 2025) assert.deepEqual(exportForYear(bytes, 2023).bytes, exportForYear(blank, 2023).bytes);
}
console.log("ok  a blank drawing saved for 2025, 2024 and 2023 has the year's header and layer, and opens");

{
  const header22 = headerForYear(readContainer(blank).header, 2022);
  assert.equal(new TextDecoder().decode(header22.subarray(0x0e, 0x0e + 15)), "VectorWorks 214", "a 2022 file says format 214");
  assert.equal((header22[0x36] << 8) | header22[0x37], 214);
  assert.equal(fileYear(header22), 2022);
  assert.equal(header22[0xa58], 0, "no 2026 settings byte in a 2022 file");
}
{
  const header = headerForYear(readContainer(blank).header, 2026);
  assert.equal(new TextDecoder().decode(header.subarray(0x0e, 0x0e + 15)), "VectorWorks 228");
  const kept = readContainer(blank).header.slice();
  kept[0xa58] = 7;
  assert.equal(headerForYear(kept, 2026)[0xa58], 7, "the 2026 setting stays in a 2026 file");
  assert.equal(headerForYear(kept, 2025)[0xa58], 0, "and goes from an older one");
}

// ---- layers (31) ---------------------------------------------------------------------------------------

/** A layer body in the 2026 layout: 18 bytes before the elevation, no u16 after the height, kind and name 16 on. */
function layer2026(name: string): Uint8Array {
  const body = concat([filler(0x1ac, 3), new Uint8Array(18), filler(16, 9), filler(0x1fc - 0x1ce, 40), new Uint8Array([1]), filler(0x252 - 0x1fd, 77), text(name), text(""), filler(4, 5)]);
  return body;
}
{
  const body = layer2026("Design Layer-1");
  const y2025 = down(31, body, 2026, 2025);
  assert.deepEqual(y2025, concat([body.subarray(0, 0x1ce), new Uint8Array(2), body.subarray(0x1ce)]), "2025 has a u16 after the height");
  const y2024 = down(31, body, 2026, 2024);
  assert.deepEqual(y2024, concat([body.subarray(0, 0x1ac), body.subarray(0x1be, 0x1ce), new Uint8Array(2), body.subarray(0x1ce)]), "2024 has no 18 bytes before the elevation");
  assert.equal(y2024[0x1ec], 1, "the kind byte is where 2024 keeps it");
  assert.deepEqual(down(31, body, 2026, 2023), y2024, "2023's layer is 2024's");
  assert.deepEqual(down(31, body, 2027, 2026), body, "2027's layer is 2026's");
  // a layer already in the 2024 layout inside a newer drawing is left alone, and counted
  const report = newReport();
  assert.deepEqual(down(31, y2024, 2026, 2023, report), y2024);
  assert.equal(report.unfit.get(31), 1, "once, though two of the steps have a layer rule");
}
console.log("ok  layers: the u16 after the height comes back for 2025, the 18 bytes go for 2024");

// ---- view settings (43) ----------------------------------------------------------------------------------

{
  const body = concat([filler(0xe0, 11), new Uint8Array(18), filler(8, 21), new Uint8Array([7, 0, 0, 0]), filler(40, 31)]);
  const y2025 = down(43, body, 2026, 2025);
  assert.deepEqual(y2025, concat([body.subarray(0, 0xfa), body.subarray(0xfe)]), "2025 has no u32 after the two");
  assert.deepEqual(down(43, body, 2026, 2024), concat([body.subarray(0, 0xe0), body.subarray(0xf2, 0xfa), body.subarray(0xfe)]), "2024 has no 18 bytes either");
  assert.deepEqual(down(43, body, 2027, 2026), body);
}
console.log("ok  view settings: the u32 goes for 2025, the 18 bytes for 2024");

// ---- components (69) ---------------------------------------------------------------------------------------

{
  const block = (seed: number, number: number): Uint8Array => {
    const b = filler(296, seed);
    setU16(b, 0x80, number);
    return b;
  };
  const count = new Uint8Array([2, 0]);
  const body = concat([count, block(1, 0), block(90, 1), count]);
  const y2025 = down(69, body, 2026, 2025);
  const older = (b: Uint8Array): Uint8Array => concat([b.subarray(0, 0x80), b.subarray(0x82)]);
  assert.deepEqual(y2025, concat([count, older(block(1, 0)), older(block(90, 1))]), "each block loses its number, and the count after the last goes");
  assert.equal(y2025.length, 2 + 294 * 2);
  assert.deepEqual(down(69, body, 2026, 2023), y2025);
  const report = newReport();
  assert.deepEqual(down(69, y2025, 2026, 2025, report), y2025, "components already as 2025 keeps them are left");
  assert.equal(report.unfit.get(69), 1);
}
console.log("ok  components: 296-byte blocks become 294-byte ones for 2025");

{
  // 2023 (294-byte blocks) to 2022 (284): 10 bytes out of each block, from +0x82. Block 2 has a 3 there
  // that 2022 drops, as the 2022 saves show; the nine bytes after it must be zero or the block is left.
  const block = (seed: number, first: number): Uint8Array => {
    const b = new Uint8Array(294);
    b.set(filler(0x82, seed), 0);
    b[0x82] = first;
    return b;
  };
  const count = new Uint8Array([2, 0]);
  const body = concat([count, block(1, 0), block(90, 3)]);
  const y2022 = down(69, body, 2023, 2022);
  const cut = (b: Uint8Array): Uint8Array => concat([b.subarray(0, 0x82), b.subarray(0x8c)]);
  assert.deepEqual(y2022, concat([count, cut(block(1, 0)), cut(block(90, 3))]), "2022: each 294-byte block loses 10 bytes from +0x82");
  assert.equal(y2022.length, 2 + 284 * 2);
  assert.deepEqual(down(69, concat([count, block(1, 0), block(90, 3)]), 2025, 2022), y2022, "2025 keeps the 2023 blocks, so 2022 is the same from there");
  const report = newReport();
  const left = concat([count, block(1, 0)]);
  left[2 + 0x86] = 7; // a non-zero byte in the nine after the cut
  assert.deepEqual(down(69, left, 2023, 2022, report), left, "a block with a byte set where the cut's zeros should be is left as it is");
  assert.equal(report.unfit.get(69), 1);
}
{
  // the default wall, slab and roof styles (102, 107, 127) go to their 2022 bodies; any other style is left and counted as unfit
  const wall23 = new Uint8Array(683);
  for (const [p, v] of [[0x10, 0xc0], [0x11, 0x62], [0x12, 0x40], [0x13, 0x01], [0x17, 0x02], [0x1b, 0x02], [0x1d, 0x01], [0x1e, 0x01], [0x20, 0x01], [0x21, 0x01], [0x22, 0x01], [0x24, 0x01], [0x30, 0x01], [0x8b, 0x01], [0xe5, 0x01], [0x199, 0x01], [0x19a, 0x02], [0x1c8, 0x01], [0x1e2, 0x01], [0x1f4, 0x01], [0x20e, 0x01], [0x24c, 0x01], [0x24e, 0x01], [0x24f, 0xff], [0x250, 0xff], [0x25f, 0x01], [0x263, 0x01]]) wall23[p] = v;
  const wall22 = new Uint8Array(450);
  for (const [p, v] of [[0x10, 0xc0], [0x11, 0x62], [0x12, 0x40], [0x13, 0x01], [0x17, 0x02], [0x1b, 0x02], [0x1d, 0x01], [0x1e, 0x01], [0x20, 0x01], [0x21, 0x01], [0x22, 0x01], [0x24, 0x01], [0x30, 0x01], [0x8b, 0x01], [0xe5, 0x01], [0x199, 0x01], [0x19e, 0x01], [0x1a2, 0x01]]) wall22[p] = v;
  const style = record(102, wall23);
  assert.deepEqual(down(102, wall23, 2023, 2022), wall22, "the default 2023 wall style is the 2022 one (450 bytes)");
  assert.deepEqual(down(107, wall23, 2023, 2022), wall22, "and so is the default slab");
  const wall21 = new Uint8Array(74);
  for (const [p, v] of [[0x0c, 0xcc], [0x0d, 0xcc], [0x0e, 0xcc], [0x0f, 0xcc], [0x10, 0xcc], [0x11, 0x0c], [0x12, 0x63], [0x13, 0x40], [0x14, 0x01], [0x18, 0x02], [0x1c, 0x02], [0x1e, 0x01], [0x1f, 0x01], [0x21, 0x01], [0x22, 0x01], [0x23, 0x01], [0x25, 0x01]]) wall21[p] = v;
  assert.deepEqual(down(102, wall22, 2022, 2021), wall21, "the default 2022 wall is the 2021 one (74 bytes, as base-sheet-2021 and RoadCaseTool hold it)");
  const custom23 = wall23.slice();
  custom23[0x30] = 0x02;
  const custom = record(102, custom23);
  const customReport = newReport();
  assert.equal(recordsForYear([custom], 2023, 2022, customReport)[0], custom, "a style that is not the default is left as it is");
  assert.equal(customReport.unfit.get(102), 1, "and counted as not laid out as the year above");
  const wall = record(68, filler(900, 3));
  const report = newReport();
  const out = recordsForYear([style, wall], 2023, 2022, report);
  assert.deepEqual(out[0].subarray(0x50), wall22, "the default style is the 2022 body");
  assert.deepEqual([...report.undetermined], [[68, 1]], "a wall is counted as undetermined");
  const from27 = newReport();
  recordsForYear([wall], 2027, 2022, from27);
  assert.deepEqual([...from27.undetermined], [[68, 1]], "a wall is counted once on the way to 2022");
  assert.deepEqual([...from27.unfit], [[68, 1]], "and one that isn't laid out as a wall is left at the steps before it");
  // 2022 changes no other type it has a rule for: a layer, view settings and a viewport pass through as 2023 has them
  const layer = record(31, filler(618, 4));
  const view = record(43, filler(253, 8));
  const vp = record(122, filler(758, 2));
  const kept = newReport();
  assert.deepEqual(recordsForYear([layer, view, vp], 2023, 2022, kept), [layer, view, vp]);
  assert.equal(kept.unfit.size, 0);
}
console.log("ok  2022: components lose 10 bytes from +0x82 (the nine after must be zero); the default styles go to their 2022 bodies, other styles and walls are left and counted");

// ---- viewports (122) -----------------------------------------------------------------------------------------

{
  // one layer and one class in the list that ends the record
  const list = concat([new Uint8Array([0, 0, 1, 0, 1, 0]), filler(16, 61)]);
  const body = concat([filler(0xe0, 2), new Uint8Array([7, 0, 0, 0, 0, 0]), filler(0x282 - 0xe6, 17), new Uint8Array(18), filler(0x300 - 0x294, 29), new Uint8Array(4), list]);
  assert.equal(body.length, 0x304 + list.length);
  const y2025 = down(122, body, 2026, 2025);
  assert.deepEqual(y2025, concat([body.subarray(0, 0xe0), body.subarray(0xe6)]), "2025 has no 6 bytes at +0xe0");
  const y2024 = down(122, body, 2026, 2024);
  assert.deepEqual(y2024, concat([body.subarray(0, 0xe0), body.subarray(0xe6, 0x282), body.subarray(0x294)]), "2024 has no 18 bytes before the scale");
  const y2023 = down(122, body, 2026, 2023);
  assert.deepEqual(y2023, concat([body.subarray(0, 0xe0), body.subarray(0xe6, 0x282), body.subarray(0x294, 0x300), list]), "2023 has no 4 bytes before the list");
  assert.deepEqual(y2023.subarray(0x2e8), list, "the list starts at +0x2e8 in 2023");
}
console.log("ok  viewports: 6, 18 and 4 bytes go for 2025, 2024 and 2023");

// ---- styles (102, 107, 127) ------------------------------------------------------------------------------------

/** A 2027 style: `flag` at +0x32, the closure's name twice, `between` bytes between the two and a 66-byte tail. */
function style2027(flag: number, name: string, between: number): { body: Uint8Array; head: Uint8Array; mid: Uint8Array; tail: Uint8Array } {
  const head = filler(0x28, 5);
  const mid = filler(between, 50);
  const tail = filler(66, 120);
  const body = concat([head, new Uint8Array(4), filler(6, 200), new Uint8Array([flag, 1, 0]), text(name), mid, text(name), tail]);
  return { body, head, mid, tail };
}
for (const type of [102, 107, 127]) {
  for (const [flag, name] of [[1, "Wall Closure-1"], [0, "Zo"]] as const) {
    const { body, head, mid, tail } = style2027(flag, name, 571);
    const six = filler(6, 200);
    const y2026 = down(type, body, 2027, 2026);
    assert.deepEqual(y2026, concat([head, six, new Uint8Array([flag, 1, 0]), text(name), mid, text(name), tail.subarray(0, 7), tail.subarray(8)]), `${type}: 2026 has 4 bytes fewer at +0x28 and one fewer in the tail`);
    const y2025 = down(type, body, 2027, 2025);
    assert.deepEqual(y2025, concat([head, six, new Uint8Array([flag ? 0 : 1, 0, 1, 0]), text(name), mid, text(name), tail.subarray(0, 6), tail.subarray(8)]), `${type}: 2025 has the flag as a u16 holding the opposite, and no flag byte in the tail`);
    assert.deepEqual(down(type, body, 2027, 2024), y2025, `${type}: 2024's style is 2025's`);
    const y2023 = down(type, body, 2027, 2023);
    assert.deepEqual(y2023, concat([head, six, new Uint8Array([flag ? 0 : 1, 0]), mid, tail.subarray(0, 6), tail.subarray(8)]), `${type}: 2023 has neither closure name`);
    assert.equal(body.length - y2023.length, 7 + 2 * (4 + 2 * name.length));
  }
}
{
  // the default style is 754 bytes in 2027 and 683 in 2023, as in every drawing measured
  const { body } = style2027(1, "Wall Closure-1", 571);
  assert.equal(body.length, 754);
  assert.equal(down(102, body, 2027, 2026).length, 749);
  assert.equal(down(102, body, 2027, 2025).length, 749);
  assert.equal(down(102, body, 2027, 2023).length, 683);
  const report = newReport();
  const y2023 = down(102, body, 2027, 2023);
  assert.deepEqual(down(102, y2023, 2027, 2023, report), y2023, "a style with no closure name is left");
  assert.equal(report.unfit.get(102), 1, "and counted once");
}
console.log("ok  styles: 4 bytes and a tail byte go for 2026, the flag turns over for 2025, both closure names go for 2023");

// ---- symbol definitions (16) and plug-in objects (86) ------------------------------------------------------------

{
  const a = new Uint8Array([1]);
  const d = filler(8, 140);
  const b = new Uint8Array([0x81, 0, 0, 0, 0, 0, 0, 0]);
  const c = new Uint8Array([9]);

  const symbolHead = filler(0x112, 8);
  const symbol = concat([symbolHead, a, d, b, c]);
  assert.equal(symbol.length, 292);
  assert.deepEqual(down(16, symbol, 2027, 2026), concat([symbolHead, b, c, a, d]), "2026 keeps B and C before A and D");
  const symbol2025 = down(16, symbol, 2027, 2025);
  assert.deepEqual(symbol2025, concat([symbolHead, b, c, new Uint8Array([0x81]), new Uint8Array(10)]), "2025 has B again and 10 bytes where A and D were");
  assert.equal(symbol2025.length, 294);
  assert.deepEqual(down(16, symbol, 2027, 2024), symbol2025);
  const symbol2023 = down(16, symbol, 2027, 2023);
  assert.deepEqual(symbol2023, concat([symbolHead, b.subarray(0, 4), c, new Uint8Array([0x81]), new Uint8Array(10)]), "2023 has B as a u32");
  assert.equal(symbol2023.length, 290);

  const flags = new Uint8Array([1, 2, 3, 4, 5, 6, 7]);
  const pluginHead = filler(0x118, 14);
  const own = filler(54, 99);
  const plugin = concat([pluginHead, flags, new Uint8Array(8), a, d, b, c, own]);
  assert.equal(plugin.length, 353 + 14);
  assert.deepEqual(down(86, plugin, 2027, 2026), concat([pluginHead, flags, new Uint8Array(8), b, c, a, d, own]));
  const report = newReport();
  const plugin2025 = down(86, plugin, 2027, 2025, report);
  const flags8 = new Uint8Array([1, 2, 3, 0, 4, 5, 6, 7]);
  assert.deepEqual(plugin2025, concat([pluginHead, flags8, new Uint8Array(8), b, c, new Uint8Array([0x81]), new Uint8Array(10), own]), "2025 has an eighth flag, the fourth");
  assert.equal(plugin2025.length, plugin.length + 3);
  assert.equal(report.flaggedPlugins, 1, "a plug-in object with flags set is counted");
  const plugin2023 = down(86, plugin, 2027, 2023);
  assert.deepEqual(plugin2023, concat([pluginHead, flags, new Uint8Array(8), b.subarray(0, 4), c, new Uint8Array([0x81]), new Uint8Array(10), own]), "2023 has seven flags and B as a u32");
  assert.equal(plugin2023.length, plugin.length - 2);

  // B too large for a u32 can't go to 2023: the record stays as 2024 has it, and is counted
  const wide = plugin.slice();
  wide[0x127 + 9 + 5] = 2;
  const left = newReport();
  assert.equal(down(86, wide, 2027, 2023, left).length, plugin.length + 3);
  assert.equal(left.unfit.get(86), 1);
}
console.log("ok  symbol definitions and plug-in objects: their last fields move as each year keeps them");

// ---- what passes through, and what is only counted ----------------------------------------------------------------

{
  const rect = record(3, filler(200, 44));
  const wall = record(68, filler(900, 3));
  const material = record(19, filler(225, 70));
  const report = newReport();
  const out = recordsForYear([rect, wall, material], 2027, 2023, report);
  assert.equal(out[0], rect, "a type with no rule is the same record");
  assert.equal(out[1], wall);
  assert.equal(out[2], material);
  assert.deepEqual([...report.undetermined], [], "every type here has a rule down to 2023");
  assert.deepEqual([...report.unfit], [[68, 1], [19, 1]], "a record 68 not laid out as a wall, and a material without the 2027 u16, are left as they are");
  const near = newReport();
  recordsForYear([wall, material], 2027, 2026, near);
  assert.deepEqual([...near.unfit], [[68, 1]], "a material is 2026's as it is");
  const late = newReport();
  recordsForYear([wall, material], 2025, 2024, late);
  assert.deepEqual([...late.unfit], [], "neither changes between 2025 and 2024");

  // a 2027 material (225 bytes, u16 2 at +0xd2) goes to 2023 as the 2023 save of resource.material.simple
  // has it: 223 bytes without that u16, every other byte the same. Built here, not read from the corpus.
  const body27 = new Uint8Array(225);
  for (const p of [0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x11, 0x12]) body27[p] = 1;
  body27[0x14] = 0x80;
  body27[0x15] = 0x02;
  body27[0xd2] = 0x02;
  const body23 = new Uint8Array(223);
  body23.set(body27.subarray(0, 0xd2), 0);
  body23.set(body27.subarray(0xd4), 0xd2);
  const m27 = recordsForYear([record(19, body27)], 2027, 2023, newReport());
  assert.deepEqual(m27[0].subarray(HEAD), body23, "the 2027 material's u16 goes in the 2025 step");
  assert.equal(m27[0][0x19], 19);
  assert.equal(new DataView(m27[0].buffer, m27[0].byteOffset).getUint32(0, true), m27[0].length, "the record's size is its own");
  const m25 = recordsForYear([record(19, body27)], 2027, 2025, newReport());
  assert.equal(m25[0].length, HEAD + 223, "2025 is laid out as 2023 for a material");
  const m26 = recordsForYear([record(19, body27)], 2027, 2026, newReport());
  assert.equal(m26[0].length, HEAD + 225, "2026 keeps the 2027 layout");
  const zeroAt = body27.slice();
  zeroAt[0xd2] = 0;
  const left = newReport();
  recordsForYear([record(19, zeroAt)], 2027, 2023, left);
  assert.deepEqual([...left.unfit], [[19, 1]], "a material whose u16 is not 2 is left");

  // through a whole file: the notes say what was left
  const c = readContainer(blank);
  const withWall = writeContainer(c.header, concat([c.raw, record(68, filler(900, 3)), record(68, filler(700, 4))]));
  const { bytes, notes } = exportForYear(withWall, 2023);
  assert.deepEqual(notes, ["2 records were not laid out as Vectorworks 2026 lays them out and were left as they were"]);
  assert.equal(fileYear(bytes), 2023);
}
console.log("ok  other records pass through; what isn't laid out as its year has it is left and said so, materials take the 2027 u16 out");

// ---- 2021 and 2020: the format numbers, the 2021 header, and the 2022 to 2021 wall style ---------------------

{
  // format 203 is 2020, 210 is 2021, 214 is 2022
  const h = blank.slice(0, 0x100);
  for (const [format, year] of [[203, 2020], [210, 2021], [214, 2022]] as const) {
    const f = h.slice();
    f[0x36] = format >> 8;
    f[0x37] = format & 0xff;
    assert.equal(fileYear(f), year, `format ${format} is ${year}`);
  }
  const header21 = headerForYear(readContainer(blank).header, 2021);
  assert.equal(new TextDecoder().decode(header21.subarray(0x0e, 0x0e + 15)), "VectorWorks 210", "a 2021 file says format 210");
  assert.equal((header21[0x36] << 8) | header21[0x37], 210);
  assert.equal(header21.length, readContainer(blank).header.length, "the 2021 settings block is the 2022 one's length (base-sheet-2021: 0x9e0)");
  assert.equal(header21[0xa58], 0);
  assert.equal(fileYear(header21), 2021);
}
{
  // a default 2022 wall style goes to the 2021 one (74 bytes); a slab or roof is left as 2022 has it, and counted
  const wall22 = new Uint8Array(450);
  for (const [p, v] of [[0x10, 0xc0], [0x11, 0x62], [0x12, 0x40], [0x13, 0x01], [0x17, 0x02], [0x1b, 0x02], [0x1d, 0x01], [0x1e, 0x01], [0x20, 0x01], [0x21, 0x01], [0x22, 0x01], [0x24, 0x01], [0x30, 0x01], [0x8b, 0x01], [0xe5, 0x01], [0x199, 0x01], [0x19e, 0x01], [0x1a2, 0x01]]) wall22[p] = v;
  const report = newReport();
  const slab22 = record(107, wall22);
  const out = recordsForYear([record(102, wall22), slab22], 2022, 2021, report);
  assert.equal(out[0].length, HEAD + 74, "the default wall is 74 bytes in 2021");
  assert.equal(out[1], slab22, "the slab is left as it is");
  assert.deepEqual([...report.undetermined], [[107, 1]], "and counted: no default 2021 slab is known");
  assert.equal(recordsForYear([record(102, new Uint8Array(450).fill(3))], 2022, 2021, newReport())[0].length, HEAD + 450, "a style that is not the default is left as it is");
}
{
  // 2020 is not written: no 2020 header or body rule, and the year is refused
  assert.throws(() => exportForYearUnchecked(blank, 2020), /2020 files are not written/);
  assert.throws(() => exportForYearUnchecked(blank, 2019), /the rules don't reach/, "the rules reach 2020 and later only");
  // unchecked, the 2021 export of a blank drawing is a 2021 file whose notes say what it kept
  const { bytes, notes } = exportForYearUnchecked(blank, 2021);
  assert.equal(fileYear(bytes), 2021);
  assert.ok(notes.some((n) => /view settings/.test(n)), `the notes name the view settings: ${notes.join("; ")}`);
  const kept = cutRecords(readContainer(bytes).raw);
  assert.equal(kept.length, cutRecords(readContainer(blank).raw).length, "the same records, as many as the blank drawing has");
}
console.log("ok  2021: format 210 and its header; the default 2022 wall is the 74-byte 2021 one; 2020 is refused and 2021 export says what it keeps");

// With the public rosetta corpus (ROSETTA_DIR names its folder), the 2027 source of
// resource.material.simple exported to 2023 has its material body byte for byte as the 2023 save has
// it. Only that record is compared: walls (68) have no rule yet, so their bodies don't match.
const rosettaDir = process.env.ROSETTA_DIR;
if (rosettaDir) {
  const bodiesOf = (bytes: Uint8Array, type: number): Uint8Array[] => {
    const raw = readContainer(bytes).raw;
    const out: Uint8Array[] = [];
    for (let p = 0; p + 0x50 <= raw.length; ) {
      const size = new DataView(raw.buffer, raw.byteOffset + p, 4).getUint32(0, true);
      if (size < HEAD || p + size > raw.length) throw new Error(`a record at +0x${p.toString(16)} doesn't fit`);
      if (raw[p + 0x19] === type) out.push(raw.slice(p + HEAD, p + size));
      p += size;
    }
    return out;
  };
  const source = new Uint8Array(readFileSync(`${rosettaDir}/sources/resource.material.simple.vwx`));
  const save = new Uint8Array(readFileSync(`${rosettaDir}/files/resource.material.simple/resource.material.simple.v2023.vwx`));
  const { bytes } = exportForYear(source, 2023);
  const got = bodiesOf(bytes, 19);
  const want = bodiesOf(save, 19);
  assert.equal(got.length, 1, "one material in the export");
  assert.deepEqual(got[0], want[0], "the 2027 material, exported to 2023, is the 2023 save's material");
  console.log("ok  rosetta resource.material.simple: 2027 source exported to 2023 has the save's material body");

  // the walls Vectorworks saved both as 2027 and for 2023: every byte from the line on, breaks and curtain wall among them
  let walls = 0;
  for (const name of ["building.wall.straight", "building.wall.with_door_window", "resource.wall_style.named", "building.curtain_wall.straight"]) {
    const [theirs27, theirs23]: Uint8Array[][] = [`${rosettaDir}/sources/${name}.vwx`, `${rosettaDir}/files/${name}/${name}.v2023.vwx`].map((f) => bodiesOf(new Uint8Array(readFileSync(f)), 68).map((b) => record(68, b)));
    assert.equal(theirs27.length, theirs23.length);
    const report = newReport();
    recordsForYear(theirs27, 2027, 2023, report).forEach((d, i) => {
      assert.deepEqual(d.subarray(0x9e), theirs23[i].subarray(0x9e), `${name}: wall ${i}`);
      walls++;
    });
    assert.deepEqual([...report.unfit], []);
  }
  assert.ok(walls >= 4);
  console.log(`ok  rosetta: ${walls} walls of 2027 laid out for 2023 are the ones Vectorworks saved for it`);
}

// The four rosetta cases saved by Vectorworks for 2022 (and for 2023): components (69) from the 2027
// source, through the 2023 and 2022 steps, match Vectorworks' 2022 save byte for byte outside each
// block's 128-byte name (every export holds that name as zeros, the source has it: see FORMAT.md §1.5);
// viewports (122) from the 2023 save match the 2022 save exactly; the default wall, slab and roof
// styles (102, 107, 127) from the 2023 save match the 2022 save exactly, and nothing else differs in layout.
if (rosettaDir) {
  const cases = ["planar.rect.asym", "spatial.extrude.asym", "resource.hatch.two_layer", "annotation.viewport.sheet"];
  const recordsOf = (file: string): Uint8Array[] => cutRecords(readContainer(new Uint8Array(readFileSync(file))).raw);
  for (const c of cases) {
    const save22 = recordsOf(`${rosettaDir}/files/${c}/${c}.v2022.vwx`);
    const save23 = recordsOf(`${rosettaDir}/files/${c}/${c}.v2023.vwx`);
    const src = recordsOf(`${rosettaDir}/sources/${c}.vwx`);
    const bodies = (rs: Uint8Array[], type: number): Uint8Array[] => rs.filter((r) => r[0x19] === type).map((r) => r.subarray(HEAD));
    // a component body is a u16 count, then blocks of the same size; each block's 128-byte name is left out
    const maskName = (b: Uint8Array): Uint8Array => {
      const out = b.slice();
      const count = out[0] | (out[1] << 8);
      const size = (out.length - 2) / count;
      for (let k = 0; k < count; k++) out.fill(0, 2 + size * k, 2 + size * k + 128);
      return out;
    };
    // components from the 2023 save, and from the 2027 source
    const fromSave23 = recordsForYear(save23, 2023, 2022);
    const fromSource = recordsForYear(src, 2027, 2022);
    const want = bodies(save22, 69);
    assert.equal(bodies(fromSave23, 69).length, want.length, `${c}: as many components`);
    bodies(fromSave23, 69).forEach((b, i) => assert.deepEqual(maskName(b), maskName(want[i]), `${c}: component ${i} from the 2023 save is the 2022 save's, outside its name`));
    bodies(fromSource, 69).forEach((b, i) => assert.deepEqual(maskName(b), maskName(want[i]), `${c}: component ${i} from the 2027 source is the 2022 save's, outside its name`));
    // viewports: the same body in 2023 and 2022, so the step is not one to make
    const vp22 = bodies(save22, 122), vpFrom23 = bodies(recordsForYear(save23, 2023, 2022), 122);
    assert.equal(vpFrom23.length, vp22.length);
    vpFrom23.forEach((b, i) => assert.deepEqual(b, vp22[i], `${c}: viewport ${i} is the 2022 save's`));
    // styles: the default wall, slab and roof of the 2023 save are the 2022 save's (450, 450 and 534 bytes)
    for (const t of [102, 107, 127]) {
      const got = bodies(recordsForYear(save23, 2023, 2022), t);
      const have = bodies(save22, t);
      assert.equal(got.length, have.length, `${c}: as many style ${t} records`);
      got.forEach((b, i) => assert.deepEqual(b, have[i], `${c}: style ${t} from the 2023 save is the 2022 save's`));
    }
  }
  console.log("ok  rosetta 2022: components from the 2027 source and the 2023 save match the 2022 saves outside their names; viewports match; the default styles match");
}
