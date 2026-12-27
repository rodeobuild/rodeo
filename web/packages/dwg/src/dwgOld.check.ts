// Checks the DWG reader for the releases before R13 (dwgOld.ts). Run from web/:
//   npx tsx packages/dwg/src/dwgOld.check.ts
// Small R9, R10 and R11 drawings are built here byte by byte (layers, a line type, a block, and one
// of each drawn kind) and read back, so the three layouts are checked with no file on disk. With
// DWG_SAMPLES set to the version-samples/dwg folder, every pre-R13 sample is read, and each one with a
// DXF twin (beside it, or in the sibling dxf folder under the same version code) must give the same
// drawn objects by type, coordinates, layers and block names, within 1e-6.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { oldBlockKey, parseDwgOld, readOldDwg, type OldParts } from "./dwgOld.ts";
import { parseDwg } from "./read.ts";
import { parseDxf } from "@rodeo.build/dxf/read";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** A little-endian byte writer for the test drawings. */
class W {
  readonly out: number[] = [];
  u8(v: number): this {
    this.out.push(v & 0xff);
    return this;
  }
  u16(v: number): this {
    return this.u8(v).u8(v >> 8);
  }
  u32(v: number): this {
    return this.u16(v & 0xffff).u16(Math.floor(v / 0x10000) & 0xffff);
  }
  s16(v: number): this {
    return this.u16(v < 0 ? v + 0x10000 : v);
  }
  f64(v: number): this {
    const b = new DataView(new ArrayBuffer(8));
    b.setFloat64(0, v, true);
    for (let i = 0; i < 8; i++) this.out.push(b.getUint8(i));
    return this;
  }
  /** a fixed-length name, NUL padded */
  name(s: string, n: number): this {
    for (let i = 0; i < n; i++) this.out.push(i < s.length ? s.charCodeAt(i) : 0);
    return this;
  }
  /** a text value: a 16-bit length, then the characters */
  tv(s: string): this {
    this.u16(s.length);
    for (const c of s) this.out.push(c.charCodeAt(0));
    return this;
  }
  pad(n: number): this {
    for (let i = 0; i < n; i++) this.out.push(0);
    return this;
  }
}

/**
 * One object record: type, flag, size (counted from the type byte), layer and options, then the
 * optional common fields the flag names (paper byte, colour, line type, elevation), then the body.
 * R11 objects carry two more trailing bytes.
 */
function record(gen: number, type: number, flag: number, layer: number, opts: number, body: W, elev = 0): number[] {
  const w = new W().u8(type).u8(flag).u16(0).u16(layer).u16(opts);
  if (flag & 0x40) w.u8(0);
  if (flag & 1) w.u8(0);
  if (flag & 2) (gen === 11 ? w.u16(0) : w.u8(0));
  const noElev = type === 1 || type === 2 || type === 21 || type === 22;
  if (gen === 9 ? flag & 4 : flag & 4 && !noElev) w.f64(elev);
  const out = [...w.out, ...body.out];
  if (gen === 11) out.push(0, 0);
  out[2] = out.length & 0xff;
  out[3] = out.length >> 8;
  return out;
}

/** A drawing of one generation: three layers, one line type, one block holding a line, and the entities. */
function buildOld(gen: number, entities: number[][], paper: number[][] = [], code0?: string, sizes0?: { block: number; layer: number; style: number; ltype: number }): { code: string; bytes: Uint8Array } {
  const code = code0 ?? (gen === 9 ? "AC1004" : gen === 10 ? "AC1006" : "AC1009");
  const r11 = gen === 11 ? 2 : 0;
  // the table record sizes: R9 and R10 as before, R2.6 and R2.10 as the files give them (see dwgOld.ts)
  const sizes = sizes0 ?? { block: gen === 11 ? 45 : 37, layer: gen === 11 ? 41 : 37, ltype: gen === 11 ? 191 : 187, style: gen === 11 ? 99 : 97 };
  const blockRec = (name: string, offset: number): number[] => {
    const w = new W().u8(0).name(name, 32);
    if (gen === 11) w.u16(0xffff);
    // AC2.10 keeps the plain block offset; later releases mark it with 0x40000000 (dwgOld.ts)
    w.u32(code === "AC2.10" ? offset & 0x3fffffff : offset);
    return w.pad(sizes.block - w.out.length).out;
  };
  const layerRec = (name: string, color: number, ltype: number, flag: number): number[] => {
    const w = new W().u8(flag).name(name, 32);
    if (gen === 11) w.u16(0xffff);
    w.s16(color).u16(ltype);
    return w.pad(sizes.layer - w.out.length).out;
  };
  const ltypeRec = (name: string): number[] => {
    const w = new W().u8(0).name(name, 32);
    if (gen === 11) w.u16(0xffff);
    w.name("Solid line", 48).u8(0).u8(0).f64(0);
    for (let i = 0; i < 12; i++) w.f64(0);
    return w.pad(sizes.ltype - w.out.length).out;
  };
  // a STYLE record: the name, then the fixed height (33), width factor (41), oblique (49), flags (57), last height (58), font (66)
  const styleRec = (name: string, font: string, width: number, oblique: number): number[] => {
    const w = new W().u8(0).name(name, 32);
    if (gen === 11) w.u16(0xffff);
    w.f64(0).f64(width).f64(oblique).u8(0).f64(0.2);
    return w.name(font, sizes.style - w.out.length).out;
  };
  void r11;
  // the block: its BLOCK entity (base point 0,0), a line from (2,3) to (5,6), and its ENDBLK
  const blockLine = gen === 9 ? [2, 3, 4, 5] : [2, 3, 4, 5, 6, 7];
  const lineBody = new W();
  for (const v of blockLine) lineBody.f64(v);
  const blocks = [
    ...record(gen, 12, 0, 0, 0, new W().f64(0).f64(0)),
    ...record(gen, 1, 0, 0, 0, lineBody),
    ...record(gen, 13, 0, 0, 0, new W()),
  ];
  const entityBytes = [...entities.flat(), ...paper.flat()];
  const entitiesAt = 0x400;
  const blocksAt = 0x800;
  const file = new Uint8Array(0x1000);
  const put = (at: number, data: number[]): void => {
    file.set(data, at);
  };
  put(0, new W().name(code, 6).out);
  put(0x14, new W().u32(entitiesAt).u32(entitiesAt + entityBytes.length).u32(blocksAt).u32(blocks.length).out);
  const loc = (size: number, number: number, address: number): number[] => new W().u16(size).u16(number).u16(0).u32(address).out;
  put(0x2c, [...loc(sizes.block, 1, 0x200), ...loc(sizes.layer, 3, 0x300), ...loc(sizes.style, 1, 0xc00), ...loc(sizes.ltype, 1, 0x380), ...loc(0, 0, 0)]);
  // the BLOCK record's offset is 0x40000000 (its BLOCK entity is first in the blocks section)
  put(0x200, blockRec("BLOCK1", 0x40000000));
  put(0x300, [...layerRec("0", 7, 0, 0), ...layerRec("WALLS", 3, 0, 0), ...layerRec("OFF", -2, 0, 0)]);
  put(0x380, ltypeRec("CONTINUOUS"));
  put(0xc00, styleRec("NOTE", "romans", 0.5, 0.25));
  put(entitiesAt, entityBytes);
  put(blocksAt, blocks);
  return { code, bytes: file };
}

const near = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-6;
type Pairs = { code: number; value: string }[];
const val = (pairs: Pairs, code: number): string | undefined => pairs.find((p) => p.code === code)?.value;
const num = (pairs: Pairs, code: number): number => Number(val(pairs, code));

console.log("-- built drawings");

// R11: one of each drawn kind, the deleted line, a paper space line, and the layer and line type tables
{
  const line = record(11, 1, 0, 1, 0, new W().f64(1).f64(2).f64(3).f64(4).f64(5).f64(6));
  const flatLine = record(11, 1, 4, 1, 0, new W().f64(7).f64(8).f64(9).f64(10));
  // opts 0x68: the style by index (0, NOTE) before the justification (0x20)
  const text = record(11, 7, 4, 0, 0x68, new W().f64(1).f64(4).f64(0.75).tv("FOO").u8(0).u8(3).f64(2).f64(3), 2);
  const arc = record(11, 8, 0, 0, 0, new W().f64(5).f64(5).f64(1).f64(Math.PI / 2).f64(Math.PI));
  const circle = record(11, 3, 0, 0, 0, new W().f64(3).f64(1).f64(1));
  const insert = record(11, 14, 0, 0, 0x0f, new W().u16(0).f64(6).f64(1).f64(3).f64(0.5).f64(Math.PI / 6).f64(0.25));
  const poly = record(11, 19, 0, 0, 1, new W().u8(1));
  const vert1 = record(11, 20, 0, 0, 0, new W().f64(5).f64(7));
  const vert2 = record(11, 20, 0, 0, 0, new W().f64(6).f64(8));
  const seqend = record(11, 17, 0, 0, 0, new W());
  const deleted = record(11, 1, 0, 0, 0, new W().f64(50).f64(50).f64(60).f64(60).f64(0).f64(0));
  deleted[0] = 0x81;
  const paperLine = record(11, 1, 0x40, 0, 0, new W().f64(70).f64(70).f64(71).f64(71).f64(0).f64(0));
  const built = buildOld(11, [line, flatLine, text, arc, circle, insert, poly, vert1, vert2, seqend, deleted], [paperLine]);
  const p: OldParts = readOldDwg(built.bytes, built.code);
  const m = p.model;
  const of = (t: string) => m.filter((e) => e.type === t);
  const lines = of("LINE");
  check(lines.length === 2, `R11: two model lines are read, the deleted one is not (${lines.length})`);
  check(lines[0] !== undefined && val(lines[0].pairs, 8) === "WALLS" && near(num(lines[0].pairs, 10), 1) && near(num(lines[0].pairs, 21), 5) && near(num(lines[0].pairs, 31), 6), "R11: a 3D line reads its layer, start and end with z");
  check(lines[1] !== undefined && near(num(lines[1].pairs, 10), 7) && near(num(lines[1].pairs, 20), 8) && near(num(lines[1].pairs, 11), 9) && near(num(lines[1].pairs, 21), 10) && num(lines[1].pairs, 31) === 0, "R11: a line with the elevation flag reads 2D points, z zero");
  const t = of("TEXT")[0];
  check(t !== undefined && val(t.pairs, 1) === "FOO" && near(num(t.pairs, 40), 0.75) && near(num(t.pairs, 30), 2) && near(num(t.pairs, 72), 3) && near(num(t.pairs, 11), 2) && near(num(t.pairs, 21), 3), "R11: text value, height, elevation, justification and alignment point read, 16-bit text length");
  // the TEXT's style is NOTE (index 0 of the STYLE table), so it takes that style's font, width factor and oblique
  const noteStyle = p.tables.styles.get("NOTE");
  check(t !== undefined && val(t.pairs, 7) === "NOTE" && noteStyle?.font === "romans" && near(noteStyle.widthFactor, 0.5) && near(noteStyle.oblique, 0.25) && near(noteStyle.height, 0),
    `R11: the STYLE table's NOTE gives the font (romans), width factor and oblique of the TEXT that names it by index (${JSON.stringify(noteStyle)})`);
  const a = of("ARC")[0];
  check(a !== undefined && near(num(a.pairs, 40), 1) && near(num(a.pairs, 50), 90) && near(num(a.pairs, 51), 180), "R11: arc radius and start and end angles (degrees) read");
  check(of("CIRCLE").length === 1 && near(num(of("CIRCLE")[0].pairs, 40), 1), "R11: circle read with its radius");
  const ins = of("INSERT")[0];
  check(ins !== undefined && val(ins.pairs, 2) === oldBlockKey(0) && near(num(ins.pairs, 10), 6) && near(num(ins.pairs, 41), 3) && near(num(ins.pairs, 42), 0.5) && near(num(ins.pairs, 43), 0.25), "R11: insert block, point and scales read in option order (x, y, z)");
  check(ins !== undefined && near(num(ins.pairs, 50), 30), "R11: insert rotation (radians in the file) read in degrees");
  const pl = of("POLYLINE")[0];
  check(pl !== undefined && val(pl.pairs, 66) === "1" && val(pl.pairs, 70) === "1", "R11: polyline with vertices-follow and closed flags");
  const vs = of("VERTEX");
  check(vs.length === 2 && near(num(vs[1].pairs, 10), 6) && near(num(vs[1].pairs, 20), 8), "R11: polyline vertices read in order");
  const si = m.findIndex((e) => e.type === "POLYLINE");
  check(m[si + 1]?.type === "VERTEX" && m[si + 2]?.type === "VERTEX" && m[si + 3]?.type === "SEQEND", "R11: the polyline's end follows its vertices");
  check(p.paper.length === 1 && near(num(p.paper[0].pairs, 10), 70) && m.every((e) => e.type !== "LINE" || near(num(e.pairs, 10), 70) === false), "R11: a paper space line goes to paper space, not model space");
  const blk = p.blocks.get(oldBlockKey(0));
  check(p.blockNames[0] === "BLOCK1" && blk !== undefined && blk.entries.length === 1 && blk.entries[0].type === "LINE" && near(num(blk.entries[0].pairs, 11), 5), "R11: block BLOCK1 holds its own line, read from the blocks section");
  const walls = p.tables.layers.get("WALLS");
  const off = p.tables.layers.get("OFF");
  check(walls?.index === 3 && walls.shown === true && off?.shown === false && off.index === 2, "R11: layers read with colours; a negative colour is off");
  check(p.tables.layers.get("0")?.index === 7 && p.tables.lineTypes.get("CONTINUOUS")?.dashes.length === 0, "R11: layer 0 colour 7 and the line type table read");
  const d = parseDwgOld(built.bytes, built.code);
  check(d.release === "R11/R12" && d.entities.length > 0, "R11: parseDwgOld returns a DwgDrawing with its release");
  // the paper space is a sheet, as an R12 DXF's is, with its polyline's vertices after it; it is not counted as left out
  const paperSheet = d.layouts?.[0];
  check(d.layouts?.length === 1 && paperSheet?.name === "Paper space" && paperSheet.paper.entities.length === 1 && d.skipped["PAPER SPACE"] === undefined, `R11: a drawing's paper space is a sheet, not left out (${JSON.stringify(d.skipped)}, ${d.layouts?.length} sheets)`);
}

// R9 and R10: the point layout, the line layout, and the layer and block tables
for (const gen of [9, 10] as const) {
  const line = gen === 9 ? record(9, 1, 0, 0, 0, new W().f64(1).f64(2).f64(4).f64(5)) : record(10, 1, 0, 0, 0, new W().f64(1).f64(2).f64(3).f64(4).f64(5).f64(6));
  const point = record(gen, 2, 0, 0, 0, new W().f64(9).f64(8).f64(7));
  const built = buildOld(gen, [line, point]);
  const p = readOldDwg(built.bytes, built.code);
  const l = p.model.find((e) => e.type === "LINE");
  check(l !== undefined && near(num(l.pairs, 10), 1) && near(num(l.pairs, 20), 2) && near(num(l.pairs, 11), 4) && near(num(l.pairs, 21), 5), `R${gen}: a line's two points are read (${built.code})`);
  if (gen === 10) {
    check(l !== undefined && near(num(l.pairs, 30), 3) && near(num(l.pairs, 31), 6), "R10: a line with no flag 4 holds 3D points, z read");
    const pt = p.model.find((e) => e.type === "POINT");
    check(pt !== undefined && near(num(pt.pairs, 20), 8) && near(num(pt.pairs, 30), 7), "R10: a point has its z");
  } else {
    check(l !== undefined && num(l.pairs, 31) === 0, "R9: a line is 2D");
    const pt = p.model.find((e) => e.type === "POINT");
    check(pt !== undefined && near(num(pt.pairs, 20), 8) && num(pt.pairs, 30) === 0, "R9: a point is 2D");
  }
  check(p.tables.layers.get("WALLS")?.index === 3 && p.tables.layers.get("OFF")?.shown === false, `R${gen}: the layer table reads`);
  check(p.blockNames[0] === "BLOCK1" && p.blocks.get(oldBlockKey(0))?.entries.length === 1, `R${gen}: the block table names BLOCK1 and its block reads`);
}

// DIMENSION kinds and SHAPE, built byte by byte with the layouts of LibreDWG's dwg.spec (the PRE (R_13b1) branches):
// the block index at byte 8, the defining point and the text midpoint, then the option bits' fields in order
{
  const dim = (gen: number, opts: number, body: W): number[] => record(gen, 23, 0, 0, opts, body);
  const dims = [
    dim(9, 0x18, new W().u16(0).f64(1).f64(2).f64(3).f64(4).f64(5).f64(6).f64(7).f64(8)), // rotated: 13 and 14, no kind byte
    dim(9, 0x1e, new W().u16(1).f64(1).f64(2).f64(3).f64(4).u8(1).tv(" ").f64(9).f64(10).f64(11).f64(12)), // aligned, user text
    dim(9, 0x7a, new W().u16(2).f64(1).f64(1).f64(2).f64(2).u8(130).f64(3).f64(3).f64(4).f64(4).f64(5).f64(5).f64(6).f64(6)), // angular, text placed by hand
    dim(9, 0x22, new W().u16(3).f64(1).f64(1).f64(2).f64(2).u8(3).f64(7).f64(8)), // diameter: 15 after the kind byte
    dim(9, 0x22, new W().u16(4).f64(1).f64(1).f64(2).f64(2).u8(4).f64(7).f64(9)), // radius
    dim(9, 0x3a, new W().u16(5).f64(1).f64(1).f64(2).f64(2).u8(5).f64(3).f64(3).f64(4).f64(4).f64(5).f64(5)), // three-point angular
    dim(9, 0x02, new W().u16(6).f64(1).f64(1).f64(2).f64(2).u8(6)), // ordinate: not read
  ];
  const shape = record(9, 4, 0, 0, 0x0f, new W().f64(6).f64(7).f64(2).u8(131).f64(0.5).u8(1).f64(0.8).f64(0.25));
  const shapeBare = record(9, 4, 0, 0, 0, new W().f64(1).f64(1).f64(1).u8(7));
  // R10: the defining point and 13 are three doubles each (their z after x and y); this one is in its own R10 drawing
  const r10 = buildOld(10, [record(10, 23, 0, 0, 0x08, new W().u16(0).f64(1).f64(2).f64(2.5).f64(3).f64(4).f64(5).f64(6).f64(7))]);
  const pr10 = readOldDwg(r10.bytes, r10.code).model.filter((e) => e.type === "DIMENSION");
  const r10num = (c: number): number => Number(pr10[0]?.pairs.find((q) => q.code === c)?.value ?? NaN);
  check(pr10.length === 1 && near(r10num(10), 1) && near(r10num(20), 2) && near(r10num(30), 2.5) && near(r10num(11), 3) && near(r10num(21), 4) && near(r10num(13), 5) && near(r10num(23), 6) && near(r10num(33), 7),
    "R10 rotated: the defining point and 13 are 3D (z read), the text midpoint 2D");
  const built = buildOld(9, [...dims, shape, shapeBare]);
  const p = readOldDwg(built.bytes, built.code);
  const ds = p.model.filter((e) => e.type === "DIMENSION");
  const dnum = (i: number, c: number): number => Number(ds[i]?.pairs.find((q) => q.code === c)?.value ?? NaN);
  check(ds.length === 6 && p.skipped.DIMENSION === 1, `R9: six kinds are read and the ordinate is counted, not drawn (${ds.length} read, ${p.skipped.DIMENSION ?? 0} skipped)`);
  check(near(dnum(0, 10), 1) && near(dnum(0, 20), 2) && near(dnum(0, 11), 3) && near(dnum(0, 21), 4) && near(dnum(0, 13), 5) && near(dnum(0, 24), 8) && dnum(0, 70) === 0, "R9 rotated: defining, text midpoint, 13 and 14 read; no kind byte means kind 0");
  check(ds[1] !== undefined && near(dnum(1, 13), 9) && near(dnum(1, 23), 10) && near(dnum(1, 14), 11) && near(dnum(1, 24), 12) && dnum(1, 70) === 1, "R9 aligned: the user text is skipped and 13 and 14 come after it");
  check(near(dnum(2, 15), 5) && near(dnum(2, 25), 5) && near(dnum(2, 16), 6) && near(dnum(2, 26), 6) && dnum(2, 70) === 130, "R9 angular: 15 and 16 read after 13 and 14; the kind byte 130 keeps its text bit");
  check(near(dnum(3, 15), 7) && near(dnum(3, 25), 8) && dnum(3, 70) === 3, "R9 diameter: point 15 read after the kind byte");
  check(near(dnum(4, 25), 9) && dnum(4, 70) === 4, "R9 radius: point 15 read (kind 4)");
  check(near(dnum(5, 13), 3) && near(dnum(5, 15), 5) && dnum(5, 70) === 5, "R9 three-point angular: 13, 14 and 15 read");
  const sh = p.model.find((e) => e.type === "SHAPE");
  const snum = (c: number): number => Number(sh?.pairs.find((q) => q.code === c)?.value ?? NaN);
  check(sh !== undefined && near(snum(10), 6) && near(snum(20), 7) && near(snum(40), 2) && near(snum(50), 0.5 * 180 / Math.PI) && near(snum(41), 0.8) && near(snum(51), 0.25 * 180 / Math.PI),
    "R9 SHAPE: insertion point, size, rotation (degrees), width factor and oblique angle read; the style index is not kept");
  const bare = p.model.filter((e) => e.type === "SHAPE")[1];
  check(bare !== undefined && near(Number(bare.pairs.find((q) => q.code === 40)?.value), 1) && near(Number(bare.pairs.find((q) => q.code === 10)?.value), 1) && near(Number(bare.pairs.find((q) => q.code === 50)?.value), 0) && bare.pairs.every((q) => q.code !== 41 && q.code !== 51), "R9 SHAPE without options: its point and size are read, with no rotation and no width or oblique");
}

// R2.6 (AC1003) and R2.10 (AC2.10): the R9 entity records, with the table record sizes these releases use
// (BLOCK and LAYER 38 and 37 bytes, STYLE 194 and 130, LTYPE 188 and 187; the table locators give the stride, so the
// bytes past each field are ignored). Each is read through parseDwg, which routes these codes to this reader.
// AC1002 (R2.5) has no public sample here: its built drawing shows the routing and the R2.6 record sizes, nothing more
const RELEASE_NAME: Record<string, string> = { AC1002: "R2.5", AC1003: "R2.6", "AC2.10": "R2.10" };
for (const [code, sizes] of [
  ["AC1002", { block: 38, layer: 38, style: 194, ltype: 188 }],
  ["AC1003", { block: 38, layer: 38, style: 194, ltype: 188 }],
  ["AC2.10", { block: 37, layer: 37, style: 130, ltype: 187 }],
] as const) {
  const line = record(9, 1, 0, 0, 0, new W().f64(1).f64(2).f64(4).f64(5));
  const point = record(9, 2, 0, 0, 0, new W().f64(9).f64(8));
  const built = buildOld(9, [line, point], [], code, sizes);
  const d = parseDwg(built.bytes);
  check(d.release === RELEASE_NAME[code], `${code}: parseDwg routes the code to the R2.x reader (release ${d.release})`);
  const ll = d.entities.find((e) => e.shape.kind === "line");
  check(ll !== undefined && d.skipped.POINT === undefined, `${code}: a built drawing with ${sizes.layer}-byte LAYER records reads its line`);
  const p = readOldDwg(built.bytes, code);
  check(p.tables.layers.get("WALLS")?.index === 3 && p.tables.layers.get("OFF")?.shown === false, `${code}: the layer table reads at its ${sizes.layer}-byte stride`);
  check(p.blockNames[0] === "BLOCK1" && p.blocks.get(oldBlockKey(0))?.entries.length === 1, `${code}: the block table names BLOCK1 at its ${sizes.block}-byte stride`);
  check(p.tables.styles.get("NOTE")?.font === "romans", `${code}: the STYLE table reads at its ${sizes.style}-byte stride`);
}

// refusals: codes not read here, and codes after 2018, get a clear message
const refusal = (bytes: Uint8Array): string => {
  try {
    parseDwg(bytes);
    return "";
  } catch (e) {
    return (e as Error).message;
  }
};
const headed = (code: string): Uint8Array => new TextEncoder().encode(`${code}${"\0".repeat(200)}`);
check(refusal(headed("AC1019")).includes("not one AutoCAD released"), "AC1019 is refused as not released");
check(refusal(headed("AC1033")).includes("after AutoCAD 2018"), "AC1033 (after 2018) is refused, not read with the 2018 layout");

/** The DXF twin's objects and layers, read from its group codes. */
interface Ent {
  type: string;
  pairs: Pairs;
}
function dxfParts(text: string): { entities: Ent[]; blocks: Map<string, Ent[]>; layers: Map<string, { color: number; off: boolean }> } {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const pairs: Pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push({ code: Number(lines[i]), value: lines[i + 1] });
  const entities: Ent[] = [];
  const blocks = new Map<string, Ent[]>();
  const layers = new Map<string, { color: number; off: boolean }>();
  let section = "";
  let block: Ent[] | null = null;
  let blockName = "";
  let layer: { name: string; color: number; flags: number } | null = null;
  const closeLayer = (): void => {
    if (layer && layer.name) layers.set(layer.name, { color: Math.abs(layer.color), off: layer.color < 0 || (layer.flags & 1) !== 0 });
    layer = null;
  };
  for (let i = 0; i < pairs.length; i++) {
    const p = pairs[i];
    if (p.code === 0 && p.value === "SECTION") section = pairs[i + 1]?.value ?? "";
    if (p.code === 0 && p.value === "ENDSEC") {
      closeLayer();
      section = "";
    }
    if (section === "ENTITIES") {
      if (p.code === 0) entities.push({ type: p.value, pairs: [] });
      else entities[entities.length - 1]?.pairs.push(p);
    } else if (section === "BLOCKS") {
      if (p.code === 0 && p.value === "BLOCK") {
        block = [];
        blockName = "";
      } else if (p.code === 0 && p.value === "ENDBLK") {
        block = null;
      } else if (block !== null && p.code === 2 && blockName === "") {
        blockName = p.value.toUpperCase();
        blocks.set(blockName, block);
      } else if (block !== null && p.code === 0) {
        if (blockName) block.push({ type: p.value, pairs: [] });
      } else if (block !== null && blockName) {
        block[block.length - 1]?.pairs.push(p);
      }
    } else if (section === "TABLES") {
      if (p.code === 0 && p.value === "LAYER") {
        closeLayer();
        layer = { name: "", color: 7, flags: 0 };
      } else if (p.code === 0) closeLayer();
      else if (layer && p.code === 2) layer.name = p.value.toUpperCase();
      else if (layer && p.code === 62) layer.color = Number(p.value);
      else if (layer && p.code === 70) layer.flags = Number(p.value);
    }
  }
  return { entities, blocks, layers };
}

/** The object types Rodeo draws, and the numeric codes compared. A twin's absent code counts as 0 where the reader writes 0. */
const DRAWN = new Set(["LINE", "POINT", "CIRCLE", "ARC", "TEXT", "TRACE", "SOLID", "3DFACE", "3DLINE", "INSERT", "POLYLINE", "VERTEX"]);
const NUMERIC = [10, 11, 12, 13, 20, 21, 22, 23, 30, 31, 32, 33, 38, 40, 41, 42, 43, 44, 45, 50, 51];

/**
 * The differences between the reader's objects and the twin's. Blocks are matched by their place in
 * the BLOCK table, since the DXF numbers its names (the DWG's "*D" is the twin's "*D2").
 */
function compareToTwin(parts: OldParts, dxfText: string): string[] {
  const dxf = dxfParts(dxfText);
  const diffs: string[] = [];
  const drawn = (list: readonly Ent[]): Ent[] => list.filter((e) => DRAWN.has(e.type));
  const sameList = (ours0: readonly Ent[], theirs0: readonly Ent[], where: string): void => {
    const ours = drawn(ours0);
    const theirs = drawn(theirs0);
    if (ours.length !== theirs.length) {
      diffs.push(`${where}: ${ours.length} drawn objects, the twin has ${theirs.length}`);
      return;
    }
    ours.forEach((x, i) => {
      const y = theirs[i];
      if (x.type !== y.type) {
        diffs.push(`${where} ${i}: ${x.type} against ${y.type}`);
        return;
      }
      // a TRACE or SOLID corner carries the elevation in group 30 to 33 (the twin) as well as group 38 (the reader)
      const cornerZ = (x.type === "TRACE" || x.type === "SOLID") && val(y.pairs, 30) !== undefined;
      for (const c of NUMERIC) {
        if (cornerZ && c === 38) continue;
        const xv = val(x.pairs, c);
        const yv = val(y.pairs, c);
        if (xv === undefined && yv === undefined) continue;
        const xn = xv === undefined ? 0 : Number(xv);
        const yn = yv === undefined ? 0 : Number(yv);
        if (!near(xn, yn)) diffs.push(`${where} ${i} ${x.type} code ${c}: ${xv} against ${yv}`);
      }
      const xl = (val(x.pairs, 8) ?? "0").toUpperCase();
      const yl = (val(y.pairs, 8) ?? "0").toUpperCase();
      if (xl !== yl) diffs.push(`${where} ${i} ${x.type} layer ${xl} against ${yl}`);
      if (x.type === "TEXT" && val(x.pairs, 1) !== val(y.pairs, 1)) diffs.push(`${where} ${i} TEXT ${val(x.pairs, 1)} against ${val(y.pairs, 1)}`);
      if (x.type === "TEXT" && (val(x.pairs, 7) ?? "STANDARD").toUpperCase() !== (val(y.pairs, 7) ?? "STANDARD").toUpperCase()) diffs.push(`${where} ${i} TEXT style ${val(x.pairs, 7)} against ${val(y.pairs, 7)}`);
    });
  };
  sameList(parts.model, dxf.entities, "ENTITIES");
  // DIMENSIONs of every kind the reader takes (rotated, aligned, angular, diameter, radius and three-point angular):
  // the defining points (10, 11, 13 to 16, 15 and 16 with their z), the kind byte (70) and the block name, in order
  const dimsOurs = parts.model.filter((e) => e.type === "DIMENSION");
  const dimsTheirs = dxf.entities.filter((e) => e.type === "DIMENSION");
  if (dimsOurs.length !== dimsTheirs.length) {
    diffs.push(`ENTITIES: ${dimsOurs.length} DIMENSIONs, the twin has ${dimsTheirs.length}`);
  }
  dimsOurs.forEach((x, i) => {
    const y = dimsTheirs[i];
    if (!y) return;
    for (const c of [10, 11, 13, 14, 15, 16, 20, 21, 23, 24, 25, 26, 30, 31, 33, 34, 35, 36, 70]) {
      const xv = val(x.pairs, c);
      const yv = val(y.pairs, c);
      if (xv === undefined && yv === undefined) continue;
      const xn = xv === undefined ? 0 : Number(xv);
      const yn = yv === undefined ? 0 : Number(yv);
      if (!near(xn, yn)) diffs.push(`DIMENSION ${i} code ${c}: ${xv} against ${yv}`);
    }
  });
  // SHAPEs: the insertion point (10 with its z), size (40), rotation (50, degrees) and the optional 41 and 51 of the twin
  const shapesOurs = parts.model.filter((e) => e.type === "SHAPE");
  const shapesTheirs = dxf.entities.filter((e) => e.type === "SHAPE");
  if (shapesOurs.length !== shapesTheirs.length) diffs.push(`ENTITIES: ${shapesOurs.length} SHAPEs, the twin has ${shapesTheirs.length}`);
  shapesOurs.forEach((x, i) => {
    const y = shapesTheirs[i];
    if (!y) return;
    for (const c of [10, 20, 30, 40, 41, 50, 51]) {
      const xv = val(x.pairs, c);
      const yv = val(y.pairs, c);
      if (xv === undefined && yv === undefined) continue;
      const xn = xv === undefined ? 0 : Number(xv);
      const yn = yv === undefined ? 0 : Number(yv);
      if (!near(xn, yn)) diffs.push(`SHAPE ${i} code ${c}: ${xv} against ${yv}`);
    }
  });
  // each DIMENSION names its anonymous block, which must be the block the twin names (the same place in the table)
  const twinNames = [...dxf.blocks.keys()];
  dimsOurs.forEach((x, i) => {
    const y = dimsTheirs[i];
    if (!y) return;
    const ours = Number((val(x.pairs, 2) ?? "").replace(/^\*OLD/, ""));
    const theirs = twinNames.indexOf(val(y.pairs, 2) ?? "");
    if (ours !== theirs) diffs.push(`DIMENSION ${i} block: ${val(x.pairs, 2)} (table ${ours}) against ${val(y.pairs, 2)} (block ${theirs})`);
  });
  const twinBlocks = [...dxf.blocks.values()];
  parts.blockNames.forEach((name, i) => {
    const ours = parts.blocks.get(oldBlockKey(i))?.entries ?? [];
    sameList(ours, twinBlocks[i] ?? [], `block ${name}`);
  });
  for (const [name, l] of parts.tables.layers) {
    const t = dxf.layers.get(name);
    if (!t) diffs.push(`layer ${name} is not in the twin`);
    else if (t.color !== l.index || t.off === l.shown) diffs.push(`layer ${name}: colour ${l.index} shown ${l.shown} against ${t.color} off ${t.off}`);
  }
  return diffs;
}

// AutoCAD 1.4 (AC1.40): records with no size and no table locators, each a type word, a layer word and a body
// whose length its type fixes (readR14 in dwgOld.ts). Built here in code and read back, type by type.
/** One AC1.40 record: its type, its layer, then the body the callback writes. */
function rec14(w: W, type: number, body: (b: W) => void, layer = 1): void {
  w.u16(type).u16(layer);
  body(w);
}
/** A drawing of AC1.40: the header word run (zeros, with the code at 0), the records from 0x202 and a zero padding. */
function buildR14(records: (w: W) => void): Uint8Array {
  const w = new W().name("AC1.40", 6).pad(0x202 - 6);
  records(w);
  w.pad(16);
  return Uint8Array.from(w.out);
}
const r14Bytes = buildR14((w) => {
  rec14(w, 2, (b) => b.f64(1).f64(2)); // POINT at (1, 2)
  rec14(w, 1, (b) => b.f64(2).f64(3).f64(3).f64(4)); // LINE (2, 3) to (3, 4)
  rec14(w, 8, (b) => b.f64(5).f64(5).f64(1).f64(1.5).f64(0.25)); // ARC: centre (5, 5), radius 1, 1.5 to 0.25 radians
  rec14(w, 3, (b) => b.f64(3).f64(1).f64(1)); // CIRCLE at (3, 1), radius 1
  rec14(w, 7, (b) => b.f64(1).f64(4).f64(0.75).f64(0.5).tv("FOO")); // TEXT at (1, 4), height 0.75, turned 0.5 radians
  rec14(w, 9, (b) => [0.9, 5.1, 1.1, 4.9, 1.9, 6.1, 2.1, 5.9].forEach((v) => b.f64(v))); // TRACE, four corners
  rec14(w, 11, (b) => [7, 1, 8, 2, 7, 3, 8, 4].forEach((v) => b.f64(v))); // SOLID, four corners
  rec14(w, 5, () => {}); // REPEAT: no body of its own
  rec14(w, 2, (b) => b.f64(1).f64(7)); // POINT (1, 7), inside the repeat
  rec14(w, 6, (b) => b.u16(3).u16(2).f64(1).f64(1)); // ENDREP
  rec14(w, 12, (b) => b.tv("BLK").f64(6).f64(1)); // BLOCK "BLK" with its base point (6, 1)
  rec14(w, 1, (b) => b.f64(6).f64(1).f64(7).f64(2)); // the block's LINE, (6, 1) to (7, 2)
  rec14(w, 13, () => {}); // ENDBLK
  rec14(w, 14, (b) => b.tv("BLK").f64(6).f64(1).f64(0.5).f64(0.25).f64(Math.PI / 6)); // INSERT of BLK at (6, 1), scales 0.5 and 0.25, 30 degrees
  rec14(w, 10, (b) => b.tv("ES")); // LOAD of a shape file
  rec14(w, 4, (b) => b.f64(6).f64(6).f64(1).f64(0.5236).u16(131)); // SHAPE 131 (needs its shape file)
  rec14(w, 14, (b) => b.tv("NOPE").f64(0).f64(0).f64(0).f64(1).f64(1)); // INSERT of a block that is not defined: counted, not drawn
  w.u16(0xffff).u16(1); // FFFF, a layer, then a 32-byte LINE body the twin does not draw in model space
  for (let i = 0; i < 4; i++) w.f64(0);
  rec14(w, 99, (b) => b.f64(0).f64(0)); // a type this walk does not know: the walk stops here
  rec14(w, 2, (b) => b.f64(50).f64(50)); // a POINT after it, which is not read
});
const r14 = parseDwg(r14Bytes);
const p14 = readOldDwg(r14Bytes, "AC1.40");
const r14Model = p14.model;
const of14 = (t: string): Ent[] => r14Model.filter((e) => e.type === t) as unknown as Ent[];
check(r14.release === "R1.4", `AC1.40 is read by parseDwg, release ${r14.release}`);
check(of14("POINT").length === 2 && near(num(of14("POINT")[0].pairs, 10), 1) && near(num(of14("POINT")[0].pairs, 20), 2), "AC1.40: a POINT's position is read");
const line14 = of14("LINE");
check(line14.length === 1 && near(num(line14[0].pairs, 10), 2) && near(num(line14[0].pairs, 21), 4), "AC1.40: a LINE's two points are read");
const arc14 = of14("ARC")[0];
check(arc14 !== undefined && near(num(arc14.pairs, 40), 1) && near(num(arc14.pairs, 50), (1.5 * 180) / Math.PI) && near(num(arc14.pairs, 51), (0.25 * 180) / Math.PI), "AC1.40: an ARC's radius and its angles in radians turn to degrees");
check(of14("CIRCLE").length === 1 && near(num(of14("CIRCLE")[0].pairs, 40), 1), "AC1.40: a CIRCLE's radius is read");
const text14 = of14("TEXT")[0];
check(text14 !== undefined && val(text14.pairs, 1) === "FOO" && near(num(text14.pairs, 40), 0.75) && near(num(text14.pairs, 50), (0.5 * 180) / Math.PI), "AC1.40: a TEXT's value, height and turn read with no field between the point and the height");
check(of14("TRACE").length === 1 && near(num(of14("TRACE")[0].pairs, 13), 2.1) && near(num(of14("TRACE")[0].pairs, 23), 5.9), "AC1.40: a TRACE's four corners are read");
check(of14("SOLID").length === 1 && near(num(of14("SOLID")[0].pairs, 11), 8) && near(num(of14("SOLID")[0].pairs, 22), 3), "AC1.40: a SOLID's four corners are read");
const ins14 = of14("INSERT")[0];
check(ins14 !== undefined && val(ins14.pairs, 2) === oldBlockKey(0) && near(num(ins14.pairs, 10), 6) && near(num(ins14.pairs, 41), 0.5) && near(num(ins14.pairs, 42), 0.25) && near(num(ins14.pairs, 50), 30), "AC1.40: an INSERT names its block, read by name, with its scales and turn in degrees");
check(p14.blockNames[0] === "BLK" && p14.blocks.get(oldBlockKey(0))?.entries.length === 1 && near(num(p14.blocks.get(oldBlockKey(0))!.entries[0].pairs, 11), 7), "AC1.40: the block BLK holds the LINE that follows its BLOCK record, up to ENDBLK");
check(!r14Model.some((e) => e.type === "LINE" && near(num(e.pairs, 10), 6)), "AC1.40: the block's LINE is not in model space");
check(p14.skipped.REPEAT === 1 && p14.skipped.ENDREP === 1 && p14.skipped.SHAPE === 1 && p14.skipped.LOAD === 1 && p14.skipped["FFFF RECORD"] === 1 && p14.skipped.INSERT === 1, "AC1.40: REPEAT, ENDREP, SHAPE, LOAD, the FFFF record and an INSERT of no block are counted, not drawn");
check(p14.unreadable.TYPE99 === 1 && of14("POINT").length === 2, "AC1.40: a type the walk does not know stops it and is counted; a POINT past it is not read");
const r14Tables = p14.tables;
check(r14Tables.layers.size === 0 && r14Tables.styles.size === 0, "AC1.40: no layer or style tables are read (none are in the records)");
check(refusal(buildR14(() => {})) === "" && parseDwg(buildR14(() => {})).entities.length === 0, "AC1.40: a file with no records reads as an empty drawing");

/**
 * LibreDWG's text dump of an AC1.40 drawing (r1.4/entities.dxf, not a group-code DXF): each object is a line
 * "NAME,1" and then its values on the next line (TEXT's string and BLOCK's and INSERT's names on the line after, a
 * TRACE or SOLID's corners on two lines). Its numbers are printed to six decimals. Returns the model space and each
 * BLOCK's objects, in the file's order, with the DXF group codes the reader's objects use.
 */
function twinR14(text: string): { model: Ent[]; blocks: Ent[][] } {
  const objs: { name: string; lines: string[] }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^[A-Z0-9]+,1$/.test(line)) objs.push({ name: line.slice(0, -2), lines: [] });
    else if (objs.length > 0 && line !== "") objs[objs.length - 1].lines.push(line);
  }
  const nums = (s: string | undefined): number[] => (s ?? "").split(",").map((x) => Number(x.trim()));
  const model: Ent[] = [];
  const blocks: Ent[][] = [];
  let target = model;
  for (const o of objs) {
    const n = nums(o.lines[0]);
    const ptPairs = (x: number, y: number, code: number): Pairs => [
      { code, value: String(x) },
      { code: code + 10, value: String(y) },
    ];
    switch (o.name) {
      case "POINT":
        target.push({ type: "POINT", pairs: ptPairs(n[0], n[1], 10) });
        break;
      case "LINE":
        target.push({ type: "LINE", pairs: [...ptPairs(n[0], n[1], 10), ...ptPairs(n[2], n[3], 11)] });
        break;
      case "ARC":
        target.push({ type: "ARC", pairs: [...ptPairs(n[0], n[1], 10), { code: 40, value: String(n[2]) }, { code: 50, value: String(n[3]) }, { code: 51, value: String(n[4]) }] });
        break;
      case "CIRCLE":
        target.push({ type: "CIRCLE", pairs: [...ptPairs(n[0], n[1], 10), { code: 40, value: String(n[2]) }] });
        break;
      case "TEXT":
        target.push({ type: "TEXT", pairs: [...ptPairs(n[0], n[1], 10), { code: 40, value: String(n[2]) }, { code: 50, value: String(n[3]) }, { code: 1, value: o.lines[1] ?? "" }] });
        break;
      case "TRACE":
      case "SOLID": {
        // four corners, two per line of the dump: x1, y1, x2, y2 then x3, y3, x4, y4
        const c = [...nums(o.lines[0]), ...nums(o.lines[1])];
        const pairs: Pairs = [];
        for (let k = 0; k < 4; k++) pairs.push(...ptPairs(c[2 * k], c[2 * k + 1], 10 + k));
        target.push({ type: o.name, pairs });
        break;
      }
      case "INSERT":
        target.push({ type: "INSERT", pairs: [{ code: 2, value: o.lines[1] ?? "" }, ...ptPairs(n[0], n[1], 10), { code: 41, value: String(n[2]) }, { code: 42, value: String(n[3]) }, { code: 43, value: "1" }, { code: 50, value: String(n[4]) }] }); // the dump has no z scale: 1
        break;
      case "BLOCK":
        target = [];
        blocks.push(target);
        break;
      case "ENDBLK":
        target = model;
        break;
      default:
        break; // the header variables, REPEAT, ENDREP, SHAPE and LOAD: not drawn, not compared
    }
  }
  return { model, blocks };
}

/**
 * The differences between an AC1.40 drawing's drawn objects and the twin's, by type, in order, with each
 * numeric group code within 1e-6 (the twin prints six decimals, so 5e-7 is the most it can differ by).
 */
function compareR14Twin(parts: OldParts, text: string): { diffs: string[]; worst: number } {
  const twin = twinR14(text);
  const diffs: string[] = [];
  let worst = 0;
  const drawnOf = (list: readonly Ent[]): Ent[] => list.filter((e) => DRAWN.has(e.type));
  const same = (ours0: readonly Ent[], theirs0: readonly Ent[], where: string): void => {
    const ours = drawnOf(ours0);
    const theirs = drawnOf(theirs0);
    if (ours.length !== theirs.length) {
      diffs.push(`${where}: ${ours.length} drawn objects, the twin has ${theirs.length}`);
      return;
    }
    ours.forEach((x, i) => {
      const y = theirs[i];
      if (x.type !== y.type) {
        diffs.push(`${where} ${i}: ${x.type} against ${y.type}`);
        return;
      }
      for (const c of NUMERIC) {
        const xv = val(x.pairs, c);
        const yv = val(y.pairs, c);
        if (xv === undefined && yv === undefined) continue;
        const d = Math.abs((xv === undefined ? 0 : Number(xv)) - (yv === undefined ? 0 : Number(yv)));
        worst = Math.max(worst, d);
        if (!(d <= 1e-6)) diffs.push(`${where} ${i} ${x.type} code ${c}: ${xv} against ${yv}`);
      }
      if (x.type === "TEXT" && val(x.pairs, 1) !== val(y.pairs, 1)) diffs.push(`${where} ${i} TEXT ${val(x.pairs, 1)} against ${val(y.pairs, 1)}`);
    });
  };
  same(parts.model, twin.model, "ENTITIES");
  parts.blockNames.forEach((name, i) => same(parts.blocks.get(oldBlockKey(i))?.entries ?? [], twin.blocks[i] ?? [], `block ${name}`));
  if (parts.blockNames.length !== twin.blocks.length) diffs.push(`${parts.blockNames.length} blocks, the twin has ${twin.blocks.length}`);
  return { diffs, worst };
}

console.log("-- samples");
const samples = process.env.DWG_SAMPLES;
if (!samples) {
  console.log("skip  DWG_SAMPLES not set: the public pre-R13 samples are not read");
} else {
  const dxfRoot = join(dirname(samples), "dxf");
  const walk = (dir: string, out: string[]): void => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p, out);
      else if (/\.dwg$/i.test(n)) out.push(p);
    }
  };
  const files: string[] = [];
  walk(samples, files);
  let read = 0;
  let compared = 0;
  for (const path of files.filter((f) => /\/(AC1\.40|AC2\.10|AC1003|AC1004|AC1006|AC1009|r1\.4)\//.test(f)).sort()) {
    const folder = basename(dirname(path)) === "r1.4" ? "AC1.40" : basename(dirname(path));
    const rel = path.slice(samples.length + 1);
    const bytes = new Uint8Array(readFileSync(path));
    let d;
    try {
      d = parseDwg(bytes);
    } catch (e) {
      check(false, `${rel} reads (${(e as Error).message})`);
      continue;
    }
    read++;
    const unread = Object.keys(d.unreadable);
    check(unread.length === 0, `${rel}: every object reads (${unread.length ? JSON.stringify(d.unreadable) : "none unread"})`);
    // AC1.40 has LibreDWG's text dump beside it (entities.dump.txt), not a group-code DXF, so it is named apart from the DXF twins
    const twin = [path.replace(/\.dwg$/i, ".dxf"), join(dxfRoot, folder, `${basename(path, ".dwg")}.dxf`), path.replace(/\.dwg$/i, ".dump.txt")].find((t) => existsSync(t) && (folder === "AC1.40" || t.endsWith(".dxf")));
    if (!twin) {
      console.log(`info  ${rel}: release ${d.release}, no DXF twin (read only)`);
      continue;
    }
    compared++;
    if (folder === "AC1.40") {
      // LibreDWG's text dump of the same drawing (not a group-code DXF): the drawn objects, in order, and the block
      const { diffs, worst } = compareR14Twin(readOldDwg(bytes, folder), readFileSync(twin, "latin1"));
      check(diffs.length === 0, `${rel} matches ${basename(twin)} (${diffs.length === 0 ? `same drawn objects by type, coordinates within ${worst.toExponential(1)}` : diffs.slice(0, 3).join("; ")})`);
      continue;
    }
    // AC1004 and AC1006 entities.dwg hold the second polyline as a JUMP record, read as its header
    const diffs = compareToTwin(readOldDwg(bytes, folder), readFileSync(twin, "latin1"));
    check(diffs.length === 0, `${rel} matches ${basename(twin)} (${diffs.length === 0 ? "same objects, coordinates, layers" : diffs.slice(0, 3).join("; ")})`);
    // what is drawn, after the blocks are expanded (a DIMENSION draws its anonymous block's lines, arrowheads and points as the twin does)
    const tally = (list: readonly { type: string }[]): string => {
      const n: Record<string, number> = {};
      for (const e of list) n[e.type] = (n[e.type] ?? 0) + 1;
      return JSON.stringify(Object.fromEntries(Object.entries(n).sort()));
    };
    const whole = parseDwgOld(bytes, folder);
    const drawnOurs = tally(whole.entities);
    const drawnTwin = tally(parseDxf(readFileSync(twin, "latin1")).entities);
    if (whole.skipped.REPEAT) {
      // the twin expands a REPEAT's copies (ENDREP 71 = 2) into more POINTs; the reader does not expand REPEAT yet
      console.log(`info  ${rel}: REPEAT and ENDREP are not expanded; drawn-by-type not compared (${drawnOurs} against ${drawnTwin})`);
    } else if (whole.skipped.DIMENSION) {
      // the twin draws every DIMENSION's block; only the aligned kind is read, so the drawn lists differ by the others
      console.log(`info  ${rel}: ${whole.skipped.DIMENSION} DIMENSION(s) of the kinds not read (not aligned) are left out; drawn-by-type not compared (${drawnOurs} against ${drawnTwin})`);
    } else {
      check(drawnOurs === drawnTwin, `${rel} draws what its twin draws, by type (${drawnOurs} against ${drawnTwin})`);
    }
    // the attributes of an INSERT (ATTRIB): each one's value, height and position, against the twin's
    // with its tag and the block of its INSERT (pre-R13 files have no field length, so 73 is 0 on both sides)
    const attribKey = (e: { shape: { kind: string; at?: { x: number; y: number }; text?: string; height?: number }; attribute?: { tag: string; block: string; flags: number } }): string =>
      e.shape.kind === "text" && e.shape.at
        ? `${e.shape.text}|${e.shape.at.x.toFixed(6)},${e.shape.at.y.toFixed(6)}|${(e.shape.height ?? 0).toFixed(6)}|${e.attribute?.tag}|${e.attribute?.block}|${e.attribute?.flags}`
        : "?";
    const attribsOurs = parseDwgOld(bytes, folder).entities.filter((e) => e.type === "ATTRIB").map(attribKey);
    const attribsTwin = parseDxf(readFileSync(twin, "latin1")).entities.filter((e) => e.type === "ATTRIB").map(attribKey);
    check(JSON.stringify(attribsOurs) === JSON.stringify(attribsTwin), `${rel} attributes match the twin's (${attribsOurs.join(" ; ") || "none"} against ${attribsTwin.join(" ; ") || "none"})`);
    // an attribute definition (ATTDEF) in model space draws as its tag, as the twin's does: its tag, height and position
    const attdefsOurs = parseDwgOld(bytes, folder).entities.filter((e) => e.type === "ATTDEF").map(attribKey);
    const attdefsTwin = parseDxf(readFileSync(twin, "latin1")).entities.filter((e) => e.type === "ATTDEF").map(attribKey);
    check(JSON.stringify(attdefsOurs) === JSON.stringify(attdefsTwin), `${rel} attribute definitions match the twin's (${attdefsOurs.join(" ; ") || "none"} against ${attdefsTwin.join(" ; ") || "none"})`);
  }
  // a TEXT's turn is kept in radians, as an arc's angles are: ACEB10 (libredwg's R11 test file, no twin) turns its side-view labels a quarter turn each way
  const aceb = join(samples, "AC1009", "ACEB10.dwg");
  if (existsSync(aceb)) {
    const p = readOldDwg(new Uint8Array(readFileSync(aceb)), "AC1009");
    const turns = [...p.model, ...p.paper, ...[...p.blocks.values()].flatMap((b) => b.entries)].filter((e) => e.type === "TEXT").map((e) => Number(e.pairs.find((q) => q.code === 50)?.value ?? 0));
    check(turns.some((t) => Math.abs(t - 270) < 1e-6) && turns.some((t) => Math.abs(t - 90) < 1e-6) && turns.every((t) => t >= 0 && t < 360),
      `R11: a TEXT's turn is read in radians and kept in degrees (ACEB10's labels at ${[...new Set(turns.map((t) => Math.round(t)))].join(", ")})`);
  }
  check(read > 0 && compared > 0, `${read} pre-R13 samples read, ${compared} compared with a DXF twin`);
}

if (failures > 0) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
console.log("\nall passed");
