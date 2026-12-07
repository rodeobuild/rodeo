// Node check of the DWG R2000 writer. Run from web/: npx tsx src/export/dwg.check.ts
// Four things are checked, all from data built in this file (no environment variables):
//  1. every bit code the writer makes (B, BB, BS, BL, BD, DD, BT, BE, MC, H, TV, RC, RS, RL, RD) reads back with the
//     same value, on fixed and random values, through a bit reader that mirrors the reader's Bits class in
//     import/dwg.ts (that class is not exported, so this copy is written from the same spec lines; see the ledger);
//  2. a hand-built AutoCAD 2000 DXF (layers, an off layer, a coloured layer, a dashed line type, a text style, a block
//     placed twice, and the entities stage 1 writes) is written as DWG, then Rodeo's own DWG reader (parseDwg) opens
//     it, and its entities match what Rodeo's DXF reader (parseDxf) gives the DXF: kind, layer, and every coordinate
//     to 1e-9;
//  3. the file's CRCs check: the file header's, each section's (size and data), and each object's, with the object
//     map's runs holding their own big-endian CRCs; the locator records point at the sections they name, and the
//     sections start and end with the sentinels the sample file has;
//  4. a drawing made through the app's own model (blankDrawing and addObject) writes, reads back and matches its own
//     AutoCAD 2000 DXF twin the same way.
// Not checked here: AutoCAD itself (none is installed), nor any entity beyond the ones listed in dwgWrite.ts.

import assert from "node:assert/strict";
import { blankDrawing } from "../core/blank.ts";
import { openVwx } from "../core/index.ts";
import { parseDwg } from "../import/dwg.ts";
import { parseDxf } from "../import/dxf.ts";
import { exportDxf } from "./dxf.ts";
import { BitWriter, HANDLE, SENTINEL, crc16 } from "./dwgBits.ts";
import { dwgFromDxf, exportDwg } from "./dwgWrite.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (ok) console.log(`ok   ${what}`);
  else {
    failures++;
    console.log(`FAIL ${what}`);
  }
}

// ---- 1. bit codes, read back ------------------------------------------------------------------

/** A bit reader with the reader's rules for each coded type (mirrors Bits in import/dwg.ts). */
class Reader {
  pos = 0;
  private readonly scratch = new DataView(new ArrayBuffer(8));
  constructor(readonly buf: Uint8Array) {}
  bit(): number {
    const p = this.pos++;
    return (this.buf[p >> 3] >> (7 - (p & 7))) & 1;
  }
  bb(): number {
    return (this.bit() << 1) | this.bit();
  }
  byte(): number {
    let v = 0;
    for (let k = 0; k < 8; k++) v = (v << 1) | this.bit();
    return v;
  }
  // RS and RL are unsigned in the spec, so the reader gives them back unsigned.
  rs(): number {
    const lo = this.byte();
    return (this.byte() << 8) | lo;
  }
  rl(): number {
    const b0 = this.byte();
    const b1 = this.byte();
    const b2 = this.byte();
    return (b0 | (b1 << 8) | (b2 << 16) | (this.byte() << 24)) >>> 0;
  }
  rd(): number {
    for (let k = 0; k < 8; k++) this.scratch.setUint8(k, this.byte());
    return this.scratch.getFloat64(0, true);
  }
  bs(): number {
    switch (this.bb()) {
      case 0:
        return this.rs();
      case 1:
        return this.byte();
      case 2:
        return 0;
      default:
        return 256;
    }
  }
  bl(): number {
    switch (this.bb()) {
      case 0:
        return this.rl();
      case 1:
        return this.byte();
      default:
        return 0;
    }
  }
  bd(): number {
    switch (this.bb()) {
      case 0:
        return this.rd();
      case 1:
        return 1;
      default:
        return 0;
    }
  }
  dd(def: number): number {
    const code = this.bb();
    if (code === 0) return def;
    if (code === 3) return this.rd();
    this.scratch.setFloat64(0, def, true);
    if (code === 2) {
      this.scratch.setUint8(4, this.byte());
      this.scratch.setUint8(5, this.byte());
    }
    for (let k = 0; k < 4; k++) this.scratch.setUint8(k, this.byte());
    return this.scratch.getFloat64(0, true);
  }
  bt(): number {
    return this.bit() ? 0 : this.bd();
  }
  be(): { x: number; y: number; z: number } {
    return this.bit() ? { x: 0, y: 0, z: 1 } : { x: this.bd(), y: this.bd(), z: this.bd() };
  }
  mc(): number {
    let v = 0;
    for (let shift = 0; shift < 63; shift += 7) {
      const b = this.byte();
      v += (b & 0x7f) * 2 ** shift;
      if ((b & 0x80) === 0) break;
    }
    return v;
  }
  h(): [number, number] {
    const form = this.byte();
    let n = 0;
    for (let k = form & 0x0f; k > 0; k--) n = n * 256 + this.byte();
    return [form >> 4, n];
  }
  tv(): string {
    const n = this.bs();
    let s = "";
    for (let k = 0; k < n; k++) s += String.fromCharCode(this.byte());
    return s;
  }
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
  const rawShort = (-12345) & 0xffff;
  const rawLong = (-98765432) >>> 0;
  w.bit(1);
  w.bit(0);
  w.bb(2);
  w.bt(0);
  w.bt(4.5);
  w.be({ x: 0, y: 0, z: 1 });
  w.be({ x: 1, y: -2, z: 3 });
  for (const v of [0, 127, 128, 16383, 16384, 2 ** 31]) w.mc(v);
  w.h(HANDLE.softPointer, 0);
  w.h(HANDLE.hardPointer, 0x1234);
  w.h(HANDLE.softOwner, 0x7fffffff);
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
  const r = new Reader(bytes);
  let good = true;
  for (const v of shortValues) good = good && r.bs() === v;
  for (const v of values) good = good && r.bl() === v;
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
  const h1 = r.h();
  good = good && h1[0] === HANDLE.softPointer && h1[1] === 0;
  good = good && JSON.stringify(r.h()) === JSON.stringify([HANDLE.hardPointer, 0x1234]);
  good = good && JSON.stringify(r.h()) === JSON.stringify([HANDLE.softOwner, 0x7fffffff]);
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
  const r = new Reader(w.finish());
  let ok = true;
  for (let k = 0; k < 2000; k++) {
    ok = ok && r.bs() === shorts[k] && r.bl() === longs[k] && r.bd() === dbls[k];
  }
  check(ok, "2000 random BS, BL and BD values read back exactly");
}

// ---- 2. a hand-built DXF, written and read back ---------------------------------------------

/** DXF text from group pairs, as the writer's own output is: a code line, then a value line. */
function dxf(groups: readonly (readonly [number, string | number])[]): string {
  return groups.map(([c, v]) => `${c}\n${v}\n`).join("");
}

/** A small AutoCAD 2000 drawing with every entity stage 1 writes: its tables, a block placed twice, and the model space. */
function handDxf(): string {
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
  add([0, "ENDTAB"]);
  // the block records: model space, paper space and the block "Bolt"
  add([0, "TABLE"], [2, "BLOCK_RECORD"], [5, "50"], [330, 0], [100, "AcDbSymbolTable"], [70, 3]);
  add([0, "BLOCK_RECORD"], [5, "51"], [330, "50"], [100, "AcDbSymbolTableRecord"], [100, "AcDbBlockTableRecord"], [2, "*Model_Space"], [70, 0]);
  add([0, "BLOCK_RECORD"], [5, "52"], [330, "50"], [100, "AcDbSymbolTableRecord"], [100, "AcDbBlockTableRecord"], [2, "*Paper_Space"], [70, 0]);
  add([0, "BLOCK_RECORD"], [5, "53"], [330, "50"], [100, "AcDbSymbolTableRecord"], [100, "AcDbBlockTableRecord"], [2, "Bolt"], [70, 0]);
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
check(JSON.stringify(readBack.skipped) === JSON.stringify(expected.skipped), "the DWG reader skips nothing the DXF reader does not");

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
  const app = exportDwg(s.doc);
  const twin = parseDxf(exportDxf(s.doc, { version: "2000" }));
  const appRead = parseDwg(app.bytes);
  const d = same(keyOf(appRead), keyOf(twin));
  check(d === null, `an app drawing (${appRead.entities.length} entities) reads back as its DXF twin ${d ?? ""}`);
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

console.log(failures === 0 ? "all dwg checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exit(1);
