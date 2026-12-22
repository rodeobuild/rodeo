// Checks the reader of the drawings placed on layouts (./placedDrawings.ts). Run from web/:
//   npx tsx packages/archicad/src/placedDrawings.check.ts
//   PLN_SAMPLES=~/samples npx tsx packages/archicad/src/placedDrawings.check.ts
// Made-up payloads laid out as Archicad 27 lays them out: a drawing anchored by its view's origin, one anchored by a corner of
// what it shows, turned and magnified, their settings, a section's view and a story's (through the navigator's story item), one
// placed from a file, and a broken one that is counted, not thrown. With PLN_SAMPLES set to a folder of .pln/.pla files (Archicad 23 or later) every
// drawing in them is read too, and its frame checked against where its place, scale, turn and anchor put what it shows; only
// counts are printed.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DATABASE_CLASSES, DRAFTING_LINKS } from "./drafting.ts";
import { objectsInFile, type ArchicadObject } from "./objects.ts";
import { PLACED_DRAWING_CLASS, PLACED_DRAWING_CLASSES, readPlacedDrawings, type PlacedDrawing } from "./placedDrawings.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// ---- made-up payloads (Archicad 27's chain; drafting.check.ts has the others) ---------------------

class Out {
  readonly bytes: number[] = [];
  get at(): number {
    return this.bytes.length;
  }
  u8(...v: number[]): this {
    for (const x of v) this.bytes.push(x & 0xff);
    return this;
  }
  u16(v: number): this {
    return this.u8(v, v >> 8);
  }
  u32(v: number): this {
    return this.u8(v, v >> 8, v >> 16, v >>> 24);
  }
  f64(...v: number[]): this {
    return this.u8(...new Uint8Array(Float64Array.from(v).buffer));
  }
  guid(h: string): this {
    for (let i = 0; i < 32; i += 2) this.u8(parseInt(h.slice(i, i + 2), 16));
    return this;
  }
  str(s: string): this {
    this.u16(1).u32(s.length);
    for (const c of s) this.u16(c.charCodeAt(0));
    return this;
  }
  zeros(n: number): this {
    return this.u8(...new Uint8Array(n));
  }
  patch32(at: number, v: number): void {
    for (let i = 0; i < 4; i++) this.bytes[at + i] = (v >>> (8 * i)) & 0xff;
  }
}

/** A payload: the class, the object header, the version chain, `body`, then its links. */
function payload(cls: string, body: (o: Out) => void, links: readonly (readonly [kind: string, target: string])[] = []): Uint8Array {
  const o = new Out().guid(cls).u8(2, 0, 0).u32(7).u32(0).u32(9).u32(0).u32(0);
  o.u8(0x10, 0, 1, 0, 9, 0, 0x82, 0, 3, 0, 0, 1).guid(cls).u16(2).u16(1).u16(1);
  body(o);
  const start = o.at;
  o.patch32(35, start - 39);
  o.u32(0).u16(1);
  for (const [kind, target] of links) o.u8(0x11).guid(kind).guid(target);
  o.u8(0);
  o.patch32(start, o.at - start - 4);
  return Uint8Array.from(o.bytes);
}

interface Made {
  name: string;
  x: number;
  y: number;
  box: readonly [number, number, number, number];
  scale: number;
  magnification: number;
  angle: number;
  anchor: number;
  model: readonly [number, number, number, number];
}

function drawing(m: Made, links: readonly (readonly [string, string])[]): Uint8Array {
  return payload(
    PLACED_DRAWING_CLASS,
    (o) => {
      // the common header: order, layer, story, sequence
      o.u8(3).u16(1).u32(12).u16(0).zeros(2).u16(1).zeros(4).u32(42);
      o.zeros(16).f64(m.x, m.y).u8(2, 1).u32(0);
      const block = o.at;
      const [x0, y0, x1, y1] = m.box;
      o.u8(1, 0x1f, 0).f64(x0, y0, x1, y1);
      o.u32(4).u32(0).u32(1).zeros(16).f64(x0, y0, x1, y0, x1, y1, x0, y1).u32(0).u32(4);
      o.patch32(block - 4, o.at - block);
      // two eights of bytes nobody knows, then the name and the number
      o.u32(0).u32(2).zeros(11 + 16).str(m.name).zeros(2).str("1").u8(0, 1);
      o.f64(m.magnification, m.angle).u8(m.anchor ? 0 : 1, m.anchor || 5).zeros(12);
      o.zeros(20).f64(m.scale, 0, 0, ...m.model).zeros(41);
    },
    links,
  );
}

/** A view's settings: its six strings, its scale, its kind back to front, its zoom, its database or story item. */
function viewSettings(name: string, combination: string, kind: string, source: string, item: string): Uint8Array {
  const o = new Out().guid(VIEW_SETTINGS).zeros(46);
  for (const t of ["A-1", name, "\\Views\\" + name, combination, "", "Metres"]) o.str(t);
  o.u32(100).u8(...[...kind].reverse().map((c) => c.charCodeAt(0))).f64(1e35, 1e35, -1e35, -1e35).zeros(8).guid(source).zeros(6).guid(item).zeros(8);
  return Uint8Array.from(o.bytes);
}

const SETTINGS = "e30734bafd8ab74e9f53f197ff35c20e";
const FILE_SETTINGS = "891072ae462a2d4e884c35f6c167e177";
const FILE_RECORD = "ce3f224974b14842bf2ac1cfaf536cbf";
const VIEW_SETTINGS = "9ac5e679eea35f41bb0e20f2930f9405";
const K_SETTINGS = "48a34c00da048b4fbf9422d0e313040b";
const K_VIEW = "ab1c2077f6664749831dc851ba54217d";
const LAYOUT = [...DATABASE_CLASSES].find(([, kind]) => kind === "layout")![0];
const SECTION = [...DATABASE_CLASSES].find(([, kind]) => kind === "section")![0];
const id = (n: number): string => n.toString(16).padStart(8, "0") + "5eed0000aaaa0000bbbb0000";
const [layout, section, planView, sectionView, item, node, story, floor] = [1, 2, 3, 4, 5, 6, 7, 8].map(id) as [string, string, string, string, string, string, string, string];

const made = new Map<string, ArchicadObject[]>();
const add = (cls: string, guid: string, data: Uint8Array): void => void (made.get(cls) ?? made.set(cls, []).get(cls)!).push({ guid, data });
const links = (settings: string): [string, string][] => [[DRAFTING_LINKS.owner, layout], [K_SETTINGS, settings]];
add(LAYOUT, layout, payload(LAYOUT, (o) => o.zeros(8)));
add(SECTION, section, payload(SECTION, (o) => o.zeros(8)));
add(PLACED_DRAWING_CLASS, id(20), drawing({ name: "", x: 0.1, y: 0.05, box: [0.12, 0.06, 0.32, 0.21], scale: 0.01, magnification: 1, angle: 0, anchor: 0, model: [2, 1, 22, 16] }, links(id(30))));
// a quarter turn at twice 1:50, held by the bottom left of what it shows: 4 by 2 m, so 80 across and 160 up, left of its place
add(PLACED_DRAWING_CLASS, id(21), drawing({ name: " Detail ", x: 0.2, y: 0.1, box: [0.12, 0.1, 0.2, 0.26], scale: 0.02, magnification: 2, angle: Math.PI / 2, anchor: 7, model: [10, 5, 14, 7] }, links(id(31))));
add(PLACED_DRAWING_CLASS, id(22), drawing({ name: "", x: 0, y: 0, box: [1, 1, 0, 0], scale: 0.01, magnification: 1, angle: 0, anchor: 5, model: [0, 0, 1, 1] }, links(id(31))));
add(PLACED_DRAWING_CLASS, id(23), drawing({ name: "", x: 0, y: 0, box: [0, 0, 0.2, 0.1], scale: 1, magnification: 1, angle: 0, anchor: 7, model: [0, 0, 0.2, 0.1] }, links(id(32))));
add(FILE_SETTINGS, id(32), payload(FILE_SETTINGS, (o) => o.zeros(8), [["8b409c30f5e0cb40b5770d9433f62500", id(33)], ["25634bbc27f32e40b7f19e74c59831c5", id(34)]]));
// a file's record: its path, then its name
const record = new Out().guid(FILE_RECORD).u8(2, 0, 0).u32(7).u32(0).u32(9).u32(0).u32(0).u8(3, 0, 0, 1, 0, 1, 3).zeros(8).str("C:\\work\\stamps/north .png").str("north .png");
add(FILE_RECORD, id(34), Uint8Array.from(record.bytes));
add(SETTINGS, id(30), payload(SETTINGS, (o) => o.zeros(8), [[K_VIEW, planView]]));
add(SETTINGS, id(31), payload(SETTINGS, (o) => o.zeros(8), [[K_VIEW, sectionView]]));
add(VIEW_SETTINGS, planView, viewSettings("Ground Floor ", "02 Plans", "STOR", section, item));
add(VIEW_SETTINGS, sectionView, viewSettings("Section A", "", "SECT", section, item));
add("e49c0035c5183347a0163315aaa3ea70", item, payload("e49c0035c5183347a0163315aaa3ea70", (o) => o.zeros(8), [["b49a2580d8ba1e468ade1da4d0109d58", node]]));
add("918a8d050b97e54eb8082c7aaae75328", node, payload("918a8d050b97e54eb8082c7aaae75328", (o) => o.zeros(8), [["ec6808ba1df0cb4b8bc75f7afec473be", story]]));
add("67acb6252b597048912d3fd0d55006c9", story, payload("67acb6252b597048912d3fd0d55006c9", (o) => o.zeros(8), [["8d60593130591049a501006c623ad668", floor]]));

const read = readPlacedDrawings(made);
const [a, b, c] = read.placed;
check(read.placed.length === 3 && read.problems === 1, `three drawings read, the one whose frame is inside out counted (${read.placed.length}, ${read.problems})`);
check(a?.owner === layout && a.ownerKind === "layout" && a.order === 3 && a.layer === 12 && a.sequence === 42, "a drawing's layout, layer and drawing order");
check(a?.anchor === 0 && a.scale === 0.01 && a.x === 0.1 && a.clip.points.length === 8, "its place, its scale, and its view's own origin for an anchor");
check(a?.view?.kind === "STOR" && a.view.name === "Ground Floor" && a.view.layerCombination === "02 Plans" && a.view.floor === floor && a.view.source === null, "its view: a story's plan, with its layer combination");
check(b?.name === "Detail" && b.anchor === 7 && b.magnification === 2 && b.view?.kind === "SECT" && b.view.source === section && b.view.floor === null, "a section's drawing with a name of its own");
check(c?.view === null && c.file === "north .png" && c.picture === id(33) && a?.file === undefined, `a drawing placed from a file has its name and its picture, and no view (${c?.file})`);
for (const [i, p] of read.placed.entries()) check(putBox(p).every((v, k) => Math.abs(v - p.box[k]!) < 1e-9), `drawing ${i + 1}'s frame is what it shows, put by its place, scale, turn and anchor (${putBox(p).map((v) => v.toFixed(3)).join(", ")})`);

/** Where a drawing's place, scale, turn and anchor put the part of the view it shows: the box round it on the paper. */
function putBox(p: PlacedDrawing): [number, number, number, number] {
  const [x0, y0, x1, y1] = p.model;
  const ax = p.anchor ? x0 + ((x1 - x0) * ((p.anchor - 1) % 3)) / 2 : 0;
  const ay = p.anchor ? y1 - ((y1 - y0) * Math.floor((p.anchor - 1) / 3)) / 2 : 0;
  const k = p.scale * p.magnification;
  const [c, s] = [Math.cos(p.angle), Math.sin(p.angle)];
  const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => [p.x + k * ((x! - ax) * c - (y! - ay) * s), p.y + k * ((x! - ax) * s + (y! - ay) * c)]);
  const [xs, ys] = [corners.map((q) => q[0]!), corners.map((q) => q[1]!)];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

const folder = process.env.PLN_SAMPLES?.replace(/^~/, process.env.HOME ?? "~");
if (!folder) console.log("     PLN_SAMPLES isn't set: no files read");
else {
  const wanted = new Set([...PLACED_DRAWING_CLASSES, ...DATABASE_CLASSES.keys()]);
  let all = 0;
  for (const [i, name] of readdirSync(folder).filter((n) => /\.(pln|pla)$/i.test(n)).sort().entries()) {
    const objects = objectsInFile(new Uint8Array(readFileSync(join(folder, name))), wanted);
    const { placed, problems } = readPlacedDrawings(objects);
    all += placed.length;
    // a file whose objects still have the class chain of before 23 (docs/formats/pln.md): none of its drafting is read
    if (!placed.length) {
      if (problems) console.log(`     file ${i + 1}: ${problems} drawings, none read (an older class chain)`);
      continue;
    }
    let exact = 0;
    let over = 0;
    for (const p of placed) {
      const put = putBox(p);
      if (put.every((v, k) => Math.abs(v - p.box[k]!) < 1e-6)) exact++;
      const w = Math.min(put[2], p.box[2]) - Math.max(put[0], p.box[0]);
      const h = Math.min(put[3], p.box[3]) - Math.max(put[1], p.box[1]);
      if (w > 0 && h > 0) over++;
    }
    const shown = placed.filter((p) => p.view && (p.view.floor || p.view.source)).length;
    check(problems === 0 && over === placed.length && placed.every((p) => p.ownerKind), `file ${i + 1}: ${placed.length} placed drawings, ${problems} not read; the frame of ${over} lies over what it shows, ${exact} exactly; ${shown} lead to a story or a view`);
  }
  console.log(`     ${all} drawings`);
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
