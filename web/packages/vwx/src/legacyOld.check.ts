// Checks the Vectorworks 2010 reader (legacyOld.ts, and the 2010 path in legacy.ts) on synthetic
// records written here byte by byte from the layout FORMAT.md §1.0 gives: 2013's narrow headers,
// a plan box 8 bytes earlier, a 692-byte layer and a 108-byte class with its visibility at +0x6a.
// Nothing is copied from a user's file. Each converted field must read back through Rodeo's own
// readers as the value written: the plan box and polygon vertices as the shapes, the layer's name
// kind and visibility, the class visibility, the attribute defaults, the drop of sheet layers and
// of types not measured, and a file of these records saved as VW15 reads through readContainer
// (and one that doesn't walk names its year and the reason). Run from web/:
//   npx tsx packages/vwx/src/legacyOld.check.ts
import { blankDrawing } from "./blank.ts";
import { readContainer } from "./container.ts";
import { legacyRecords, legacyStart } from "./legacy.ts";
import { attributes2010, lineStyles2010, oldBody, shiftedBody, textBody2010 } from "./legacyOld.ts";
import { readFontList } from "./fonts.ts";
import { readLineTypes } from "./attrs.ts";
import { readAttrs } from "./attrs.ts";
import { decodeShape } from "./geometry.ts";
import { Rec, splitRecords } from "./records.ts";
import { concat, setF64, setU32, setU32be, setU16 } from "./bytes.ts";

/** The message a file that fails to read gives, or "" when it reads. */
function readError(file: Uint8Array): string {
  try {
    readContainer(file);
    return "";
  } catch (e) {
    return (e as Error).message;
  }
}

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const MARK = 0x05792ca4;
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;

/** A 2010 record of `size` bytes with the header the 2013 layout gives (its size, mark, type, name index, class, owner). */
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
/** a 2010 plan box (top, left, bottom, right) at +0x38 */
function planBox(d: Uint8Array, top: number, left: number, bottom: number, right: number): void {
  setF64(d, 0x38, top);
  setF64(d, 0x40, left);
  setF64(d, 0x48, bottom);
  setF64(d, 0x50, right);
}
/** A 2010 layer: name at +0x94 (length u8, then the name), visibility i16 at +0xd4, scale f64 at +0xf4, kind u8 at +0x22e. */
function layer(name: string, visible: number, kind: number): Uint8Array {
  const d = record(0x2b4, 31, 0x1000);
  d[0x94] = name.length;
  for (let i = 0; i < name.length; i++) d[0x95 + i] = name.charCodeAt(i);
  new DataView(d.buffer).setInt16(0xd4, visible, true);
  setF64(d, 0xf4, 100);
  d[0x22e] = kind;
  return d;
}
/** A 2010 class of 108 bytes with its visibility i16 at +0x6a. */
function classRec(nameIndex: number, visible: number): Uint8Array {
  const d = record(0x6c, 94, 0x1000, nameIndex);
  new DataView(d.buffer).setInt16(0x6a, visible, true);
  return d;
}
/** A 2010 line with its plan box at +0x38; its owner is the layer's children's list. */
function line(owner: number, top: number, left: number, bottom: number, right: number): Uint8Array {
  const d = record(0x5c, 2, owner, 0, 3);
  planBox(d, top, left, bottom, right);
  return d;
}
/** A 2010 polygon: plan box at +0x38, closed u8 at +0x59, count u16 at +0x5a, vertices (y, x) from +0x5c. */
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

/** The records of one design layer and its list: layer, then its objects, then the list's terminator. */
const LIST = 0x2000;
const drawing = [
  layer("Plano", -1, 1), // hidden design layer
  line(LIST, 10, 20, 30, 40),
  polygon(LIST, [
    [100, 200],
    [300, 200],
    [300, 400],
  ]),
  record(0x2c, 0, LIST), // terminator of the layer's objects
];
drawing[3] = terminator(LIST);
// a class (hidden) and a sheet layer with a line in it, which is left out with what it holds
const classes = [classRec(7, -1), classRec(8, 0)];
const sheet = [layer("Hoja", 0, 2), line(0x3000, 1, 2, 3, 4), terminator(0x3000)];

/** A body of 2010 records, the list closed by a terminator, as the file holds them. */
const bodyOf = (recs: Uint8Array[]): Uint8Array => concat(recs);

// 1. the shifted body: 8 zero bytes where 2013 keeps its attribute bytes, the plan box at 2013's +0x40
{
  const ln = line(LIST, 10, 20, 30, 40);
  const b = shiftedBody(ln);
  check(b.length === 0x5c - 0x28 + 8, `a 2010 line's 2013 body is 8 bytes longer (${b.length})`);
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  check(view.getFloat64(0x18, true) === 10 && view.getFloat64(0x20, true) === 20, "the plan box is read at 2013's +0x40 after the shift");
  // the fixture's attribute bytes are zero: no style (0), and a weight of 0 reads as 1 mil, as 2013 has it
  check(view.getInt32(0, true) === 0 && b[4] === 1, "zero attribute bytes read as no style and weight 1 (no defaults are invented)");
  // a drawable with its own bytes: solid (2), weight 53 mils, pen colour 263 (red), dash type -6
  const dash = line(LIST, 10, 20, 30, 40);
  dash[0x28] = 0xfa; // -6 as a signed byte
  dash[0x29] = 53;
  new DataView(dash.buffer).setUint16(0x2e, 263, true);
  const ab = attributes2010(dash);
  const dv = new DataView(ab.buffer, ab.byteOffset, ab.byteLength);
  check(dv.getInt32(0, true) === -6 && ab[4] === 53 && dv.getUint16(0x0a, true) === 263, `a 2010 drawable's block reads style -6 (a dashed line type), weight 53, pen 263 (red): ${dv.getInt32(0, true)} ${ab[4]} ${dv.getUint16(0x0a, true)}`);
  // a one-line text: size 3.5 mm world units becomes its point size (3.5 / 0.3528) at 2018+ +0xb8 and +0xc0, length S - 0xc
  const txt = record(0xf0, 10, LIST, 0, 3);
  new DataView(txt.buffer).setUint16(0xc2, 1, true);
  new DataView(txt.buffer).setUint16(0xcc, 1, true);
  setF64(txt, 0xda, 3.5);
  const tb = textBody2010(txt);
  const tv = tb ? new DataView(tb.buffer, tb.byteOffset, tb.byteLength) : null;
  check(!!tv && Math.abs(tv.getFloat64(0xb8, true) - 3.5 / 0.3528) < 1e-9 && tb!.length === 0xf0 - 0xc, `a one-line 2010 text reads its size (3.5 -> ${tv ? tv.getFloat64(0xb8, true).toFixed(3) : "none"} points) and keeps its length`);
  check(b.subarray(0x10, 0x18).every((v) => v === 0), "the 8 bytes inserted before the plan box are zero");
}

// 2. a line and a polygon read back with their own points through Rodeo's shape reader
{
  const converted = legacyRecords("narrow", bodyOf(drawing), 2010);
  check(!!converted && converted.kind === "2010", "a drawing of 2010 records converts as the 2010 kind");
  const recs = converted!.records.map((r) => new Rec(r));
  const types = recs.map((r) => r.type);
  check(JSON.stringify(types) === JSON.stringify([31, 2, 5, 0]), `the layer, line, polygon and terminator come through: ${JSON.stringify(types)}`);
  const s = decodeShape(recs[1]);
  check(!!s && s.points.length === 2 && near(s.points[0].x, 20) && near(s.points[0].y, 10) && near(s.points[1].x, 40) && near(s.points[1].y, 30), "the line reads its endpoints from its 2010 plan box");
  const p = decodeShape(recs[2]);
  check(!!p && p.points.length === 3 && near(p.points[1].x, 300) && near(p.points[1].y, 200), "the polygon reads its three vertices (y, x from +0x5c)");
  const a = readAttrs(recs[1].data.subarray(0, 0x68));
  check(!!a && a.lineStyle === 0 && a.lineWeight === 1, "the converted line with zero attribute bytes draws no style and 1 mil (no defaults)");
  const layerRec = recs[0];
  check(layerRec.data.length > 0xd8 && new DataView(layerRec.data.buffer, layerRec.data.byteOffset).getInt16(0xd8, true) === -1, "the layer's visibility reads hidden (-1) at the 2018+ +0xd8");
  check(layerRec.data[0x23c] === 1, "the layer's kind reads design (1) at the 2018+ +0x23c");
}

// 3. classes: visibility moves from +0x6a to 2013's +0x6e, read at 2018+ +0xb6
{
  const converted = legacyRecords("narrow", bodyOf([...classes, terminator(0x1000)]), 2010);
  check(!!converted, "two 2010 classes convert");
  const cls = converted!.records.map((r) => new Rec(r)).filter((r) => r.type === 94);
  const vis = (r: Rec) => new DataView(r.data.buffer, r.data.byteOffset).getInt16(0xb6, true);
  check(cls.length === 2 && vis(cls[0]) === -1 && vis(cls[1]) === 0, `class visibility carries over: ${cls.map(vis).join(",")}`);
  check(cls.length === 2 && cls[0].nameIndex === 7 && cls[1].nameIndex === 8, "a class keeps its name index (the header's +0x0e)");
}

// 4. a sheet layer is left out with what it holds, and counted; a class of another size throws and is counted
{
  const converted = legacyRecords("narrow", bodyOf([...drawing.slice(0, 3), ...sheet, terminator(0x1000)]), 2010)!;
  const types = converted.records.map((r) => new Rec(r).type);
  check(!types.includes(2) || types.filter((t) => t === 2).length === 1, "the sheet's line is not in the output");
  check(converted.tally!.get(31)!.dropped === 1, "the sheet layer is counted as left out");
  const bad = new Uint8Array(0x70);
  setU32(bad, 0, 0x70);
  setU32(bad, 4, MARK);
  bad[0x0d] = 94;
  const withBad = legacyRecords("narrow", bodyOf([bad, terminator(0x1000)]), 2010)!;
  check(withBad.tally!.get(94)!.threw === 1, "a class of another size is counted as a converter that threw, and left out");
}

// 5. a file saved as VW15 reads through the container, and the layers come out right
{
  const blank = blankDrawing("mm");
  const h = blank.slice(0, 0x94 + 0x880);
  h.fill(0, 0x0e, 0x2e);
  h.set(new TextEncoder().encode("VW12.0.1 VW15.0.2"), 0x0e);
  setU32be(h, 0, 0x880);
  setU32(h, 0x94, 0x880);
  const records = [...classes, ...drawing];
  const file = concat([h, bodyOf(records)]);
  setU32be(file, 0x54, file.length);
  const c = readContainer(file);
  check(c.converted === "2010", `a file saved as VW15 is read as the 2010 layout (${c.converted})`);
  const parts = splitRecords(c.raw).map((r) => new Rec(r.data));
  const lines = parts.filter((r) => r.type === 2);
  check(lines.length === 1 && !!decodeShape(lines[0]), "the file's line reads back");
  check(c.units === "Millimeters", `the units come from the header (${c.units})`);
  // the same file with its body cut short: it names its year, and what the walk met
  const cut = file.slice(0, file.length - 30);
  setU32be(cut, 0x54, cut.length);
  let cutError = "";
  try {
    readContainer(cut);
  } catch (e) {
    cutError = (e as Error).message;
  }
  check(cutError.startsWith("This file was saved by Vectorworks 2010, which Rodeo can't read yet: save it from Vectorworks 2013 or newer.") && cutError.includes("(its older layout stops at"), `a 2010 file that stops reading names its year and where: ${cutError}`);
}

// 6. a 2010 body that doesn't walk to its end is not read as 2010 records
{
  const cut = bodyOf(drawing).subarray(0, bodyOf(drawing).length - 30);
  check(legacyRecords(legacyStart(cut.subarray(0, 16))!, cut, 2010) === null, "a cut 2010 body does not read as records");
}

// 7. the drop lists: a type not measured is left out, and a 2010 record's body is never guessed
{
  const palette = record(0x628, 80, 0x1000);
  check(oldBody(80, palette) === null, "the palette (80) is left out, not guessed");
  check(oldBody(16, record(0x40, 16, 0x1000)) === null, "a symbol definition (16) is left out, not guessed");
  check(oldBody(999, record(0x40, 99, 0x1000)) === undefined, "a type nobody measured is undefined (legacy.ts keeps or drops it as 2013 does)");
}

// 8. dashes: a dash table's entries are line types; a drawable's style -n names "Dash Style-n", and the
// line type reads back with its dashes and the style its drawable names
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
  const e1 = dashEntry("Dash Style-1", [1 / 12, 1 / 24]);
  const e5 = dashEntry("Dash Style-5", [0.25, 0.125, 0.0625, 0.125]);
  const table = concat([new Uint8Array([2, 0]), e1, e5]);
  const tableRec = record(0x28 + table.length, 30, TABLE);
  tableRec.set(table, 0x28);
  const names = record(0x28 + 0x20, 55, TABLE); // an empty name table: a count of 0 at +8
  const dashed = line(LIST, 1, 2, 3, 4);
  dashed[0x28] = 0xff; // style -1
  const dashed5 = line(LIST, 1, 2, 3, 4);
  dashed5[0x28] = 0xfb; // style -5
  const solid = line(LIST, 1, 2, 3, 4);
  solid[0x28] = 2;
  const rows = [names, tableRec, dashed, dashed5, solid, terminator(LIST)];
  const lines = lineStyles2010(rows);
  const lineRecs = lines.recs.filter((r) => r[0x0d] === 96);
  check(lineRecs.length === 2 && lines.styles.styles.has(-1) && lines.styles.styles.has(-5) && lines.styles.styles.size === 2, `the dash table's two numbered entries are two line types, keyed by -1 and -5 (${lineRecs.length})`);
  const body1 = lines.styles.bodies.get(lineRecs[0])!;
  check(body1.length === 274 && near(new DataView(body1.buffer).getFloat64(16 + 2 + 0, true), 1 / 12) && body1[16] === 1 && body1[17] === 2, "a line type's body is 274 bytes with its entry's 90 dash bytes at +16");
  const converted = legacyRecords("narrow", bodyOf(rows), 2010);
  const out = converted!.records.map((r) => new Rec(r));
  const lt = out.filter((r) => r.type === 96);
  const nameTable = converted!.records.find((r) => r[0x19] === 55);
  check(!!nameTable && Buffer.from(nameTable).includes(Buffer.from("Dash Style-1", "utf16le")), "the line types' names go into the converted name table");
  const readLines = readLineTypes(out, new Map());
  check(lt.length === 2 && readLines.length === 2 && readLines.every((t) => t.dashes.length >= 2), `the line types read back with dashes (${readLines.map((t) => t.dashes.join("/")).join(" | ")})`);
  const d1 = readLines.find((t) => near(t.dashes[0], 1 / 12));
  check(!!d1 && d1.dashes.length === 2 && near(d1.dashes[1], 1 / 24), "Dash Style-1 reads its 1/12 dash and 1/24 gap");
  const lineOut = out.filter((r) => r.type === 2);
  const styles = lineOut.map((r) => readAttrs(r.data)?.lineStyle ?? null);
  const ltStyle = d1 ? d1.style : NaN;
  const d5 = readLines.find((t) => near(t.dashes[0], 0.25));
  check(styles.length === 3 && styles[0] === ltStyle && styles[1] === d5?.style && styles[2] === 2, `each drawable's style is its line type's: ${styles.join(", ")}`);
  check(converted!.tally!.get(30)?.dropped === 1, "the dash table itself is left out and counted");
  check(oldBody(96, lineRecs[0]) === null && oldBody(96, record(0x28 + 18, 96, LIST)) === null, "a line type record that is not one of the dash table's is left out");
}

// 9. the font list: its 262-byte entries (2013's) read back as 2018+'s names, in order
{
  const font = (id: number, name: string): Uint8Array => {
    const e = new Uint8Array(262);
    setU16(e, 2, id);
    e[4] = name.length;
    for (let i = 0; i < name.length; i++) e[5 + i] = name.charCodeAt(i);
    return e;
  };
  const list = concat([new Uint8Array([2, 0]), font(74, "Arial Narrow"), font(12, "Broadway")]);
  const rec = record(0x28 + list.length, 74, 0x1000);
  rec.set(list, 0x28);
  const body = oldBody(74, rec);
  const named = body ? readFontList(concat([new Uint8Array(0x50), body])) : [];
  check(named.join("|") === "Arial Narrow|Broadway", `the font list reads as its names: ${named.join("|")}`);
}

// 10. a text of more than one line is left out and counted, not read with the 2013 offsets
{
  const txt = record(0x28 + 0x100, 10, 0x1000);
  setU16(txt, 0xc2 - 0x0, 0);
  txt[0xc2] = 2;
  txt[0xcc] = 2;
  const dv = new DataView(txt.buffer);
  dv.setFloat64(0xda, 12, true);
  check(oldBody(10, txt) === null, "a two-line 2010 text is left out (not read with the 2013 text's offsets)");
  const one = record(0x28 + 0x100, 10, 0x1000);
  one[0xcc] = 1;
  one[0xc2] = 2;
  new DataView(one.buffer).setFloat64(0xda, 12, true);
  check(oldBody(10, one) !== null, "a one-line 2010 text is converted");
}

// 11. a VW16 (2011) or VW14 (2009) file whose layers and classes have 2010's sizes reads as 2010; other sizes are refused with them
{
  const blank = blankDrawing("mm");
  const headFor = (version: string): Uint8Array => {
    const h = blank.slice(0, 0x94 + 0x880);
    h.fill(0, 0x0e, 0x2e);
    h.set(new TextEncoder().encode(version), 0x0e);
    setU32be(h, 0, 0x880);
    setU32(h, 0x94, 0x880);
    return h;
  };
  const same = (records: Uint8Array[], version: string) => {
    const file = concat([headFor(version), bodyOf(records)]);
    setU32be(file, 0x54, file.length);
    return file;
  };
  const ok = readContainer(same([...classes, ...drawing], "VW12.0.1 VW16.0.2"));
  check(ok.converted === "2010", `a 2011 (VW16) file with 2010's layer and class sizes reads in the 2010 layout (${ok.converted})`);
  const wideLayer = record(700, 31, 0x1000);
  wideLayer[0x22e] = 1;
  const wide = readError(same([...classes, wideLayer, ...drawing.slice(1)], "VW12.0.1 VW16.0.2"));
  check(wide.includes("its layers are 700-byte records") && wide.includes("2011"), `a 2011 file with 700-byte layers is refused with their size: ${wide}`);
  const wideClass = record(110, 94, 0x1000, 9);
  const cls = readError(same([wideClass, ...drawing], "VW12.0.1 VW14.0.2"));
  check(cls.includes("its classes are 110-byte records") && cls.includes("2009"), `a 2009 (VW14) file with 110-byte classes is refused with their size: ${cls}`);
}

console.log(failures ? `\n${failures} failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
