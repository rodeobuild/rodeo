// Node check of the DWG R2000 writer. Run from web/: npx tsx packages/dwg/src/dwgWrite.check.ts
// Four things are checked, all from data built in this file (no environment variables):
//  1. every bit code the writer makes (B, BB, BS, BL, BD, DD, BT, BE, MC, H, TV, RC, RS, RL, RD) reads back with the
//     same value, on fixed and random values, through the exported Bits class of read.ts;
//  2. a hand-built AutoCAD 2000 DXF (layers, an off layer, a coloured layer, a dashed line type, a text style, a block
//     placed twice, and the entities stage 1 writes) is written as DWG, then Rodeo's own DWG reader (parseDwg) opens
//     it, and its entities match what Rodeo's DXF reader (parseDxf) gives the DXF: kind, layer, and every coordinate
//     to 1e-9;
//  3. the file's CRCs check: the file header's, each section's (size and data), and each object's, with the object
//     map's runs holding their own big-endian CRCs; the locator records point at the sections they name, and the
//     sections start and end with the sentinels the sample file has;
//  4. a drawing made through the app's own model (blankDrawing and addObject) writes, reads back and matches its own
//     AutoCAD 2000 DXF twin the same way.
//  5. the fields the reader does not carry (2D widths, 3D z, MTEXT's fields) are read straight from the written objects,
//     found through the object map, with the exported Bits;
//  6. the DIMSTYLE table entries (Standard and an Arch style of the DXF's own values) and the seven DIMENSIONs of types 20
//     to 26 with their anonymous blocks, read field by field from the written objects and against their DXF twin.
// Not checked here: AutoCAD itself (none is installed), nor any entity beyond the ones listed in write.ts.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { ObjectInfo, VwxDocument } from "@rodeo.build/vwx/types";
import { Bits, parseDwg } from "./read.ts";
import { headerItemsFor } from "./dwgHeader.ts";
import { parseDxf } from "@rodeo.build/dxf/read";
import { exportDxf } from "@rodeo.build/dxf/write";
import type { WrittenDimensionFacts } from "@rodeo.build/dxf/dxfDimension";
import { DIM_FIELDS, DIM_HANDLE_CODES, DIM_TEXT_FIELDS } from "./dwgDimStyle.ts";
import { BitWriter, HANDLE, SENTINEL, crc16 } from "./dwgBits.ts";
import { threePointAngle, twoLineAngle } from "./dwgDimension.ts";
import { dwgFromDxf, exportDwg, parseDxf as dxfGroups } from "./write.ts";
import { type ViewportFields, viewportData, viewportHandles } from "./dwgViewport.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (ok) console.log(`ok   ${what}`);
  else {
    failures++;
    console.log(`FAIL ${what}`);
  }
}

// ---- 1. bit codes, read back ------------------------------------------------------------------

/** The reader is the exported Bits of read.ts, so the checks read the bits the way the reader does. */
function readerOf(bytes: Uint8Array): Bits {
  return new Bits(bytes, 0, { bytes, v: 1015, maint: 0, decoder: new TextDecoder("latin1") } as unknown as ConstructorParameters<typeof Bits>[2]);
}

/** A handle-stream reference as [code, value]: its form byte's high nibble, then the handle as the reader resolves it. */
function hPair(r: Bits): [number, number] {
  const save = r.pos;
  const code = r.byte() >> 4;
  r.pos = save;
  return [code, r.handle()];
}

{
  const w = new BitWriter();
  const shortValues: number[] = [0, 1, 2, 255, 256, 257, 1000, 65535];
  const values: number[] = [0, 1, 2, 255, 256, 257, 1000, 65535, 1e9, 4294967295];
  for (const v of shortValues) w.bs(v);
  for (const v of values) w.bl(v);
  const doubles = [0, 1, -1, 0.5, 2.5, 1e-9, 123456.789, -3.14159, 1e300];
  for (const v of doubles) w.bd(v);
  for (const v of doubles) w.rd(v);
  for (const v of [7, 0, 255]) w.rc(v);
  w.rs(-12345);
  w.rl(-98765432);
  // RS and RL come back signed from Bits (the reader's own reading of a raw signed value)
  const rawShort = -12345;
  const rawLong = -98765432;
  w.bit(1);
  w.bit(0);
  w.bb(2);
  w.bt(0);
  w.bt(4.5);
  w.be({ x: 0, y: 0, z: 1 });
  w.be({ x: 1, y: -2, z: 3 });
  for (const v of [0, 127, 128, 16383, 16384, 2 ** 31]) w.mc(v);
  w.h(HANDLE.hardOwner, 0);
  w.h(HANDLE.softPointer, 0x1234);
  w.h(HANDLE.hardPointer, 0x7fffffff);
  w.tv("ABC");
  w.tv("");
  const base = [0.1, 0.25, 100, 100.25, 100.5, 99.75];
  let cur = 100;
  for (const v of base) {
    w.dd(v, cur);
    cur = v;
  }
  w.dd(5, 5);
  w.dd(7.5, 5);
  w.dd(3 * 2 ** -40, 1);
  const bytes = w.finish();
  const r = readerOf(bytes);
  let good = true;
  // BS is unsigned, but Bits reads its 16-bit form through rs (signed), so 32768 and up come back negative: the check reads them unsigned
  for (const v of shortValues) good = good && (r.bs() & 0xffff) === v;
  // Bits reads a raw long signed (rl), so a BL of 2^31 or more comes back negative: the check takes it unsigned
  for (const v of values) good = good && (r.bl() >>> 0) === v;
  for (const v of doubles) good = good && r.bd() === v;
  for (const v of doubles) good = good && r.rd() === v;
  for (const v of [7, 0, 255]) good = good && r.byte() === v;
  good = good && r.rs() === rawShort;
  good = good && r.rl() === rawLong;
  good = good && r.bit() === 1 && r.bit() === 0 && r.bb() === 2;
  good = good && r.bt() === 0 && r.bt() === 4.5;
  good = good && JSON.stringify(r.be()) === JSON.stringify({ x: 0, y: 0, z: 1 });
  good = good && JSON.stringify(r.be()) === JSON.stringify({ x: 1, y: -2, z: 3 });
  for (const v of [0, 127, 128, 16383, 16384, 2 ** 31]) good = good && r.mc() === v;
  const h1 = hPair(r);
  good = good && h1[0] === HANDLE.hardOwner && h1[1] === 0;
  good = good && JSON.stringify(hPair(r)) === JSON.stringify([HANDLE.softPointer, 0x1234]);
  good = good && JSON.stringify(hPair(r)) === JSON.stringify([HANDLE.hardPointer, 0x7fffffff]);
  good = good && r.tv() === "ABC" && r.tv() === "";
  cur = 100;
  for (const v of base) {
    good = good && r.dd(cur) === v;
    cur = v;
  }
  good = good && r.dd(5) === 5;
  good = good && r.dd(5) === 7.5;
  good = good && r.dd(1) === 3 * 2 ** -40;
  check(good, "bit codes BS, BL, BD, RC, RS, RL, RD, B, BB, BT, BE, MC, H, TV and DD read back as written");
}
{
  // random values: every BS, BL and BD in a long random stream reads back
  let seed = 12345;
  const rnd = (): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const shorts: number[] = [];
  const longs: number[] = [];
  const dbls: number[] = [];
  const w = new BitWriter();
  for (let k = 0; k < 2000; k++) {
    const s = Math.floor(rnd() * 65536);
    const l = Math.floor(rnd() * 2 ** 32);
    const d = (rnd() - 0.5) * 10 ** Math.floor(rnd() * 12 - 6);
    shorts.push(s);
    longs.push(l);
    dbls.push(d);
    w.bs(s);
    w.bl(l);
    w.bd(d);
  }
  const r = readerOf(w.finish());
  let ok = true;
  for (let k = 0; k < 2000; k++) {
    ok = ok && (r.bs() & 0xffff) === shorts[k] && (r.bl() >>> 0) === longs[k] && r.bd() === dbls[k];
  }
  check(ok, "2000 random BS, BL and BD values read back exactly");
}

// ---- 2. a hand-built DXF, written and read back ---------------------------------------------

/** DXF text from group pairs, as the writer's own output is: a code line, then a value line. */
function dxf(groups: readonly (readonly [number, string | number])[]): string {
  return groups.map(([c, v]) => `${c}\n${v}\n`).join("");
}

/** Extra DXF text the drawing takes in its tables, blocks and model space (the DIMENSION and DIMSTYLE checks use it). */
interface HandExtra {
  readonly styles?: string;
  readonly blockRecords?: string;
  readonly blocks?: string;
  readonly entities?: string;
}

/** The group pairs of DXF text (a code line then a value line, as dxf() writes them). */
function pairsOfText(text: string): [number, string][] {
  const lines = text.split("\n");
  const out: [number, string][] = [];
  for (let k = 0; k + 1 < lines.length; k += 2) out.push([Number(lines[k].trim()), lines[k + 1]]);
  return out;
}

/** A small AutoCAD 2000 drawing with every entity stage 1 writes: its tables, a block placed twice, and the model space. */
function handDxf(extra: HandExtra = {}): string {
  const g: [number, string | number][] = [];
  const add = (...pairs: [number, string | number][]): void => void g.push(...pairs);
  add([0, "SECTION"], [2, "HEADER"], [9, "$ACADVER"], [1, "AC1015"], [9, "$HANDSEED"], [5, "1000"], [9, "$INSUNITS"], [70, 4], [9, "$MEASUREMENT"], [70, 1]);
  add([9, "$EXTMIN"], [10, 0], [20, 0], [30, 0], [9, "$EXTMAX"], [10, 3000], [20, 2000], [30, 0]);
  add([0, "ENDSEC"]);
  add([0, "SECTION"], [2, "CLASSES"], [0, "ENDSEC"]);
  add([0, "SECTION"], [2, "TABLES"]);
  // the line types: ByBlock, ByLayer, Continuous and a dashed one
  add([0, "TABLE"], [2, "LTYPE"], [5, "10"], [330, 0], [100, "AcDbSymbolTable"], [70, 4]);
  add([0, "LTYPE"], [5, "11"], [330, "10"], [100, "AcDbSymbolTableRecord"], [100, "AcDbLinetypeTableRecord"], [2, "ByBlock"], [70, 0], [3, ""], [72, 65], [73, 0], [40, 0]);
  add([0, "LTYPE"], [5, "12"], [330, "10"], [100, "AcDbSymbolTableRecord"], [100, "AcDbLinetypeTableRecord"], [2, "ByLayer"], [70, 0], [3, ""], [72, 65], [73, 0], [40, 0]);
  add([0, "LTYPE"], [5, "13"], [330, "10"], [100, "AcDbSymbolTableRecord"], [100, "AcDbLinetypeTableRecord"], [2, "Continuous"], [70, 0], [3, "Solid line"], [72, 65], [73, 0], [40, 0]);
  add([0, "LTYPE"], [5, "14"], [330, "10"], [100, "AcDbSymbolTableRecord"], [100, "AcDbLinetypeTableRecord"], [2, "Dash test"], [70, 0], [3, "__ __"], [72, 65], [73, 2], [40, 0.3], [49, 0.2], [49, -0.1]);
  add([0, "ENDTAB"]);
  // the layers: 0, a coloured layer with a dashed line type, and an off layer
  add([0, "TABLE"], [2, "LAYER"], [5, "20"], [330, 0], [100, "AcDbSymbolTable"], [70, 3]);
  add([0, "LAYER"], [5, "21"], [330, "20"], [100, "AcDbSymbolTableRecord"], [100, "AcDbLayerTableRecord"], [2, "0"], [70, 0], [62, 7], [6, "Continuous"]);
  add([0, "LAYER"], [5, "22"], [330, "20"], [100, "AcDbSymbolTableRecord"], [100, "AcDbLayerTableRecord"], [2, "Wall: plan"], [70, 0], [62, 3], [6, "Dash test"], [370, 50]);
  add([0, "LAYER"], [5, "23"], [330, "20"], [100, "AcDbSymbolTableRecord"], [100, "AcDbLayerTableRecord"], [2, "Hidden"], [70, 1], [62, -5], [6, "Continuous"]);
  add([0, "ENDTAB"]);
  // a text style (Standard) and an application name
  add([0, "TABLE"], [2, "STYLE"], [5, "30"], [330, 0], [100, "AcDbSymbolTable"], [70, 1]);
  add([0, "STYLE"], [5, "31"], [330, "30"], [100, "AcDbSymbolTableRecord"], [100, "AcDbTextStyleTableRecord"], [2, "Standard"], [70, 0], [40, 0], [41, 1], [50, 0], [71, 0], [42, 2.5], [3, "txt"], [4, ""]);
  add([0, "ENDTAB"]);
  add([0, "TABLE"], [2, "APPID"], [5, "40"], [330, 0], [100, "AcDbSymbolTable"], [70, 1]);
  add([0, "APPID"], [5, "41"], [330, "40"], [100, "AcDbSymbolTableRecord"], [100, "AcDbRegAppTableRecord"], [2, "ACAD"], [70, 0]);
  add([0, "ENDTAB"]);
  add([0, "TABLE"], [2, "VIEW"], [5, "42"], [330, 0], [100, "AcDbSymbolTable"], [70, 0]);
  add([0, "ENDTAB"]);
  add([0, "TABLE"], [2, "UCS"], [5, "43"], [330, 0], [100, "AcDbSymbolTable"], [70, 0]);
  add([0, "ENDTAB"]);
  add([0, "TABLE"], [2, "VPORT"], [5, "44"], [330, 0], [100, "AcDbSymbolTable"], [70, 0]);
  add([0, "ENDTAB"]);
  add([0, "TABLE"], [2, "DIMSTYLE"], [5, "45"], [330, 0], [100, "AcDbSymbolTable"], [70, 0]);
  add(...pairsOfText(extra.styles ?? ""));
  add([0, "ENDTAB"]);
  // the block records: model space, paper space and the block "Bolt"
  add([0, "TABLE"], [2, "BLOCK_RECORD"], [5, "50"], [330, 0], [100, "AcDbSymbolTable"], [70, 3]);
  add([0, "BLOCK_RECORD"], [5, "51"], [330, "50"], [100, "AcDbSymbolTableRecord"], [100, "AcDbBlockTableRecord"], [2, "*Model_Space"], [70, 0]);
  add([0, "BLOCK_RECORD"], [5, "52"], [330, "50"], [100, "AcDbSymbolTableRecord"], [100, "AcDbBlockTableRecord"], [2, "*Paper_Space"], [70, 0]);
  add([0, "BLOCK_RECORD"], [5, "53"], [330, "50"], [100, "AcDbSymbolTableRecord"], [100, "AcDbBlockTableRecord"], [2, "Bolt"], [70, 0]);
  add(...pairsOfText(extra.blockRecords ?? ""));
  add([0, "ENDTAB"]);
  add([0, "ENDSEC"]);
  // the blocks: model space and paper space are empty, Bolt holds a circle and a line
  add([0, "SECTION"], [2, "BLOCKS"]);
  add([0, "BLOCK"], [5, "61"], [330, "51"], [100, "AcDbEntity"], [8, "0"], [100, "AcDbBlockBegin"], [2, "*Model_Space"], [70, 0]);
  add([0, "ENDBLK"], [5, "62"], [330, "51"], [100, "AcDbEntity"], [8, "0"], [100, "AcDbBlockEnd"]);
  add([0, "BLOCK"], [5, "63"], [330, "52"], [100, "AcDbEntity"], [8, "0"], [100, "AcDbBlockBegin"], [2, "*Paper_Space"], [70, 0]);
  add([0, "ENDBLK"], [5, "64"], [330, "52"], [100, "AcDbEntity"], [8, "0"], [100, "AcDbBlockEnd"]);
  add([0, "BLOCK"], [5, "65"], [330, "53"], [100, "AcDbEntity"], [8, "0"], [100, "AcDbBlockBegin"], [2, "Bolt"], [70, 0], [10, 0], [20, 0], [30, 0]);
  add([0, "CIRCLE"], [5, "66"], [330, "53"], [100, "AcDbEntity"], [8, "0"], [62, 256], [100, "AcDbCircle"], [10, 1], [20, 1], [30, 0], [40, 0.5]);
  add([0, "LINE"], [5, "67"], [330, "53"], [100, "AcDbEntity"], [8, "Wall: plan"], [62, 256], [100, "AcDbLine"], [10, 0], [20, 0], [30, 0], [11, 1], [21, 0], [31, 0]);
  add([0, "ENDBLK"], [5, "68"], [330, "53"], [100, "AcDbEntity"], [8, "0"], [100, "AcDbBlockEnd"]);
  add(...pairsOfText(extra.blocks ?? ""));
  add([0, "ENDSEC"]);
  // the model space entities: one of each kind stage 1 writes
  add([0, "SECTION"], [2, "ENTITIES"]);
  add([0, "LINE"], [5, "70"], [330, "51"], [100, "AcDbEntity"], [8, "0"], [62, 256], [100, "AcDbLine"], [10, 0], [20, 0], [30, 0], [11, 2000], [21, 0], [31, 0]);
  add([0, "LINE"], [5, "71"], [330, "51"], [100, "AcDbEntity"], [8, "Wall: plan"], [62, 3], [6, "ByLayer"], [370, 25], [100, "AcDbLine"], [10, 0], [20, 500], [30, 0], [11, 1200], [21, 800], [31, 300], [39, 2]);
  add([0, "CIRCLE"], [5, "72"], [330, "51"], [100, "AcDbEntity"], [8, "Wall: plan"], [62, 256], [100, "AcDbCircle"], [10, 3000], [20, 500], [30, 0], [40, 400]);
  add([0, "ARC"], [5, "73"], [330, "51"], [100, "AcDbEntity"], [8, "0"], [62, 256], [100, "AcDbCircle"], [10, 6000], [20, 500], [30, 0], [40, 400], [100, "AcDbArc"], [50, 30], [51, 120]);
  add([0, "POINT"], [5, "74"], [330, "51"], [100, "AcDbEntity"], [8, "0"], [62, 256], [100, "AcDbPoint"], [10, 800], [20, 900], [30, 0]);
  add([0, "ELLIPSE"], [5, "75"], [330, "51"], [100, "AcDbEntity"], [8, "0"], [62, 256], [100, "AcDbEllipse"], [10, 9000], [20, 500], [30, 0], [11, 300], [21, 0], [31, 0], [210, 0], [220, 0], [230, 1], [40, 0.5], [41, 0], [42, 6.283185307179586]);
  add([0, "SOLID"], [5, "76"], [330, "51"], [100, "AcDbEntity"], [8, "0"], [62, 256], [100, "AcDbTrace"], [10, 0], [20, 3000], [30, 0], [11, 500], [21, 3000], [31, 0], [12, 0], [22, 3400], [32, 0], [13, 500], [23, 3400], [33, 0]);
  add([0, "TEXT"], [5, "77"], [330, "51"], [100, "AcDbEntity"], [8, "Wall: plan"], [62, 256], [100, "AcDbText"], [10, 100], [20, 2200], [30, 0], [40, 120], [1, "Hej, tekst"], [50, 0.5], [41, 0.9], [7, "Standard"], [72, 1], [11, 100], [21, 2200], [31, 0]);
  add([0, "LWPOLYLINE"], [5, "78"], [330, "51"], [100, "AcDbEntity"], [8, "0"], [62, 256], [100, "AcDbPolyline"], [90, 4], [70, 1], [43, 0], [10, 0], [20, 2300], [42, 0.5], [10, 1000], [20, 2300], [10, 1000], [20, 2800], [10, 0], [20, 2800]);
  add([0, "INSERT"], [5, "79"], [330, "51"], [100, "AcDbEntity"], [8, "0"], [62, 256], [100, "AcDbBlockReference"], [2, "Bolt"], [10, 4000], [20, 500], [30, 0], [41, 2], [42, 2], [43, 2], [50, 30]);
  add([0, "INSERT"], [5, "7A"], [330, "51"], [100, "AcDbEntity"], [8, "0"], [62, 256], [100, "AcDbBlockReference"], [2, "Bolt"], [10, 4000], [20, 1500], [30, 0], [41, 1], [42, 1], [43, 1], [50, 0]);
  add(...pairsOfText(extra.entities ?? ""));
  add([0, "ENDSEC"]);
  add([0, "SECTION"], [2, "OBJECTS"]);
  add([0, "DICTIONARY"], [5, "7B"], [330, 0], [100, "AcDbDictionary"], [3, "ACAD_GROUP"], [350, "7C"]);
  add([0, "DICTIONARY"], [5, "7C"], [330, "7B"], [100, "AcDbDictionary"]);
  add([0, "ENDSEC"]);
  add([0, "EOF"]);
  return dxf(g);
}

/** The DXF text with its own handle-based entities, compared as the readers give them. */
function same(a: unknown, b: unknown, path = ""): string | null {
  if (typeof a === "number" && typeof b === "number") {
    return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)) ? null : `${path}: ${a} vs ${b}`;
  }
  if (a === b) return null;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return `${path}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
  if (a instanceof Uint8Array || b instanceof Uint8Array) return null;
  const ka = Object.keys(a as object).filter((k) => (a as Record<string, unknown>)[k] !== undefined).sort();
  const kb = Object.keys(b as object).filter((k) => (b as Record<string, unknown>)[k] !== undefined).sort();
  if (ka.join() !== kb.join()) return `${path}: keys ${ka.join()} vs ${kb.join()}`;
  if (Array.isArray(a) !== Array.isArray(b)) return `${path}: array mismatch`;
  for (const k of ka) {
    const d = same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
    if (d) return d;
  }
  return null;
}

/** The entities of a drawing as the comparison keeps them: type, layer and shape. */
function keyOf(d: { entities: readonly { type: string; layer: string; shape: unknown }[] }): { type: string; layer: string; shape: unknown }[] {
  return d.entities.map((e) => ({ type: e.type, layer: e.layer, shape: e.shape }));
}

const hand = handDxf();
const handBytes = dwgFromDxf(hand);
// The only things the writer leaves out are the VPORT and DIMSTYLE table entries and the dictionary entry the app
// drawing has; no entity kind may be among the skipped.
const SKIPPABLE = new Set(["VPORT table entry", "DIMSTYLE table entry", "dictionary entry"]);
const onlySkippableTables = (skipped: Record<string, number>): boolean => Object.keys(skipped).every((k) => SKIPPABLE.has(k));
check(onlySkippableTables(handBytes.report.skipped), `every entity in the hand-built drawing is written (skipped: ${JSON.stringify(handBytes.report.skipped)}; written: ${JSON.stringify(handBytes.report.written)})`);
const readBack = parseDwg(handBytes.bytes);
const expected = parseDxf(hand);
const diff = same(keyOf(readBack), keyOf(expected));
check(diff === null, `Rodeo's DWG reader gives the DXF twin's entities (${readBack.entities.length} of ${expected.entities.length} read; ${diff ?? "every kind, layer and coordinate equal"})`);
// the writer gives every drawing an empty paper layout (Layout1) as AutoCAD does, which the reader counts as an empty
// layout; a DXF with no layouts has none to count
const layoutsAside = (skipped: Record<string, number>): string => JSON.stringify(Object.fromEntries(Object.entries(skipped).filter(([k]) => k !== "LAYOUT (empty)")));
check(layoutsAside(readBack.skipped) === JSON.stringify(expected.skipped) && readBack.skipped["LAYOUT (empty)"] === 1,
  `the DWG reader skips nothing the DXF reader does not, but the writer's empty Layout1 (${JSON.stringify(readBack.skipped)})`);

// ---- 3. CRCs, locators and sentinels -------------------------------------------------------

/** The bytes the file's locator records name, by number. */
function locatorsOf(b: Uint8Array): Map<number, { at: number; size: number }> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const count = v.getUint32(0x15, true);
  const out = new Map<number, { at: number; size: number }>();
  for (let k = 0; k < count; k++) {
    const p = 0x19 + k * 9;
    out.set(b[p], { at: v.getUint32(p + 1, true), size: v.getUint32(p + 5, true) });
  }
  return out;
}

const file = handBytes.bytes;
const loc = locatorsOf(file);
const fileCrcAt = 0x19 + loc.size * 9;
check(crc16(file.subarray(0, fileCrcAt)) === file[fileCrcAt] + (file[fileCrcAt + 1] << 8), "the file header's CRC (over 0x00 to its locators) is stored LE after them");
check(Buffer.from(file.subarray(fileCrcAt + 2, fileCrcAt + 18)).equals(Buffer.from(SENTINEL.fileHeaderEnd)), "the file header ends with the sentinel the sample has");
check(Buffer.from(file.subarray(0, 6)).toString("latin1") === "AC1015", "the version marker is AC1015");
check(file[0x0c] === 1 && new DataView(file.buffer, file.byteOffset).getUint32(0x0d, true) === 0x61 + 123, "the preview is placed after the second header (0xdc)");
const preview = 0x61 + 123;
check(Buffer.from(file.subarray(preview, preview + 16)).equals(Buffer.from(SENTINEL.imageStart)), "the preview starts with its image sentinel");
const second = file.subarray(0x61, 0x61 + 123);
check(second[0] === 0xff && second[1] === 0x77 && second[2] === 0x01, "the second header starts with the sample's marker FF 77 01");

/** A section's CRC: over its size and data, stored LE after the data, then the end sentinel. */
function sectionOk(name: string, start: readonly number[], end: readonly number[], at: number, size: number): void {
  const head = Buffer.from(file.subarray(at, at + 16)).equals(Buffer.from(start));
  const tailEnd = Buffer.from(file.subarray(at + size - 16, at + size)).equals(Buffer.from(end));
  const data = file.subarray(at + 16, at + size - 18);
  const stored = file[at + size - 18] + (file[at + size - 17] << 8);
  check(head && tailEnd && crc16(data) === stored, `${name} section: its sentinels are in place and its CRC checks (${size} bytes)`);
}
const hdr = loc.get(0);
const cls = loc.get(1);
assert.ok(hdr && cls, "header and classes locators present");
sectionOk("header", SENTINEL.headerStart, SENTINEL.headerEnd, hdr.at, hdr.size);
sectionOk("classes", SENTINEL.classesStart, SENTINEL.classesEnd, cls.at, cls.size);

// the objects: each object's size, its CRC over the size and data, and each object's handle in the map
const mapLoc = loc.get(2);
assert.ok(mapLoc, "object map locator present");
const map = file.subarray(mapLoc.at, mapLoc.at + mapLoc.size);
const offsets: [number, number][] = [];
{
  let p = 0;
  let handle = 0;
  let at = 0;
  while (p + 2 <= map.length) {
    const size = (map[p] << 8) | map[p + 1];
    const crcAt = p + size;
    const stored = (map[crcAt] << 8) | map[crcAt + 1];
    if (crc16(map.subarray(p, p + size)) !== stored) throw new Error("an object map run's CRC is wrong");
    if (size <= 2) break;
    let q = p + 2;
    while (q < p + size) {
      let step = 0;
      for (let sh = 0; ; sh += 7) {
        const x = map[q++];
        step += (x & 0x7f) * 2 ** sh;
        if ((x & 0x80) === 0) break;
      }
      let move = 0;
      for (let sh = 0; ; sh += 7) {
        const x = map[q++];
        if (x & 0x80) {
          move += (x & 0x7f) * 2 ** sh;
          continue;
        }
        move += (x & 0x3f) * 2 ** sh;
        if (x & 0x40) move = -move;
        break;
      }
      handle += step;
      at += move;
      offsets.push([handle, at]);
    }
    p += size + 2;
  }
}
check(offsets.length === Object.values(handBytes.report.written).reduce((a, b) => a + b, 0), `the object map lists every object written (${offsets.length})`);
let objectsOk = true;
for (const [, at] of offsets) {
  const size = file[at] | (file[at + 1] << 8);
  const stored = file[at + 2 + size] | (file[at + 3 + size] << 8);
  if (crc16(file.subarray(at, at + 2 + size)) !== stored) objectsOk = false;
}
check(objectsOk, "every object's CRC checks over its size and data");
check(loc.get(4)?.size === 4 && loc.get(5)?.size === 123, "the measurement is 4 bytes and the second header 123");

/** A dimension the document gives facts for: its facts (dimensionOf) and the drawables it is drawn with (its children). */
interface AppDimension {
  readonly id: string;
  readonly facts: WrittenDimensionFacts;
  readonly kids: readonly string[];
}

/** A linear and a radial dimension on the ground layer, each with its lines and text as children (the tool's drawables). */
function addDimensionParts(s: ReturnType<typeof openVwx>, ground: string): AppDimension[] {
  const linearKids = [
    s.addObject(ground, { kind: "line", a: { x: 0, y: 4600 }, b: { x: 2000, y: 4600 } }),
    s.addObject(ground, { kind: "line", a: { x: 0, y: 4000 }, b: { x: 0, y: 4700 } }),
    s.addObject(ground, { kind: "line", a: { x: 2000, y: 4000 }, b: { x: 2000, y: 4700 } }),
    s.addObject(ground, { kind: "text", at: { x: 1000, y: 4700 }, text: "2000", height: 250 }),
  ];
  const radialKids = [
    s.addObject(ground, { kind: "line", a: { x: 4000, y: 4000 }, b: { x: 4400, y: 4000 } }),
    s.addObject(ground, { kind: "text", at: { x: 4200, y: 4100 }, text: "R200", height: 250 }),
  ];
  return [
    { id: "dim-linear", facts: { a: { x: 0, y: 4000 }, b: { x: 2000, y: 4000 }, u: { x: 1, y: 0 }, offset: 600 }, kids: linearKids },
    { id: "dim-radial", facts: { kind: "radial", diameter: false, a: { x: 4000, y: 4000 }, b: { x: 4400, y: 4000 } }, kids: radialKids },
  ];
}

/**
 * The document with its dimensions as the tool makes them: each dimension an object on the ground layer (type 63, no
 * shape) with its drawables as children, its facts given by dimensionOf. Without facts the same drawables are flat.
 */
function withDimensionParts(base: VwxDocument, ground: string, parts: readonly AppDimension[]): VwxDocument {
  const childIds = new Set(parts.flatMap((p) => p.kids));
  const at = new Map(base.objects(ground).map((o): [string, ObjectInfo] => [o.id, o]));
  const synthetic: ObjectInfo[] = parts.flatMap((p): ObjectInfo[] => {
    const dim: ObjectInfo = { id: p.id, type: 63, typeName: "type-63", kind: "other", layerId: ground, parentId: null, classIndex: 0, className: "None", shape: null, attrs: null };
    const kids = p.kids.map((id): ObjectInfo => ({ ...(at.get(id) as ObjectInfo), parentId: p.id }));
    return [dim, ...kids];
  });
  const extra: Record<string | symbol, unknown> = {
    objects: (layerId: string): ObjectInfo[] =>
      layerId === ground ? [...base.objects(layerId).filter((o) => !childIds.has(o.id)), ...synthetic] : base.objects(layerId),
    dimensionOf: (id: string): WrittenDimensionFacts | null => parts.find((p) => p.id === id)?.facts ?? null,
  };
  return new Proxy(base, {
    get(target, prop) {
      if (prop in extra) return extra[prop];
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

// ---- 4. a drawing from the app's own model --------------------------------------------------------

{
  const s = openVwx(blankDrawing("mm"), "dwg-check.vwx");
  const ground = s.doc.layers()[0].id;
  const upper = s.createLayer("Upper", "design", 100);
  s.setLayerVisibility(upper, "hidden");
  s.createLineType("Dash test", [0.1, 0.05], new Map());
  const dash = s.doc.lineTypes().find((t) => t.name === "Dash test")?.style;
  if (dash === undefined) throw new Error("the dashed line type was not made");
  s.addObject(ground, { kind: "rect", x0: 0, y0: 0, x1: 2000, y1: 1000 });
  s.addObject(ground, { kind: "polyline", points: [{ x: 0, y: 1200 }, { x: 1000, y: 1400 }, { x: 2000, y: 1200 }], closed: false });
  s.addObject(ground, { kind: "line", a: { x: 0, y: 2000 }, b: { x: 2000, y: 2000 } }, undefined, { lineStyle: dash });
  s.addObject(ground, { kind: "arc", center: { x: 3000, y: 500 }, radius: 400, startAngle: 0, sweepAngle: 360 });
  s.addObject(ground, { kind: "arc", center: { x: 6000, y: 500 }, radius: 400, startAngle: 0, sweepAngle: 90 });
  s.addObject(upper, { kind: "line", a: { x: 0, y: 3000 }, b: { x: 2000, y: 3000 } });
  const appDoc = withDimensionParts(s.doc, ground, addDimensionParts(s, ground));
  const app = exportDwg(appDoc);
  const twin = parseDxf(exportDxf(appDoc, { version: "2000" }));
  const appRead = parseDwg(app.bytes);
  const d = same(keyOf(appRead), keyOf(twin));
  check(d === null, `an app drawing (${appRead.entities.length} entities, a linear and a radial dimension among them) reads back as its DXF twin ${d ?? ""}`);
  check(app.report.written.DIMENSION === 2 && app.report.written.DIMSTYLE === 1, `the app drawing's two dimensions and its Standard style are written (${JSON.stringify(app.report.written)})`);
  check(onlySkippableTables(app.report.skipped), `the app drawing writes every entity (skipped: ${JSON.stringify(app.report.skipped)})`);
}

// ---- 5. an object of 32 KB or more: its size is a four-byte modular short -------------------------------

{
  const s = openVwx(blankDrawing("mm"), "dwg-check-big.vwx");
  const ground = s.doc.layers()[0].id;
  const points = Array.from({ length: 4000 }, (_, i) => ({ x: i * 10, y: 1000 * Math.sin(i / 50) }));
  s.addObject(ground, { kind: "polyline", points, closed: false });
  s.addObject(ground, { kind: "line", a: { x: 0, y: 0 }, b: { x: 100, y: 0 } });
  const big = exportDwg(s.doc);
  const read = parseDwg(big.bytes);
  const twin = parseDxf(exportDxf(s.doc, { version: "2000" }));
  const d = same(keyOf(read), keyOf(twin));
  check(big.bytes.length > 40000 && d === null, `a polyline of 4,000 points (an object over 32 KB) and the line after it read back as their DXF twin ${d ?? ""}`);
}

// ---- 5b. an object map of several runs: each run counts its steps from handle 0 at place 0 -----------------------

{
  const s = openVwx(blankDrawing("mm"), "dwg-check-many.vwx");
  const ground = s.doc.layers()[0].id;
  for (let i = 0; i < 3000; i++) s.addObject(ground, { kind: "line", a: { x: i, y: i * 0.5 }, b: { x: i + 10, y: i * 0.5 + 3 } });
  const many = exportDwg(s.doc);
  const read = parseDwg(many.bytes);
  const twin = parseDxf(exportDxf(s.doc, { version: "2000" }));
  const d = same(keyOf(read), keyOf(twin));
  check(read.entities.length === 3000 && d === null, `3,000 lines (an object map of several runs) read back as their DXF twin (${read.entities.length} read) ${d ?? ""}`);
}

// ---- 6. entities of stage 2: a DXF twin with the entity inserted, written, read back with strictCrc ----------

/** The AutoCAD 2000 test drawing with extra entity groups put in its model space before the ENTITIES section ends. */
function handWith(extra: string): string {
  const marker = "0\nENDSEC\n0\nSECTION\n2\nOBJECTS\n";
  const text = handDxf();
  if (!text.includes(marker)) throw new Error("the test drawing's ENTITIES section is not where the check expects it");
  return text.replace(marker, extra + "\n" + marker);
}

/** Writes a DXF text as DWG (strict on checksums), reads the DWG back and compares its entities with the DXF twin's. */
function twinOk(text: string): { diff: string | null; read: number; twin: number; skipped: Record<string, number> } {
  const out = dwgFromDxf(text);
  const read = parseDwg(out.bytes, new Map(), new Map(), { strictCrc: true });
  const twin = parseDxf(text);
  return { diff: same(keyOf(read), keyOf(twin)), read: read.entities.length, twin: twin.entities.length, skipped: out.report.skipped };
}

const HATCH_POLY = [
  "0\nHATCH\n5\nA1\n330\n51\n100\nAcDbEntity\n8\n0\n62\n256\n100\nAcDbHatch\n10\n0\n20\n0\n30\n0\n210\n0\n220\n0\n230\n1\n2\nSOLID\n70\n1\n71\n0\n91\n2",
  "\n92\n19\n72\n1\n73\n1\n93\n3\n10\n0\n20\n0\n42\n0\n10\n3000\n20\n0\n42\n0.5\n10\n3000\n20\n2000\n42\n0",
  "\n92\n3\n72\n1\n73\n1\n93\n4\n10\n1000\n20\n1000\n42\n0\n10\n2000\n20\n1000\n42\n0\n10\n2000\n20\n1500\n42\n0\n10\n1000\n20\n1500\n42\n0",
  "\n75\n0\n76\n1\n98\n0\n",
  "0\nLINE\n5\nA2\n330\n51\n100\nAcDbEntity\n8\n0\n62\n256\n100\nAcDbLine\n10\n0\n20\n0\n30\n0\n11\n1\n21\n0\n31\n0",
].join("");
const HATCH_EDGES = [
  "0\nHATCH\n5\nA3\n330\n51\n100\nAcDbEntity\n8\nWall: plan\n62\n256\n100\nAcDbHatch\n10\n0\n20\n0\n30\n0\n210\n0\n220\n0\n230\n1\n2\nANGLE\n70\n0\n71\n1\n91\n1",
  "\n92\n1\n93\n4\n72\n1\n10\n0\n20\n0\n11\n1000\n21\n0",
  "\n72\n2\n10\n500\n20\n500\n40\n300\n50\n30\n51\n150\n73\n1",
  "\n72\n3\n10\n2000\n20\n500\n11\n400\n21\n0\n40\n0.5\n50\n0\n51\n270\n73\n0",
  "\n72\n4\n94\n3\n73\n1\n74\n0\n95\n8\n96\n4\n40\n0\n40\n0\n40\n0\n40\n0\n40\n1\n40\n1\n40\n1\n40\n1",
  "\n10\n3000\n20\n0\n42\n1\n10\n3200\n20\n900\n42\n0.5\n10\n3500\n20\n0\n42\n1\n10\n3200\n20\n-900\n42\n2",
  "\n97\n0\n75\n0\n76\n0\n52\n45\n41\n2\n77\n1\n78\n2",
  "\n53\n0\n43\n10\n44\n20\n45\n0\n46\n5\n79\n2\n49\n3\n49\n-1.5",
  "\n53\n90\n43\n0\n44\n0\n45\n2\n46\n0\n79\n0",
  "\n98\n1\n10\n3300\n20\n400",
  "\n0\nLINE\n5\nA4\n330\n51\n100\nAcDbEntity\n8\n0\n62\n256\n100\nAcDbLine\n10\n0\n20\n0\n30\n0\n11\n1\n21\n0\n31\n0",
].join("");
const MTEXT_LINES = [
  "0\nMTEXT\n5\nB1\n330\n51\n100\nAcDbEntity\n8\n0\n62\n256\n100\nAcDbMText\n10\n100\n20\n200\n30\n0\n40\n2.5\n41\n0\n71\n1\n72\n1",
  "\n3\nFirst line\\P\n1\nSecond line\\Pthird",
  "\n11\n1\n21\n0\n31\n0",
  "\n0\nLINE\n5\nB2\n330\n51\n100\nAcDbEntity\n8\n0\n62\n256\n100\nAcDbLine\n10\n0\n20\n0\n30\n0\n11\n1\n21\n0\n31\n0",
].join("");

for (const [name, extra] of [
  ["a solid hatch with an outer loop and a hole, both polylines with bulges", HATCH_POLY],
  ["a pattern hatch with line, arc, ellipse and spline edges and two pattern lines, with seed points", HATCH_EDGES],
  ["an MTEXT of three lines (its groups 3 and 1 joined)", MTEXT_LINES],
] as const) {
  const r = twinOk(handWith(extra));
  check(r.diff === null && r.read === r.twin && r.read > 0, `${name} is written and read back with strictCrc as its DXF twin (${r.read} of ${r.twin} entities) ${r.diff ?? ""}`);
}

// ---- 7. polylines in every form, and splines in both forms (each written, read back with strictCrc) ----------

const POLY_2D = [
  "0\nPOLYLINE\n5\n201\n330\n51\n100\nAcDbEntity\n8\n0\n62\n256\n100\nAcDb2dPolyline\n66\n1\n10\n0\n20\n0\n30\n0\n70\n1\n40\n0.25\n41\n0.25\n39\n2\n75\n0",
  "\n0\nVERTEX\n5\n202\n330\n51\n100\nAcDbEntity\n8\n0\n62\n256\n100\nAcDbVertex\n100\nAcDb2dVertex\n10\n0\n20\n0\n30\n0\n40\n0.5\n41\n0.5\n42\n0\n70\n0",
  "\n0\nVERTEX\n5\n203\n330\n51\n100\nAcDbEntity\n8\n0\n62\n256\n100\nAcDbVertex\n100\nAcDb2dVertex\n10\n1000\n20\n0\n30\n0\n40\n0.2\n41\n0.6\n42\n0.5\n70\n0",
  "\n0\nVERTEX\n5\n204\n330\n51\n100\nAcDbEntity\n8\n0\n62\n256\n100\nAcDbVertex\n100\nAcDb2dVertex\n10\n1000\n20\n800\n30\n0\n40\n0\n41\n0\n42\n0\n70\n0",
  "\n0\nSEQEND\n5\n205\n330\n51\n100\nAcDbEntity\n8\n0",
].join("");
const POLY_3D = [
  "0\nPOLYLINE\n5\n211\n330\n51\n100\nAcDbEntity\n8\n0\n62\n256\n100\nAcDb3dPolyline\n66\n1\n10\n0\n20\n0\n30\n0\n70\n9\n75\n0",
  "\n0\nVERTEX\n5\n212\n330\n51\n100\nAcDbEntity\n8\n0\n100\nAcDbVertex\n100\nAcDb3dPolylineVertex\n10\n100\n20\n200\n30\n5\n70\n32",
  "\n0\nVERTEX\n5\n213\n330\n51\n100\nAcDbEntity\n8\n0\n100\nAcDbVertex\n100\nAcDb3dPolylineVertex\n10\n900\n20\n200\n30\n-40\n70\n32",
  "\n0\nVERTEX\n5\n214\n330\n51\n100\nAcDbEntity\n8\n0\n100\nAcDbVertex\n100\nAcDb3dPolylineVertex\n10\n900\n20\n1400\n30\n12\n70\n32",
  "\n0\nSEQEND\n5\n215\n330\n51\n100\nAcDbEntity\n8\n0",
].join("");
const POLY_MESH = [
  "0\nPOLYLINE\n5\n221\n330\n51\n100\nAcDbEntity\n8\n0\n62\n256\n100\nAcDbPolygonMesh\n66\n1\n10\n0\n20\n0\n30\n0\n70\n16\n71\n2\n72\n2\n75\n0",
  "\n0\nVERTEX\n5\n222\n330\n51\n100\nAcDbEntity\n8\n0\n100\nAcDbVertex\n100\nAcDbPolygonMeshVertex\n10\n0\n20\n0\n30\n0\n70\n64",
  "\n0\nVERTEX\n5\n223\n330\n51\n100\nAcDbEntity\n8\n0\n100\nAcDbVertex\n100\nAcDbPolygonMeshVertex\n10\n1000\n20\n0\n30\n0\n70\n64",
  "\n0\nVERTEX\n5\n224\n330\n51\n100\nAcDbEntity\n8\n0\n100\nAcDbVertex\n100\nAcDbPolygonMeshVertex\n10\n0\n20\n1000\n30\n300\n70\n64",
  "\n0\nVERTEX\n5\n225\n330\n51\n100\nAcDbEntity\n8\n0\n100\nAcDbVertex\n100\nAcDbPolygonMeshVertex\n10\n1000\n20\n1000\n30\n0\n70\n64",
  "\n0\nSEQEND\n5\n226\n330\n51\n100\nAcDbEntity\n8\n0",
].join("");
const POLY_PFACE = [
  "0\nPOLYLINE\n5\n231\n330\n51\n100\nAcDbEntity\n8\n0\n62\n256\n100\nAcDbPolyFaceMesh\n66\n1\n10\n0\n20\n0\n30\n0\n70\n64\n71\n4\n72\n2",
  "\n0\nVERTEX\n5\n232\n330\n51\n100\nAcDbEntity\n8\n0\n100\nAcDbVertex\n100\nAcDbPolyFaceMeshVertex\n10\n0\n20\n0\n30\n0\n70\n192",
  "\n0\nVERTEX\n5\n233\n330\n51\n100\nAcDbEntity\n8\n0\n100\nAcDbVertex\n100\nAcDbPolyFaceMeshVertex\n10\n1000\n20\n0\n30\n0\n70\n192",
  "\n0\nVERTEX\n5\n234\n330\n51\n100\nAcDbEntity\n8\n0\n100\nAcDbVertex\n100\nAcDbPolyFaceMeshVertex\n10\n1000\n20\n1000\n30\n0\n70\n192",
  "\n0\nVERTEX\n5\n235\n330\n51\n100\nAcDbEntity\n8\n0\n100\nAcDbVertex\n100\nAcDbPolyFaceMeshVertex\n10\n0\n20\n1000\n30\n0\n70\n192",
  "\n0\nVERTEX\n5\n236\n330\n51\n100\nAcDbEntity\n8\n0\n100\nAcDbFaceRecord\n10\n0\n20\n0\n30\n0\n70\n128\n71\n1\n72\n2\n73\n3",
  "\n0\nVERTEX\n5\n237\n330\n51\n100\nAcDbEntity\n8\n0\n100\nAcDbFaceRecord\n10\n0\n20\n0\n30\n0\n70\n128\n71\n1\n72\n3\n73\n4\n74\n-2",
  "\n0\nSEQEND\n5\n238\n330\n51\n100\nAcDbEntity\n8\n0",
].join("");
const SPLINE_CTRL = [
  "0\nSPLINE\n5\n241\n330\n51\n100\nAcDbEntity\n8\n0\n62\n256\n100\nAcDbSpline\n210\n0\n220\n0\n230\n1\n70\n12\n71\n3\n72\n8\n73\n4\n74\n0",
  "\n40\n0\n40\n0\n40\n0\n40\n0\n40\n1\n40\n1\n40\n1\n40\n1",
  "\n10\n0\n20\n0\n30\n0\n41\n1\n10\n1000\n20\n2000\n30\n0\n41\n2\n10\n3000\n20\n0\n30\n0\n41\n1\n10\n4000\n20\n2000\n30\n0\n41\n1",
].join("");
const SPLINE_FIT = [
  "0\nSPLINE\n5\n242\n330\n51\n100\nAcDbEntity\n8\n0\n62\n256\n100\nAcDbSpline\n210\n0\n220\n0\n230\n1\n70\n8\n71\n3\n72\n0\n73\n0\n74\n4",
  "\n12\n0\n22\n0\n32\n0\n13\n0\n23\n0\n33\n0",
  "\n11\n0\n21\n0\n31\n0\n11\n1000\n21\n700\n31\n0\n11\n2000\n21\n0\n31\n0\n11\n3000\n21\n-500\n31\n0",
].join("");

for (const [name, extra] of [
  ["a polygon mesh of 2 by 2 vertices", POLY_MESH],
  ["a polyface mesh of four vertices and two faces (one a triangle)", POLY_PFACE],
  ["a control-point spline of degree 3 with weights", SPLINE_CTRL],
  ["a fit-point spline with its end tangents", SPLINE_FIT],
] as const) {
  const r = twinOk(handWith(extra));
  check(r.diff === null && r.read === r.twin && r.read > 0, `${name} is written and read back with strictCrc as its DXF twin (${r.read} of ${r.twin} entities) ${r.diff ?? ""}`);
}

// ---- 8. fields the reader does not carry, read straight from the written objects (through the exported Bits) -------

/** The object map of a written DWG (R2000): handle to the file offset of the object, which the map counts from the start. */
function objectOffsetsOf(bytes: Uint8Array): Map<number, number> {
  const loc = locatorsOf(bytes);
  const m = loc.get(2);
  assert.ok(m, "object map locator present");
  const map = bytes.subarray(m.at, m.at + m.size);
  const out = new Map<number, number>();
  let p = 0;
  let handle = 0;
  let at = 0;
  while (p + 2 <= map.length) {
    const size = (map[p] << 8) | map[p + 1];
    if (size <= 2) break;
    let q = p + 2;
    while (q < p + size) {
      let step = 0;
      for (let sh = 0; ; sh += 7) {
        const x = map[q++];
        step += (x & 0x7f) * 2 ** sh;
        if ((x & 0x80) === 0) break;
      }
      let move = 0;
      for (let sh = 0; ; sh += 7) {
        const x = map[q++];
        if (x & 0x80) {
          move += (x & 0x7f) * 2 ** sh;
          continue;
        }
        move += (x & 0x3f) * 2 ** sh;
        if (x & 0x40) move = -move;
        break;
      }
      handle += step;
      at += move;
      out.set(handle, at);
    }
    p += size + 2;
  }
  return out;
}

/** The exported Bits over a written file, which needs only the bytes and the version (R2000 here). */
function bitsAt(bytes: Uint8Array, bitPos: number): Bits {
  const file = { bytes, v: 1015, maint: 0, decoder: new TextDecoder("latin1") };
  return new Bits(bytes, bitPos, file as unknown as ConstructorParameters<typeof Bits>[2]);
}

/**
 * Opens a written object at its file offset: its type and handle, and the bit cursor at its data (past the modular
 * short size, the type, the data's bit count, the handle, the EED size and, for an entity, the graphic flag).
 */
function openObject(bytes: Uint8Array, at: number, entity: boolean): { type: number; handle: number; b: Bits } {
  const big = (bytes[at + 1] & 0x80) !== 0;
  const b = bitsAt(bytes, (at + (big ? 4 : 2)) * 8);
  const type = b.bs();
  b.rl();
  const handle = b.handle();
  b.bs();
  if (entity) b.bit();
  return { type, handle, b };
}

/** An entity's common data as the writer lays it out (mode, reactors, no-links flag, colour, scale, flags, visibility, weight). */
function skipCommon(b: Bits): void {
  b.bb();
  b.bl();
  b.bit();
  b.bs();
  b.bd();
  b.bb();
  b.bb();
  b.bs();
  b.byte();
}

function near(a: number, b: number): boolean {
  return Math.abs(a - b) < 1e-9;
}

function pointNear(p: { x: number; y: number; z: number }, x: number, y: number, z: number): boolean {
  return near(p.x, x) && near(p.y, y) && near(p.z, z);
}

// a 2D polyline (widths 0.25 and 0.25, thickness 2, closed, one bulge) and a 3D polyline with real z, read per field
{
  const bytes = dwgFromDxf(handWith(POLY_2D)).bytes;
  const at = objectOffsetsOf(bytes);
  const poly = openObject(bytes, at.get(0x201)!, true);
  skipCommon(poly.b);
  const flags = poly.b.bs();
  const curve = poly.b.bs();
  const start = poly.b.bd();
  const end = poly.b.bd();
  const thickness = poly.b.bt();
  const elevation = poly.b.bd();
  const ext = poly.b.be();
  check(
    poly.type === 15 && flags === 1 && curve === 0 && near(start, 0.25) && near(end, 0.25) && near(thickness, 2) && near(elevation, 0) && pointNear(ext, 0, 0, 1),
    `the 2D polyline's fields are read back as the DXF gives them (flags ${flags}, widths ${start} and ${end}, thickness ${thickness}, elevation ${elevation})`,
  );

  const vertexFields = (handleValue: number): { flags: number; p: { x: number; y: number; z: number }; start: number; end: number; bulge: number; tangent: number } => {
    const v = openObject(bytes, at.get(handleValue)!, true);
    skipCommon(v.b);
    const flagsV = v.b.byte();
    const p = v.b.bd3();
    const first = v.b.bd();
    let s = first;
    let e = first;
    if (first < 0) {
      s = -first;
      e = -first;
    } else {
      e = v.b.bd();
    }
    const bulge = v.b.bd();
    const tangent = v.b.bd();
    if (v.type !== 10) throw new Error(`object ${handleValue} is type ${v.type}, not a 2D vertex`);
    return { flags: flagsV, p, start: s, end: e, bulge, tangent };
  };
  const v202 = vertexFields(0x202);
  check(
    v202.flags === 0 && pointNear(v202.p, 0, 0, 0) && near(v202.start, 0.5) && near(v202.end, 0.5) && near(v202.bulge, 0),
    `the 2D vertex with a constant width 0.5 is written as the one negated width and reads back as 0.5 at both ends`,
  );
  const v203 = vertexFields(0x203);
  check(
    v203.flags === 0 && pointNear(v203.p, 1000, 0, 0) && near(v203.start, 0.2) && near(v203.end, 0.6) && near(v203.bulge, 0.5) && near(v203.tangent, 0),
    `the 2D vertex with widths 0.2 and 0.6 and a bulge of 0.5 reads back as given (widths ${v203.start} and ${v203.end}, bulge ${v203.bulge})`,
  );
  const v204 = vertexFields(0x204);
  check(
    pointNear(v204.p, 1000, 800, 0) && near(v204.start, 0) && near(v204.end, 0) && near(v204.bulge, 0),
    `the 2D vertex with no widths or bulge reads back as zeros`,
  );
}

{
  const bytes = dwgFromDxf(handWith(POLY_3D)).bytes;
  const at = objectOffsetsOf(bytes);
  const poly = openObject(bytes, at.get(0x211)!, true);
  skipCommon(poly.b);
  const curve = poly.b.byte();
  const flags = poly.b.byte();
  check(poly.type === 16 && curve === 0 && flags === 9, `the 3D polyline's curve and flags (0 and ${flags}, 9 for 3D and closed) read back`);
  const want: [number, number, number][] = [
    [100, 200, 5],
    [900, 200, -40],
    [900, 1400, 12],
  ];
  want.forEach(([x, y, z], k) => {
    const v = openObject(bytes, at.get(0x212 + k)!, true);
    skipCommon(v.b);
    const flagsV = v.b.byte();
    const p = v.b.bd3();
    check(
      v.type === 11 && flagsV === 32 && pointNear(p, x, y, z),
      `the 3D vertex ${k + 1} reads back at (${p.x}, ${p.y}, ${p.z}) with its z, as the DXF gives (${x}, ${y}, ${z})`,
    );
  });
}

// MTEXT: the fields the reader does not use (extents, line spacing) and the ones it does, straight from the object
{
  const bytes = dwgFromDxf(handWith(MTEXT_LINES)).bytes;
  const at = objectOffsetsOf(bytes);
  const m = openObject(bytes, at.get(0xb1)!, true);
  skipCommon(m.b);
  const ins = m.b.bd3();
  const ext = m.b.bd3();
  const xdir = m.b.bd3();
  const rectWidth = m.b.bd();
  const height = m.b.bd();
  const attach = m.b.bs();
  const direction = m.b.bs();
  const extentsHeight = m.b.bd();
  const extentsWidth = m.b.bd();
  const text = m.b.tv();
  const spaceStyle = m.b.bs();
  const spaceFactor = m.b.bd();
  check(
    m.type === 44 && pointNear(ins, 100, 200, 0) && pointNear(ext, 0, 0, 1) && pointNear(xdir, 1, 0, 0),
    `the MTEXT's insertion point, normal and x direction read back as the DXF gives them`,
  );
  check(
    near(rectWidth, 0) && near(height, 2.5) && attach === 1 && direction === 1,
    `the MTEXT's reference width (${rectWidth}), height (${height}), attachment (${attach}) and direction (${direction}) read back`,
  );
  check(
    text === "First line\\PSecond line\\Pthird" && spaceStyle === 1 && near(spaceFactor, 1),
    `the MTEXT's text is its groups 3 and 1 joined, and its line spacing style and factor read back as written`,
  );
  check(
    near(extentsHeight, 0) && near(extentsWidth, 0),
    `the MTEXT's extents are written as 0 (the reader ignores them; AutoCAD recomputes them)`,
  );
}

// ---- 9. handle codes, field by field, as AutoCAD writes them (sample_2000.dwg) -----------------------

/** A handle reference of an object: the field it is, by name, and its code. */
interface Ref {
  readonly field: string;
  readonly code: number;
}

/** The object types that are entities, among those the writer and sample_2000.dwg hold (the rest are not graphic). */
const ENTITY_TYPES = new Set([1, 4, 5, 6, 7, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 27, 28, 29, 30, 31, 35, 36, 44, 77, 78]);

/** The table controls, whose own entries are soft owners except the hard owners at the end (BLOCK_CONTROL and LTYPE_CONTROL). */
const CONTROL_TYPES = new Set([48, 50, 52, 56, 60, 62, 64, 66, 68, 70]);

/**
 * The codes AutoCAD writes for the references an object holds after its common fields, by object type, as sample_2000.dwg
 * has them (read 2026-12-07 with the walk below). A null handle has the code of the field it stands in for.
 */
const SPECIFIC_CODES: Readonly<Record<number, readonly number[]>> = {
  1: [5], // TEXT: its text style
  44: [5], // MTEXT: its text style
  7: [5], // INSERT: its block (an INSERT with attributes also holds their handles, not listed here)
  15: [4, 4, 3], // POLYLINE 2D: first vertex, last vertex, SEQEND
  16: [4, 4, 3], // POLYLINE 3D
  29: [4, 4, 3], // polyface mesh
  30: [4, 4, 3], // polygon mesh
  502: [4, 4, 5, 5], // LAYOUT: its block record, no active viewport, no base UCS, no named UCS
  65: [5, 5, 5], // VPORT (*Active): three null hard pointers after its owner and extension dictionary, as sample_2000 has them
  501: [], // ACDBPLACEHOLDER: none
  51: [5, 5, 5], // LAYER: null, plot style name, line type
  53: [5], // STYLE: null
  57: [5], // LTYPE: null
  67: [5], // APPID: null
};

/** The code each common field has: the owner is a soft pointer, the xdic a hard owner, the links soft pointers, the layer and line type hard pointers. */
const COMMON_CODE: Readonly<Record<string, number>> = { owner: 4, reactor: 4, xdic: 3, prev: 4, next: 4, layer: 5, ltype: 5, plotstyle: 5 };

/**
 * Reads an object's references as the reader walks them, each with its field and code: the common fields first (the
 * owner for mode 0, the reactors, the extension dictionary, the links unless Nolinks, the layer, and the line type and
 * plot style when their flags say so), a dictionary's entries, then the object's own references, which are left by code.
 */
function refsOf(bytes: Uint8Array, at: number): { type: number; common: Ref[]; own: number[] } {
  const m = bitsAt(bytes, at * 8);
  const size = m.ms();
  const start = m.pos;
  const type = m.bs();
  const hpos = start + m.rl();
  const handle = m.handle();
  for (let eed = m.bs(); eed !== 0; eed = m.bs()) {
    m.handle();
    m.pos += eed * 8;
  }
  const entity = ENTITY_TYPES.has(type);
  if (entity) m.bit(); // no graphic image
  const end = start + size * 8;
  const d = bitsAt(bytes, m.pos);
  const h = bitsAt(bytes, hpos);
  const common: Ref[] = [];
  const read = (field: string): void => {
    const code = h.byte() >> 4;
    h.pos -= 8;
    h.handle(handle);
    common.push({ field, code });
  };
  if (entity) {
    if (d.bb() === 0) read("owner");
    for (let k = d.bl(); k > 0; k--) read("reactor");
    read("xdic");
    if (d.bit() === 0) {
      read("prev");
      read("next");
    }
    d.bs();
    d.bd();
    read("layer");
    if (d.bb() === 3) read("ltype");
    if (d.bb() === 3) read("plotstyle");
  } else {
    read("owner");
    for (let k = d.bl(); k > 0; k--) read("reactor");
    read("xdic");
    if (type === 42 || type === 500) {
      // the entry count, the cloning flag and the hard owner flag, then the names; each entry's handle follows the common ones
      const n = d.bl();
      d.bs();
      d.byte();
      for (let k = 0; k < n; k++) d.tv();
      for (let k = 0; k < n; k++) read("entry");
    }
  }
  const own: number[] = [];
  while (h.pos + 8 <= end) {
    own.push(h.byte() >> 4);
    h.pos -= 8;
    h.handle(handle);
  }
  return { type, common, own };
}

/**
 * The first field of an object whose code is not AutoCAD's, or null. A control's entries are soft owners (2) and its two
 * hard owners (3) come last (BLOCK_CONTROL's spaces, LTYPE_CONTROL's BYBLOCK and BYLAYER); a dictionary's entries are
 * soft owners; an entity or table record's own references are those SPECIFIC_CODES gives, and none for other types.
 */
function codeMismatch(w: { type: number; common: Ref[]; own: number[] }): string | null {
  for (const r of w.common) {
    if (r.field === "entry") {
      if (r.code !== 2) return `a dictionary entry has code ${r.code}, AutoCAD writes 2`;
      continue;
    }
    const want = COMMON_CODE[r.field];
    if (want !== undefined && r.code !== want) return `${r.field} of type ${w.type} has code ${r.code}, AutoCAD writes ${want}`;
  }
  if (CONTROL_TYPES.has(w.type)) {
    const hard = w.type === 48 || w.type === 56 ? 2 : 0;
    const split = w.own.length - hard;
    if (w.own.slice(0, split).some((c) => c !== 2) || w.own.slice(split).some((c) => c !== 3)) return `control ${w.type} has codes ${w.own.join(",")}`;
    return null;
  }
  if (w.type === 49) {
    // BLOCK_HEADER: its BLOCK, first and last entity and ENDBLK, then one soft pointer per INSERT that places the block, then its LAYOUT
    const head = [5, 3, 4, 4, 3];
    const inserts = w.own.length - head.length - 1;
    const want = [...head, ...Array.from({ length: Math.max(0, inserts) }, () => 4), 5];
    if (w.own.length < head.length + 1 || w.own.some((c, k) => c !== want[k])) return `type 49 has codes ${w.own.join(",")}, AutoCAD writes ${want.join(",")} (the last code is its LAYOUT)`;
    return null;
  }
  if (w.type === 73) {
    // MLINESTYLE: no handles of its own before R2018 (each line's line type is an index in the data)
    return w.own.length === 0 ? null : `type 73 has codes ${w.own.join(",")}, AutoCAD writes none`;
  }
  if (w.type === 500) {
    // DICTIONARYWDFLT: the entries are soft owners (checked above), then its default, a hard pointer
    return w.own.length === 1 && w.own[0] === 5 ? null : `type 500 has codes ${w.own.join(",")}, AutoCAD writes 5 for its default`;
  }
  const want = SPECIFIC_CODES[w.type] ?? [];
  if (w.own.length !== want.length || w.own.some((c, k) => c !== want[k])) return `type ${w.type} has codes ${w.own.join(",")}, AutoCAD writes ${want.join(",")}`;
  return null;
}

/** Every object of a file, checked field by field: the first mismatch and the count of objects looked at. */
function handCodesOf(bytes: Uint8Array): { objects: number; mismatch: string | null } {
  let objects = 0;
  for (const [, at] of objectOffsetsOf(bytes)) {
    objects++;
    const bad = codeMismatch(refsOf(bytes, at));
    if (bad !== null) return { objects, mismatch: bad };
  }
  return { objects, mismatch: null };
}

/** The codes the header's handle variables have in sample_2000.dwg (name, code), read with the reader's header order. */
const HEADER_HANDLE_CODES: ReadonlyMap<string, number> = new Map([
  ["CVPORT", 5], ["HANDSEED", 0], ["CLAYER", 5], ["TEXTSTYLE", 5], ["CELTYPE", 5], ["DIMSTYLE", 5], ["CMLSTYLE", 5],
  ["UCSNAME_PSPACE", 5], ["PUCSORTHOREF", 5], ["PUCSBASE", 5], ["UCSNAME_MSPACE", 5], ["UCSORTHOREF", 5], ["UCSBASE", 5],
  ["DIMTXSTY", 5], ["DIMLDRBLK", 5], ["DIMBLK", 5], ["DIMBLK1", 5], ["DIMBLK2", 5],
  ["BLOCK_CONTROL", 3], ["LAYER_CONTROL", 3], ["STYLE_CONTROL", 3], ["LINETYPE_CONTROL", 3], ["VIEW_CONTROL", 3], ["UCS_CONTROL", 3],
  ["VPORT_CONTROL", 3], ["APPID_CONTROL", 3], ["DIMSTYLE_CONTROL", 3], ["VIEWPORT_ENTITY_HEADER_CONTROL", 3],
  ["DICTIONARY_ACAD_GROUP", 5], ["DICTIONARY_ACAD_MLINESTYLE", 5], ["DICTIONARY_NAMED_OBJECTS", 3], ["DICTIONARY_LAYOUTS", 5],
  ["DICTIONARY_PLOTSETTINGS", 5], ["DICTIONARY_PLOTSTYLES", 5], ["BLOCK_RECORD_PAPER_SPACE", 5], ["BLOCK_RECORD_MODEL_SPACE", 5],
  ["LTYPE_BYLAYER", 5], ["LTYPE_BYBLOCK", 5], ["LTYPE_CONTINUOUS", 5],
]);

/** The header's handle variables of a written file, with their codes, read with the reader's header order. */
function headerCodesOf(bytes: Uint8Array): Map<string, number> {
  const out = new Map<string, number>();
  const loc = locatorsOf(bytes).get(0);
  assert.ok(loc, "header locator present");
  const m = bitsAt(bytes, (loc.at + 16) * 8);
  m.rl();
  let cpsnType = 0;
  for (const item of headerItemsFor(1015)) {
    switch (item.kind) {
      case "B": m.bit(); break;
      case "BS": {
        const n = m.bs();
        if (item.name === "CEPSNTYPE") cpsnType = n;
        break;
      }
      case "CMC": m.bs(); break;
      case "BL": m.bl(); break;
      case "BD": m.bd(); break;
      case "RC": m.byte(); break;
      case "3BD": m.bd3(); break;
      case "2RD": m.rd2(); break;
      case "TV": case "T": m.tv(); break;
      case "H": {
        if (item.name === "CPSNID_IF_CEPSNTYPE_3" && cpsnType !== 3) break;
        const save = m.pos;
        const code = m.byte() >> 4;
        m.pos = save;
        m.handle(0);
        out.set(item.name, code);
        break;
      }
      default: throw new Error(`the header item ${item.name} has kind ${item.kind}`);
    }
  }
  return out;
}

{
  // every object the writer makes, against AutoCAD's codes for the same fields: the hand-built drawing and each stage 2 form
  const drawings: [string, string][] = [
    ["the hand-built drawing", handDxf()],
    ["hatch with a polyline path", handWith(HATCH_POLY)],
    ["hatch with edge paths", handWith(HATCH_EDGES)],
    ["MTEXT", handWith(MTEXT_LINES)],
    ["2D polyline", handWith(POLY_2D)],
    ["3D polyline", handWith(POLY_3D)],
    ["polygon mesh", handWith(POLY_MESH)],
    ["polyface mesh", handWith(POLY_PFACE)],
    ["spline (control points)", handWith(SPLINE_CTRL)],
    ["spline (fit points)", handWith(SPLINE_FIT)],
  ];
  for (const [what, text] of drawings) {
    const built = handCodesOf(dwgFromDxf(text).bytes);
    check(built.mismatch === null, `${what}: every handle the writer makes has the code AutoCAD gives its field (${built.objects} objects${built.mismatch ? `: ${built.mismatch}` : ""})`);
  }
  const headerBad: string[] = [];
  for (const [name, code] of headerCodesOf(dwgFromDxf(handDxf()).bytes)) {
    const want = HEADER_HANDLE_CODES.get(name);
    if (want !== undefined && want !== code) headerBad.push(`${name} ${code}`);
  }
  check(headerBad.length === 0, `every handle variable of the header has AutoCAD's code${headerBad.length ? `: ${headerBad.join(", ")}` : ""}`);
}

// ---- 10. DIMSTYLE and DIMENSION (stage 4) -----------------------------------------------------

/** An object at file offset `at`: its type, the bit cursor at its data (past the EED, and an entity's graphic bit), and where its handle stream starts. */
function objectAt(bytes: Uint8Array, at: number, entity: boolean): { type: number; b: Bits; handleStart: number } {
  const big = (bytes[at + 1] & 0x80) !== 0;
  const start = (at + (big ? 4 : 2)) * 8;
  const b = bitsAt(bytes, start);
  const type = b.bs();
  const bits = b.rl();
  b.handle();
  b.bs();
  if (entity) b.bit();
  return { type, b, handleStart: start + bits };
}

/** A DIMSTYLE entry as the R2000 layout reads it: its name, variables, the handles in stream order, and where its data and handles end. */
interface DimStyleRead {
  readonly type: number;
  readonly name: string;
  readonly entryFlag: number;
  readonly flag: number;
  readonly texts: ReadonlyMap<string, string>;
  readonly values: ReadonlyMap<string, number>;
  /** each handle as [code, value]: the owner, the extension dictionary, then the five of DIM_HANDLE_CODES */
  readonly handles: readonly (readonly [number, number])[];
  readonly dataEnd: number;
  readonly handleStart: number;
}

function dimStyleAt(bytes: Uint8Array, at: number): DimStyleRead {
  const o = objectAt(bytes, at, false);
  const b = o.b;
  const reactors = b.bl();
  const name = b.tv();
  const entryFlag = b.bit();
  b.bs();
  b.bit();
  const texts = new Map<string, string>();
  for (const f of DIM_TEXT_FIELDS) texts.set(f.name, b.tv());
  const values = new Map<string, number>();
  for (const f of DIM_FIELDS) values.set(f.name, f.kind === "BD" ? b.bd() : f.kind === "B" ? b.bit() : (b.bs() << 16) >> 16);
  const flag = b.bit();
  const dataEnd = b.pos;
  const hs = bitsAt(bytes, o.handleStart);
  const handles: [number, number][] = [hPair(hs)];
  for (let k = 0; k < reactors; k++) hPair(hs);
  handles.push(hPair(hs));
  for (let k = 0; k < DIM_HANDLE_CODES.length; k++) handles.push(hPair(hs));
  return { type: o.type, name, entryFlag, flag, texts, values, handles, dataEnd, handleStart: o.handleStart };
}

/** A DIMENSION as far as the checks read it: its type, its measurement, and its handles in stream order (owner if block-owned, extension dictionary, links, layer, line type, DIMSTYLE, block). */
function dimensionAt(bytes: Uint8Array, at: number): { type: number; measurement: number; handles: (readonly [number, number])[] } {
  const o = objectAt(bytes, at, true);
  const b = o.b;
  const mode = b.bb();
  b.bl();
  const nolinks = b.bit();
  b.bs();
  b.bd();
  const lineTypeFlag = b.bb();
  b.bb();
  b.bs();
  b.byte();
  b.bd3();
  b.rd2();
  b.bd();
  b.byte();
  b.tv();
  b.bd();
  b.bd();
  b.bd3();
  b.bd();
  b.bs();
  b.bs();
  b.bd();
  const measurement = b.bd();
  const hs = bitsAt(bytes, o.handleStart);
  const handles: (readonly [number, number])[] = [];
  if (mode === 0) handles.push(hPair(hs));
  handles.push(hPair(hs));
  if (!nolinks) {
    handles.push(hPair(hs), hPair(hs));
  }
  handles.push(hPair(hs));
  if (lineTypeFlag === 3) handles.push(hPair(hs));
  handles.push(hPair(hs), hPair(hs));
  return { type: o.type, measurement, handles };
}

/** The anonymous flag of a BLOCK_HEADER (its name, then its three table flags, then the anonymous bit). */
function blockAnonymousAt(bytes: Uint8Array, at: number): boolean {
  const b = objectAt(bytes, at, false).b;
  b.bl();
  b.tv();
  b.bit();
  b.bs();
  b.bit();
  return b.bit() === 1;
}

/** The two DIMSTYLE entries of the check drawing: Standard (handle 46, flag 0) and Arch (47, flag 1, with values of its own). */
const DIM_STYLES_DXF = dxf([
  [0, "DIMSTYLE"], [105, "46"], [330, "45"], [100, "AcDbSymbolTableRecord"], [100, "AcDbDimStyleTableRecord"], [2, "Standard"], [70, 0],
  [0, "DIMSTYLE"], [105, "47"], [330, "45"], [100, "AcDbSymbolTableRecord"], [100, "AcDbDimStyleTableRecord"], [2, "Arch"], [70, 1],
  [40, 50], [41, 2.5], [140, 3.2], [77, 1], [176, 3], [340, "31"],
]);

/** The seven dimension cases: one per DXF kind, as dxfDimension.ts writes them (group 70: kind, 32 for its own block, 64 for an X-type ordinate). */
const pt = (c: number, x: number, y: number, z = 0): [number, number][] => [[c, x], [c + 10, y], [c + 20, z]];
const DIM_CASES: readonly { readonly name: string; readonly kind: number; readonly type: number; readonly xType?: boolean; readonly groups: readonly [number, number][] }[] = [
  { name: "ordinate", kind: 6, type: 20, xType: true, groups: [...pt(10, 0, 0), ...pt(11, 3100, 3500), ...pt(13, 3000, 4000), ...pt(14, 3500, 3000), [42, 3000]] },
  { name: "linear", kind: 0, type: 21, groups: [...pt(10, 1000, 1500), ...pt(11, 1200, 1700), ...pt(13, 0, 0), ...pt(14, 2000, 0), [42, 1732.05], [50, 30]] },
  { name: "aligned", kind: 1, type: 22, groups: [...pt(10, 0, 2000), ...pt(11, 1000, 2300), ...pt(13, 0, 0), ...pt(14, 2000, 0), [42, 2000]] },
  { name: "angular, three points", kind: 5, type: 23, groups: [...pt(10, 2500, 2500), ...pt(11, 2600, 1500), ...pt(13, 2000, 0), ...pt(14, 0, 2000), ...pt(15, 0, 0)] },
  { name: "angular, two lines", kind: 2, type: 24, groups: [...pt(16, -3500, 1900), ...pt(11, -3500, 2700), ...pt(13, -3000, 2000), ...pt(14, -5000, 0), ...pt(15, -3000, 0), ...pt(10, -3500, 2500)] },
  { name: "radius", kind: 4, type: 25, groups: [...pt(10, 5000, 1000), ...pt(11, 5300, 1100), ...pt(15, 5500, 1000), [40, 0]] },
  { name: "diameter", kind: 3, type: 26, groups: [...pt(10, 6000, 1000), ...pt(11, 6200, 1100), ...pt(15, 6400, 1000), [40, 0]] },
];

const hexOf = (n: number): string => n.toString(16).toUpperCase();

/** The check drawing with the seven dimensions: each a DIMENSION naming its own anonymous block *Dn (a line in it), the block's record flagged anonymous. */
function dimensionsDxf(): { text: string; cases: typeof DIM_CASES } {
  let records = "";
  let blocks = "";
  let entities = "";
  DIM_CASES.forEach((c, k) => {
    const name = `*D${k + 1}`;
    const rec = 0x100 + k;
    records += dxf([[0, "BLOCK_RECORD"], [5, hexOf(rec)], [330, "50"], [100, "AcDbSymbolTableRecord"], [100, "AcDbBlockTableRecord"], [2, name], [70, 1]]);
    blocks += dxf([[0, "BLOCK"], [5, hexOf(0x110 + k)], [330, hexOf(rec)], [100, "AcDbEntity"], [8, "0"], [100, "AcDbBlockBegin"], [2, name], [70, 1], [10, 0], [20, 0], [30, 0]]);
    blocks += dxf([[0, "LINE"], [5, hexOf(0x120 + k)], [330, hexOf(rec)], [100, "AcDbEntity"], [8, "0"], [62, 256], [100, "AcDbLine"], [10, 0], [20, 0], [30, 0], [11, 1000 + 100 * k], [21, 0], [31, 0]]);
    blocks += dxf([[0, "ENDBLK"], [5, hexOf(0x130 + k)], [330, hexOf(rec)], [100, "AcDbEntity"], [8, "0"], [100, "AcDbBlockEnd"]]);
    const flags = c.kind + 32 + (c.xType ? 64 : 0);
    entities += dxf([[0, "DIMENSION"], [5, hexOf(0x140 + k)], [330, "51"], [100, "AcDbEntity"], [8, "0"], [100, "AcDbDimension"], [2, name], [70, flags], [3, "Standard"], ...c.groups]);
  });
  return { text: handDxf({ styles: DIM_STYLES_DXF, blockRecords: records, blocks, entities }), cases: DIM_CASES };
}

{
  const styled = handDxf({ styles: DIM_STYLES_DXF });
  const bytes = dwgFromDxf(styled);
  check(bytes.report.written.DIMSTYLE === 2 && bytes.report.skipped["DIMSTYLE table entry"] === undefined, `both DIMSTYLE entries (Standard and Arch) are written, none skipped (written ${bytes.report.written.DIMSTYLE ?? 0})`);
  const offsets = objectOffsetsOf(bytes.bytes);
  const std = dimStyleAt(bytes.bytes, offsets.get(0x46)!);
  const arch = dimStyleAt(bytes.bytes, offsets.get(0x47)!);
  const sameValues = (s: DimStyleRead, want: (name: string, standard: number) => number): string[] =>
    DIM_FIELDS.filter((f) => s.values.get(f.name) !== want(f.name, f.standard)).map((f) => `${f.name} ${s.values.get(f.name)}`);
  const stdBad = sameValues(std, (_, v) => v);
  check(std.name === "Standard" && std.type === 69 && std.entryFlag === 1 && std.flag === 0 && stdBad.length === 0, `the written Standard style decodes field by field to sample_2000's values (${stdBad.join(", ") || "all equal"})`);
  check(std.dataEnd === std.handleStart && arch.dataEnd === arch.handleStart, "each DIMSTYLE's data stream ends where its handle stream begins (the layout reads to the end)");
  const codes = (s: DimStyleRead): string => s.handles.map(([c, v]) => `${c}:${hexOf(v)}`).join(" ");
  check(codes(std) === "4:45 3:0 5:0 5:31 5:0 5:0 5:0", `the Standard entry's handles: owner (4) the control, extension dictionary null, DIMTXSTY (the STYLE Standard, 31) the second hard pointer (${codes(std)})`);
  const archBad = sameValues(arch, (n, v) => (n === "DIMSCALE" ? 50 : n === "DIMASZ" ? 2.5 : n === "DIMTXT" ? 3.2 : n === "DIMTAD" ? 1 : n === "DIMCLRD" ? 3 : v));
  check(arch.name === "Arch" && arch.entryFlag === 1 && arch.flag === 1 && archBad.length === 0 && arch.values.get("DIMSCALE") === 50, `the Arch style's DXF values read back (DIMSCALE 50, DIMASZ 2.5, DIMTXT 3.2, DIMTAD 1, DIMCLRD 3; flag 1); other values ${archBad.join(", ") || "standard"}`);
  check(codes(arch) === codes(std), `the Arch style's handles are laid out as the Standard's, and it names the same text style (${codes(arch)})`);
  if (process.env.DWG_SAMPLES) {
    // sample_2000.dwg's own dimension styles: its Standard (handle 82) and ISO-25 (39, with ten reactors), field by field
    const sample = readFileSync(join(process.env.DWG_SAMPLES, "AC1015", "sample_2000.dwg"));
    const sb = new Uint8Array(sample.buffer, sample.byteOffset, sample.byteLength);
    const so = objectOffsetsOf(sb);
    const s52 = dimStyleAt(sb, so.get(0x52)!);
    const s27 = dimStyleAt(sb, so.get(0x27)!);
    const sampleBad = sameValues(s52, (_, v) => v);
    check(s52.name === "Standard" && sampleBad.length === 0 && s52.dataEnd === s52.handleStart, `sample_2000's Standard decodes to the values the writer uses (${sampleBad.join(", ") || "all equal"})`);
    check(s27.name === "ISO-25" && s27.dataEnd === s27.handleStart, "sample_2000's ISO-25 style, with its ten reactors, reads to the end of its data too");
    const written = dimStyleAt(bytes.bytes, offsets.get(0x46)!);
    const diff = DIM_FIELDS.filter((f) => written.values.get(f.name) !== s52.values.get(f.name)).map((f) => f.name);
    const codeList = (s: DimStyleRead): string => s.handles.map(([c]) => c).join(",");
    check(diff.length === 0 && written.texts.get("DIMPOST") === s52.texts.get("DIMPOST") && codeList(written) === codeList(s52),
      `the written Standard equals sample_2000's Standard field by field, and its handle codes match (${diff.join(", ") || "no field differs"})`);
  }
}

{
  // the angle an angular dimension measures when its DXF gives no group 42: example_2000.dxf's two-line angular
  // dimension (its points as the file gives them) gives its own 42 of 1.884955592153875 (108°); a three-point one turns
  // to the other side of its points when its arc point is there
  const P = (x: number, y: number) => ({ x, y, z: 0 });
  const ex = twoLineAngle(P(490.6216519543077, 4118.24274338716), P(-276.8548009664508, 4701.847034571434), P(490.6216519543077, 4118.24274338716), P(172.7442546208081, 3207.985617767696), P(3.542714605046057, 4128.871501442696));
  check(Math.abs(ex - 1.884955592153875) <= 1e-12, `example_2000's two-line angular dimension measures ${ex} from its points (its group 42: 1.884955592153875)`);
  const near = threePointAngle(P(1, 1), P(1, 0), P(0, 1), P(0, 0));
  const far = threePointAngle(P(-1, -1), P(1, 0), P(0, 1), P(0, 0));
  check(Math.abs(near - Math.PI / 2) <= 1e-12 && Math.abs(far - 1.5 * Math.PI) <= 1e-12, `a three-point angle is 90° with its arc point between its points (${near}) and 270° with it opposite (${far})`);
  check(twoLineAngle(P(0, 0), P(1, 0), P(0, 1), P(1, 1), P(0, 5)) === 0, "two parallel lines measure 0");
}

{
  const built = dimensionsDxf();
  const bytes = dwgFromDxf(built.text);
  const skipped = bytes.report.skipped;
  check(bytes.report.written.DIMENSION === 7 && skipped.DIMENSION === undefined && onlySkippableTables(skipped), `the seven DIMENSIONs (types 20 to 26) are written; skipped: ${JSON.stringify(skipped)}`);
  const offsets = objectOffsetsOf(bytes.bytes);
  built.cases.forEach((c, k) => {
    const d = dimensionAt(bytes.bytes, offsets.get(0x140 + k)!);
    const anon = blockAnonymousAt(bytes.bytes, offsets.get(0x100 + k)!);
    const dxfMeasure = c.groups.find(([code]) => code === 42)?.[1];
    const at2 = (code: number): { x: number; y: number } => ({ x: c.groups.find(([g]) => g === code)?.[1] ?? 0, y: c.groups.find(([g]) => g === code + 10)?.[1] ?? 0 });
    // with no group 42: a radial one measures between its points; the three-point angle is 90° (its arc point between
    // its two points); the two lines meet at (-3333.3, 1666.7) and the arc point is in the sector between the ray back
    // along the first line (-1, -1) and the ray up the second (-500, 2500), their angle by the dot product
    const between = (u: { x: number; y: number }, v: { x: number; y: number }): number => Math.acos((u.x * v.x + u.y * v.y) / (Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y)));
    const want =
      dxfMeasure ??
      (c.type === 25 || c.type === 26
        ? Math.hypot(at2(15).x - at2(10).x, at2(15).y - at2(10).y)
        : c.type === 23
          ? Math.PI / 2
          : c.type === 24
            ? between({ x: -1, y: -1 }, { x: -500, y: 2500 })
            : 0);
    const handles = d.handles.map(([code, v]) => `${code}:${hexOf(v)}`);
    check(d.type === c.type && Math.abs(d.measurement - want) <= 1e-9 && anon && handles[0] === "3:0" && handles.at(-2) === "5:46" && handles.at(-1) === `5:${hexOf(0x100 + k)}`,
      `${c.name} (type ${c.type}): its measurement ${d.measurement.toFixed(6)} (${want.toFixed(6)}), its *D${k + 1} block anonymous, its DIMSTYLE and block by handle (${handles.join(" ")})`);
  });
  const read = parseDwg(bytes.bytes, new Map(), new Map(), { strictCrc: true });
  check(read.dimensions?.length === 7, `the DWG reader lists the seven DIMENSIONs with their pairs (${read.dimensions?.length ?? 0})`);
  // each DXF DIMENSION's groups against the reader's pairs for it (matched by kind and the first point)
  const dxfDims = (dxfGroups(built.text).sections.get("ENTITIES") ?? []).filter((r) => r.type === "DIMENSION");
  const numAt = (pairs: readonly { code: number; value: string }[], code: number): number | undefined => {
    const v = pairs.find((p) => p.code === code)?.value;
    return v === undefined ? undefined : Number(v);
  };
  const badGroups: string[] = [];
  for (const dx of dxfDims) {
    const want = dx.pairs.map((p) => ({ code: p.code, value: p.value }));
    const got = (read.dimensions ?? []).find((g) => numAt(g, 70) === numAt(want, 70) && Math.abs((numAt(g, 10) ?? NaN) - (numAt(want, 10) ?? NaN)) <= 1e-9);
    if (!got) {
      badGroups.push(`no reader pairs for ${dx.pairs.find((p) => p.code === 2)?.value}`);
      continue;
    }
    for (const c of [40, 50, 52, 70]) {
      const w = numAt(want, c);
      const g = numAt(got, c);
      if (w !== undefined && (g === undefined || Math.abs(w - g) > 1e-9)) badGroups.push(`${dx.pairs.find((p) => p.code === 2)?.value} group ${c}: ${w} vs ${g}`);
    }
    for (const c of [10, 11, 13, 14, 15, 16]) {
      for (const dc of [0, 10, 20]) {
        const w = numAt(want, c + dc);
        const g = numAt(got, c + dc);
        if (w !== undefined && (g === undefined || Math.abs(w - g) > 1e-9)) badGroups.push(`${dx.pairs.find((p) => p.code === 2)?.value} group ${c + dc}: ${w} vs ${g}`);
      }
    }
    const tw = want.find((p) => p.code === 1)?.value;
    if (tw !== undefined && tw !== "") {
      const tg = got.find((p) => p.code === 1)?.value;
      if (tg !== tw) badGroups.push(`text ${tw}`);
    }
  }
  check(badGroups.length === 0 && dxfDims.length === 7, `each DIMENSION's groups (10 to 16, their Z, 40, 50, 52, 70 and text) read back equal to the DXF's (${badGroups.join("; ") || "all equal"})`);
  const twin = parseDxf(built.text);
  const twinDiff = same(keyOf(read), keyOf(twin));
  check(twinDiff === null && layoutsAside(read.skipped) === JSON.stringify(twin.skipped), `the seven dimensions and their blocks read back as the DXF twin's entities (${twinDiff ?? "every kind, layer and coordinate equal"})`);
  if (process.env.DWG_SAMPLES) {
    // example_2000.dwg holds the dimensions of AutoCAD 2000: its ordinate, linear, aligned and two-line angular ones
    const ex = readFileSync(join(process.env.DWG_SAMPLES, "AC1015", "example_2000.dwg"));
    const eb = new Uint8Array(ex.buffer, ex.byteOffset, ex.byteLength);
    const eo = objectOffsetsOf(eb);
    const types = new Map<number, number>();
    for (const [, at] of eo) {
      const o = objectAt(eb, at, false);
      if (o.type >= 20 && o.type <= 26) types.set(o.type, (types.get(o.type) ?? 0) + 1);
    }
    check(types.size > 0, `example_2000.dwg holds DIMENSIONs of types ${[...types.keys()].sort((x, y) => x - y).join(", ")} (${[...types.values()].join(", ")} each)`);
  }
}

// ---- 11. VIEWPORT (type 34): every field of the R2000 order, read back with the exported Bits -------------------------
// Each field has its own value, so a field read from the wrong place shows. The data stream is read in the order of
// LibreDWG's dwg.spec (VIEWPORT, the non-DXF branch), then the handle stream: the frozen layers (hard pointers), the clip
// boundary, the viewport entity header, and the named and base UCS (null here).
{
  const f: ViewportFields = {
    centre: { x: 133.25, y: 101.5, z: 0 },
    width: 428.25,
    height: 228.5,
    target: { x: 12.5, y: -4, z: 0 },
    direction: { x: 0, y: 0, z: 1 },
    twist: 0.25,
    viewHeight: 228.5,
    lens: 50,
    front: 2.5,
    back: -1.75,
    snapAngle: 0.5,
    viewCentre: [2000, 1500],
    snapBase: [3, 4],
    snapUnit: [10, 20],
    gridUnit: [5, 6],
    circleZoom: 1000,
    status: 32800,
    render: 2,
    frozen: [0x2a, 0x3b],
    clip: 0x4c,
  };
  const d = readerOf(viewportData(f).finish());
  const near1 = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-12;
  const p3 = (p: { x: number; y: number; z: number }, q: { x: number; y: number; z: number }): boolean => near1(p.x, q.x) && near1(p.y, q.y) && near1(p.z, q.z);
  const pr = (p: { x: number; y: number }, q: readonly [number, number]): boolean => near1(p.x, q[0]) && near1(p.y, q[1]);
  const got = {
    centre: p3(d.bd3(), f.centre),
    size: near1(d.bd(), f.width) && near1(d.bd(), f.height),
    target: p3(d.bd3(), f.target),
    direction: p3(d.bd3(), f.direction),
    twist: near1(d.bd(), f.twist),
    viewHeight: near1(d.bd(), f.viewHeight),
    lens: near1(d.bd(), f.lens),
    clips: near1(d.bd(), f.front) && near1(d.bd(), f.back),
    snapAngle: near1(d.bd(), f.snapAngle),
    viewCentre: pr(d.rd2(), f.viewCentre),
    snapBase: pr(d.rd2(), f.snapBase),
    snapUnit: pr(d.rd2(), f.snapUnit),
    gridUnit: pr(d.rd2(), f.gridUnit),
    circleZoom: d.bs() === f.circleZoom,
    frozenCount: d.bl() === f.frozen.length,
    status: d.bl() === f.status,
  };
  d.tv(); // the style sheet (empty)
  const render = d.byte();
  const ucsAtOrigin = d.bit();
  const ucsOn = d.bit();
  const ucsOk = p3(d.bd3(), { x: 0, y: 0, z: 0 }) && p3(d.bd3(), { x: 1, y: 0, z: 0 }) && p3(d.bd3(), { x: 0, y: 1, z: 0 }) && near1(d.bd(), 0) && d.bs() === 0;
  const dataEnd = d.pos;
  const bad = Object.entries(got).filter(([, ok]) => !ok).map(([k]) => k);
  check(bad.length === 0 && render === f.render && ucsAtOrigin === 0 && ucsOn === 1 && ucsOk, `a VIEWPORT's data reads back field by field in the R2000 order (${bad.join(", ") || "every field equal"})`);
  check(dataEnd === viewportData(f).length, `a VIEWPORT's data ends where it was written (bit ${dataEnd})`);
  const h = readerOf(viewportHandles(f.frozen, f.clip).finish());
  const handles = [h.handle(), h.handle(), h.handle(), h.handle(), h.handle(), h.handle()];
  check(handles[0] === 0x2a && handles[1] === 0x3b && handles[2] === 0x4c && handles.slice(3).every((x) => x === 0), `a VIEWPORT's handles are its frozen layers, then clip boundary, entity header, named and base UCS (${handles.map((x) => x.toString(16)).join(", ")})`);
}

console.log(failures === 0 ? "all dwg checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exit(1);
