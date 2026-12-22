// Checks the reader of the schedules placed on layouts (./schedules.ts), and that archicad.wasm (operation 71,
// ../rust/src/schedules.rs) reads the same, to the bit. Run from web/:
//   npx tsx packages/archicad/src/schedules.check.ts
//   PLN_SAMPLES=~/samples npx tsx packages/archicad/src/schedules.check.ts
// A made-up schedule's picture, laid out as Archicad 27 lays them out: a table of three columns and four rows with a title across
// it, a cell two rows high, two texts in one cell, a check mark and a drawn element (with attributes of its own, its texts in
// metres); each kind of record, a fill of each kind of look; placed three times, twice by the same bytes; one whose object holds no
// picture, and a broken one, counted and not thrown; and tables drawn in two parts, beside each other and, turned, below each other. With PLN_SAMPLES set to a folder of .pln/.pla files, every schedule placed
// in them is read: Graphisoft's own samples against the sizes of their tables (KNOWN), other files counted only.

import { deflateSync } from "node:zlib";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { DATABASE_CLASSES, DRAFTING_LINKS } from "./drafting.ts";
import { objectsInFile, type ArchicadObject } from "./objects.ts";
import { DRAWING_PICTURE_CLASSES, PLACED_DRAWING_CLASS, PLACED_DRAWING_CLASSES, readPlacedDrawings } from "./placedDrawings.ts";
import { readSchedules, type ScheduleMark } from "./schedules.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number | undefined, b: number, by = 1e-9): boolean => a !== undefined && Math.abs(a - b) < by;

await wasm.use(await WebAssembly.compile(readFileSync(new URL("../archicad.wasm", import.meta.url))));
check(wasm.inUse(), "archicad.wasm starts");

/** The schedules the TypeScript reads, the drawings that show one, and where the module's answer first differs ("" nowhere). */
function read(objects: ReadonlyMap<string, readonly ArchicadObject[]>) {
  const { placed } = readPlacedDrawings(objects);
  const got = readSchedules(objects, placed);
  const input = new Map([...objects].map(([cls, list]) => [cls, list.map((o) => [o.guid, o.data])]));
  const shownBy = [...got.shownBy].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const difference = differ(wasm.strict(71, input), { schedules: got.schedules, shownBy });
  const listed = placed.filter((p) => p.view?.kind === "IESV");
  return { ...got, listed: listed.length, shown: listed.filter((p) => p.picture && got.shownBy.has(p.picture)).length, difference };
}

// ---- a made-up picture ----------------------------------------------------------------------------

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
  /** what `body` writes, with its length before it */
  sized(body: (o: Out) => void): this {
    const o = new Out();
    body(o);
    this.u32(o.at);
    for (const b of o.bytes) this.bytes.push(b);
    return this;
  }
  patch32(at: number, v: number): void {
    for (let i = 0; i < 4; i++) this.bytes[at + i] = (v >>> (8 * i)) & 0xff;
  }
}

const FILL = "0f4a4e6b52bc234ab0a211ab07918e26";
const LINE = "6ee7b99d473f6a4182d9f63a9de807e7";
const PENS = "1abab22742def348ae17b16c0dccab32";

/** An attribute of a picture: its kind, its name, its number and its own data. */
const attribute = (o: Out, kind: string, name: string, index: number, body: (o: Out) => void): void => {
  o.guid(kind).u16(9).u8(5, 2);
  o.sized((a) => {
    a.str(name).u16(1).u32(index);
    body(a);
  });
};

/** A set of attributes: a solid, an empty, a half and a gradient fill, a solid and a dashed line type, and its pens. */
function attributeSet(o: Out, pens: readonly (readonly [index: number, weight: number, r: number, g: number, b: number])[]): void {
  o.u16(4).u16(4);
  for (const [index, kind, share] of [[1, 2, 1], [2, 2, 0], [3, 2, 0.5], [4, 4, 0]] as const) attribute(o, FILL, `Fill ${index}`, index, (a) => a.zeros(93).u16(kind).zeros(6).f64(share));
  for (const [index, kind] of [[1, 1], [2, 2]] as const) attribute(o, LINE, kind === 1 ? "Solid Line" : "Dashed", index, (a) => a.zeros(53).u16(kind).zeros(9));
  o.guid(PENS).u16(1).u8(5, 2).sized((a) => a.str("Pens").zeros(6)).zeros(11);
  for (const [index, weight, r, g, b] of pens) o.u8(4, 0, 0x98, 0, 0, 0, 1, 0).u32(0).u32(index).zeros(12).f64(weight).u8(r, r, g, g, b, b, 0, 0, 0, 0).str("");
}

/** The 16 bytes before a record's pen, and the pen with its line type. */
const stroke = (o: Out, pen: number, line = 1): Out => o.u16(0).zeros(16).u16(pen).u8(0xfe, 0xff).u16(1).u32(line).u16(0);
const segment = (o: Out, x0: number, y0: number, x1: number, y1: number, pen = 1, line = 1): Out => stroke(o.u8(7).u16(1).f64(x0, y0, x1, y1), pen, line);
const begin = (o: Out, set: number): Out => o.u8(0x0e).u16(5).zeros(19).u32(1).u8(2, 1).u32(3).zeros(3).zeros(32 + 24 + 5).u16(set).zeros(8);
const end = (o: Out): Out => o.u8(0x0f).u16(2).zeros(16);
const polylines = (o: Out, points: readonly number[], ends: readonly number[]): Out => {
  o.u8(0x12).u16(1).u16(0).u32(points.length / 2).f64(...points).u16(0).u32(ends.length);
  for (const e of ends) o.u32(e);
  return stroke(o, 1);
};

/** A text whose box's bottom left is at x, y; `breaks`: the number of each line's last letter. */
function text(o: Out, words: string, box: readonly [x: number, y: number, w: number, h: number], size: number, over: { justify?: number; pen?: number; breaks?: readonly number[]; fonts?: boolean; version?: number; extra?: boolean } = {}): void {
  const { justify = 0, pen = 1, breaks = [words.length - 1], fonts = true, version = 5, extra = false } = over;
  const [x, y, w, h] = box;
  o.u8(0x0c).u16(version).f64(x, y + h, x, y, x + w, y, x + w, y + h, x, y + h).zeros(16 + 35).str(words).u32(1);
  o.u8(1, 1).sized((p) => {
    p.zeros(8).u32(justify >>> 0).zeros(32).u32(breaks.length);
    for (const b of breaks) p.u32(b);
    p.u32(1).zeros(30).u8(fonts ? 1 : 0);
    if (fonts) p.str("Arial").str("Arial").str("").zeros(4).u16(1).u32(2).u32(7).u32(8);
    p.f64(size).u32(pen);
  });
  o.zeros(12).u8(extra ? 1 : 0).zeros(71 + (extra ? 8 : 0) + (version === 6 ? 23 : 0));
}

/** A fill of a rectangle (closed: its first point again), its background's pen, its pen, its own colour, and its number. */
function fill(o: Out, [x0, y0, x1, y1]: readonly [number, number, number, number], back: number, pen: number, own: readonly [number, number, number], index: number): void {
  o.u8(4).u16(0x0108).sized((f) => {
    const at = f.zeros(8).at;
    const start = f.u32(0).at;
    f.u8(1, 0x1f, 0).f64(x0, y0, x1, y1).u32(5).u32(0).u32(1).zeros(16).f64(x0, y0, x1, y0, x1, y1, x0, y1, x0, y0).u32(0).u32(5);
    f.patch32(at, f.at - start);
    f.zeros(16 + 10).u16(back).u16(pen).zeros(2).u8(own[0], own[0], own[1], own[1], own[2], own[2]).zeros(8).u32(index);
  });
}

const RED = [200, 0, 0] as const;
/** The table: columns 30, 40 and 50 mm wide, rows 10, 10, 30 and 8 mm high; `version` 6 has Archicad 30's texts. */
function picture(version: number): Uint8Array {
  const o = new Out().u8(6, 2).u32(0).u32(0).u32(2);
  attributeSet(o, [[1, 0.13, 10, 20, 30], [2, 0.5, ...RED]]);
  attributeSet(o, [[1, 0.25, 0, 0, 255]]);
  const countAt = o.at;
  o.u32(0);
  let records = 0;
  const put = (write: () => unknown): void => {
    write();
    records++;
  };
  put(() => begin(o, 0));
  // the element drawn in the second column's cell: its lines, dashed, and curves in its own pens, and texts in metres
  put(() => begin(o, 1));
  put(() => segment(o, 0.035, -0.045, 0.065, -0.045, 1, 2));
  put(() => stroke(o.u8(1).u16(2).f64(0.05, -0.03, 0.005, 0, Math.PI / 2).u8(1), 1));
  put(() => stroke(o.u8(2).u16(2).f64(0.05, -0.03, 0.002).u8(0), 1));
  put(() => stroke(o.u8(3).u16(3).f64(0.05, -0.03, 0.004, 2, 0.5, 0, Math.PI).u8(0), 1));
  put(() => text(o, "900", [0.045, -0.048, 0.01, 0.002], 0.0018, { fonts: false, version }));
  put(() => text(o, "speck", [0.045, -0.048, 0.01, 0.002], 0.0001, { version }));
  put(() => end(o));
  // the table's own: fills of each look, its lines, a check mark, its texts
  put(() => fill(o, [0, -0.01, 0.12, 0], 0, 1, [0, 0, 0], 1));
  put(() => fill(o, [0, -0.02, 0.12, -0.01], 0, 1, [0, 0, 0], 2));
  put(() => fill(o, [0, -0.02, 0.12, -0.01], 0xffff, 1, [0, 0, 0], 3));
  put(() => fill(o, [0, -0.02, 0.12, -0.01], 1008, 1, [90, 80, 70], 4));
  put(() => fill(o, [0, -0.02, 0.12, -0.01], 0, 2, [0, 0, 0], 3));
  // the outline as a polyline with the title's floor, then the other lines, the first column's cell two rows high
  put(() => polylines(o, [0, 0, 0.12, 0, 0.12, -0.058, 0, -0.058, 0, 0, 0, -0.01, 0.12, -0.01], [4]));
  put(() => segment(o, 0.03, -0.01, 0.03, -0.058));
  put(() => segment(o, 0.07, -0.01, 0.07, -0.058));
  put(() => segment(o, 0.03, -0.02, 0.12, -0.02));
  put(() => segment(o, 0, -0.05, 0.12, -0.05));
  put(() => polylines(o, [0.09, -0.054, 0.092, -0.056, 0.092, -0.056, 0.096, -0.052], [1]));
  put(() => text(o, "Doors", [0.001, -0.008, 0.118, 0.005], 3, { justify: 1, version, extra: true }));
  put(() => text(o, "ID and mark", [0.001, -0.033, 0.028, 0.006], 2, { breaks: [6, 10], version }));
  put(() => text(o, "View", [0.031, -0.018, 0.038, 0.005], 2, { justify: -1, version }));
  put(() => text(o, "Size", [0.071, -0.018, 0.048, 0.005], 2, { pen: 2, version }));
  put(() => text(o, "900", [0.071, -0.03, 0.048, 0.005], 2, { version }));
  put(() => text(o, "x 2100", [0.071, -0.04, 0.048, 0.005], 2, { version }));
  put(() => text(o, "D-01", [0.003, -0.056, 0.026, 0.005], 2, { version }));
  // one no reader knows, which has its length
  put(() => o.u8(0x20).u16(0x0103).sized((x) => x.zeros(9)));
  put(() => end(o));
  o.patch32(countAt, records);
  o.patch32(2, o.at - 6);
  return Uint8Array.from(o.bytes);
}

type Box = readonly [x0: number, y0: number, x1: number, y1: number];
/** A cell of a part: its text, its first and last field, and its first and last line (a field to a column, a line to a row). */
type PartCell = readonly [text: string, field: number, line: number, toField?: number, toLine?: number];

/**
 * A table of two fields, 20 and 30 mm, in two parts 2 mm apart: a line to a row and the parts beside each other, or `turned`, a
 * line to a column and the parts below each other. Each part has its lines' sizes (mm), its cells, and how many of its lines come
 * before its first element's.
 */
function inParts(turned: boolean, parts: readonly { sizes: readonly number[]; cells: readonly PartCell[]; heads: number }[]): Uint8Array {
  const o = new Out().u8(6, 2).u32(0).u32(0).u32(1);
  attributeSet(o, [[1, 0.13, 0, 0, 0]]);
  const fields = [0, 0.02, 0.05];
  const body = new Out();
  const elements: Box[] = [];
  let records = 2;
  begin(body, 0);
  parts.forEach(({ sizes, cells, heads }, i) => {
    const lines = [0];
    for (const v of sizes) lines.push(lines.at(-1)! + v / 1000);
    const box = (f0: number, l0: number, f1: number, l1: number): Box => {
      const [a0, a1] = [fields[f0]! + 0.052 * i, fields[f1 + 1]! + 0.052 * i];
      return turned ? [lines[l0]!, -a1, lines[l1 + 1]!, -a0] : [a0, -lines[l1 + 1]!, a1, -lines[l0]!];
    };
    const sides: number[] = [];
    const ends: number[] = [];
    for (const [words, f0, l0, f1 = f0, l1 = l0] of cells) {
      const [x0, y0, x1, y1] = box(f0, l0, f1, l1);
      sides.push(x0, y0, x1, y0, x1, y1, x0, y1, x0, y0);
      ends.push(sides.length / 2 - 1);
      text(body, words, [x0 + 0.001, (y0 + y1) / 2 - 0.002, x1 - x0 - 0.002, 0.004], 2);
    }
    polylines(body, sides, ends.slice(0, -1));
    records += cells.length + 1;
    for (let l = heads; l < sizes.length; l++) elements.push(box(0, l, 1, l));
  });
  end(body);
  o.u32(records).bytes.push(...body.bytes);
  o.u32(elements.length);
  for (const [x0, y0, x1, y1] of elements) o.u8(0x98, 0x1c, 0xaa, 0xd1, 0xd7, 0x8c, 0x60, 0x59, 1, 0, 1, 0).zeros(16).u32(1).u8(8, 0).f64(x0 + 0.001, y0 + 0.001, x1 - 0.001, y1 - 0.001);
  o.patch32(2, o.at - 6);
  return Uint8Array.from(o.bytes);
}

/** A payload: the class, the object header, the version chain, `body`, then its links. */
function payload(cls: string, body: (o: Out) => void, links: readonly (readonly [kind: string, target: string])[] = []): Uint8Array {
  const o = new Out().guid(cls).u8(2, 0, 0).u32(7).u32(0).u32(9).u32(0).u32(0);
  body(o);
  const start = o.at;
  o.patch32(35, start - 39);
  o.u32(0).u16(1);
  for (const [kind, target] of links) o.u8(0x11).guid(kind).guid(target);
  o.u8(0);
  o.patch32(start, o.at - start - 4);
  return Uint8Array.from(o.bytes);
}

const [PICTURE] = DRAWING_PICTURE_CLASSES as readonly [string, ...string[]];
const stored = (packed: Uint8Array | null): Uint8Array =>
  payload(PICTURE, (o) => {
    if (!packed) return void o.u8(3, 0, 0, 1, 0).zeros(40);
    o.u8(3, 0, 0, 4, 3).sized((x) => x.zeros(9)).bytes.splice(-9);
    o.u8(1).zeros(16).u16(1).u16(1).u32(1).u8(2, 1).u32(5).zeros(5);
    o.u32(9999).u32(0).u8(1).u32(packed.length).u8(...packed).u8(1).u32(2).u8(1, 0);
  });

const SETTINGS = "e30734bafd8ab74e9f53f197ff35c20e";
const VIEW_SETTINGS = "9ac5e679eea35f41bb0e20f2930f9405";
const K_SETTINGS = "48a34c00da048b4fbf9422d0e313040b";
const K_VIEW = "ab1c2077f6664749831dc851ba54217d";
const LAYOUT = [...DATABASE_CLASSES].find(([, kind]) => kind === "layout")![0];
const id = (n: number): string => n.toString(16).padStart(8, "0") + "5eed0000aaaa0000bbbb0000";

const KIND_OF_PICTURE = new Map([
  ["7cc2b17fb8efa845aeb442ab893ac81f", "8b409c30f5e0cb40b5770d9433f62500"],
  ["4a793f7f092ff24aa19ff99210247ae2", "651fa73e7a62eb458b976b8dd46504ef"],
]);
/** A project whose layout has one drawing of each of `pictures`, each of a schedule of the name with it. */
function project(pictures: readonly (readonly [name: string, picture: Uint8Array])[]): Map<string, ArchicadObject[]> {
  const made = new Map<string, ArchicadObject[]>();
  const add = (cls: string, guid: string, data: Uint8Array): void => void (made.get(cls) ?? made.set(cls, []).get(cls)!).push({ guid, data });
  add(LAYOUT, id(1), payload(LAYOUT, (o) => o.zeros(8)));
  pictures.forEach(([name, data], i) => {
    const [drawing, settings, view, picture] = [100, 200, 300, 400].map((n) => id(n + i)) as [string, string, string, string];
    const [x0, y0, x1, y1] = [0.1, 0.142, 0.22, 0.2];
    add(
      PLACED_DRAWING_CLASS,
      drawing,
      payload(
        PLACED_DRAWING_CLASS,
        (o) => {
          o.u8(0x10, 0, 1, 0, 9, 0, 0x82, 0, 3, 0, 0, 1).guid(PLACED_DRAWING_CLASS).u16(2).u16(1).u16(1);
          o.u8(3).u16(1).u32(12).u16(0).zeros(2).u16(1).zeros(4).u32(42);
          o.zeros(16).f64(x0, y1).u8(2, 1).u32(0);
          const block = o.at;
          o.u8(1, 0x1f, 0).f64(x0, y0, x1, y1);
          o.u32(4).u32(0).u32(1).zeros(16).f64(x0, y0, x1, y0, x1, y1, x0, y1).u32(0).u32(4);
          o.patch32(block - 4, o.at - block);
          o.u32(0).u32(2).zeros(11 + 16).str("").zeros(2).str("1").u8(0, 1);
          o.f64(1, 0).u8(0, 1).zeros(12);
          o.zeros(20).f64(1, 0, 0, 0, -0.058, 0.12, 0).zeros(41);
        },
        [[DRAFTING_LINKS.owner, id(1)], [K_SETTINGS, settings]],
      ),
    );
    add(SETTINGS, settings, payload(SETTINGS, (o) => o.zeros(8), [[K_VIEW, view], [KIND_OF_PICTURE.get(PICTURE)!, picture]]));
    const v = new Out().guid(VIEW_SETTINGS).zeros(46);
    for (const t of ["", name, `\\Schedules\\${name}`, "", "", "Metres"]) v.str(t);
    v.u32(1).u8(...[..."IESV"].reverse().map((c) => c.charCodeAt(0))).f64(1e35, 1e35, -1e35, -1e35).zeros(8).zeros(16).zeros(6).guid(id(9)).zeros(8);
    add(VIEW_SETTINGS, view, Uint8Array.from(v.bytes));
    add(PICTURE, picture, data);
  });
  return made;
}

const pack = (d: Uint8Array): Uint8Array => new Uint8Array(deflateSync(d));
const doors = pack(picture(5));
const broken = picture(5);
// its last record is one no reader knows, without a length
broken[broken.length - 19] = 0x55;
const made = read(project([["Doors", stored(doors)], ["Doors", stored(doors)], ["Doors 30", stored(pack(picture(6)))], ["Not drawn", stored(null)], ["Broken", stored(pack(broken))]]));
check(made.difference === "", `the module reads the made-up schedules as the TypeScript does${made.difference ? `: ${made.difference.slice(0, 300)}` : ""}`);
check(made.listed === 5 && made.shown === 3 && made.schedules.length === 2 && made.problems === 1, `five placed schedules: one placed twice read once, one not drawn, one broken and counted (${made.shown} shown, ${made.schedules.length} read, ${made.problems} broken)`);
for (const s of made.schedules) {
  const t = s.table;
  const cells = JSON.stringify(t?.rows.map((r) => r.map((c) => c?.text ?? null)));
  check(t !== null && t.widths.every((v, i) => near(v, [30, 40, 50][i]!, 1e-6)) && t.heights.every((v, i) => near(v, [10, 10, 30, 8][i]!, 1e-6)), `${s.name}: three columns and four rows, by the table's lines (${t?.widths.map((v) => v.toFixed(2)).join(" ")}; ${t?.heights.map((v) => v.toFixed(2)).join(" ")})`);
  check(cells === JSON.stringify([["Doors", null, null], ["ID and mark", "View", "Size"], [null, null, "900 x 2100"], ["D-01", null, null]]), `${s.name}: its texts are in their cells, an indented one too, two in one cell together, the drawn element's in none (${cells})`);
  check(JSON.stringify(t?.merges) === "[[0,0,0,2],[1,0,2,0]]", `${s.name}: the title spans the columns, the first heading two rows (${JSON.stringify(t?.merges)})`);
}
const marks = made.schedules[0]?.marks ?? [];
const of = <K extends ScheduleMark["kind"]>(kind: K): Extract<ScheduleMark, { kind: K }>[] => marks.filter((m): m is Extract<ScheduleMark, { kind: K }> => m.kind === kind);
const looks = of("fill").map((f) => `${f.color.r},${f.color.g},${f.color.b} ${f.opacity}`).join("; ");
check(looks === "10,20,30 100; 133,138,143 100; 90,80,70 100; 200,0,0 50", `its fills: solid, nothing for an empty one, half over the window's background, a gradient as its background, half over nothing (${looks})`);
const [arc, circle, ellipse] = of("arc");
check(of("arc").length === 3 && arc?.reflected === true && circle?.arc[5] === circle?.arc[6] && ellipse?.reflected === false && near(ellipse?.arc[3], 0.5), "an arc that runs clockwise, a circle, and an ellipse whose second radius is half its first");
check(of("path")[0]?.line === "Dashed" && of("path")[0]?.pen.color.b === 255 && of("path")[1]?.line === null && near(of("path")[1]?.pen.weight, 0.13), "the element's lines are in its own pens, its dashed line type by name; the table's in the table's");
const words = of("text");
check(words.length === 8 && !words.some((w) => w.text === "speck") && near(words[0]?.size, (1.8 * 48) / 35) && near(words[1]?.size, (3 * 48) / 35), "a text's size, in metres in an element's picture and in mm in the table; a speck is left out");
check(words[1]?.justify === "center" && words[3]?.justify === "right" && words[2]?.lines.join("|") === "ID and|mark" && words[4]?.color.r === 200, "a text's side, its lines and its colour");

// a list in two parts: its second starts with an element like its first's, which stays; and a turned table, its title along its lines
const heads: readonly PartCell[] = [["Rooms", 0, 0, 1], ["ID", 0, 1], ["Area", 1, 1]];
const list = inParts(false, [
  { sizes: [10, 8, 6, 6], heads: 2, cells: [...heads, ["1", 0, 2], ["12", 1, 2], ["2", 0, 3], ["9", 1, 3]] },
  { sizes: [10, 8, 9, 7], heads: 2, cells: [...heads, ["1", 0, 2], ["12", 1, 2], ["3", 0, 3], ["7", 1, 3]] },
]);
const across = inParts(true, [
  { sizes: [25, 15, 15], heads: 1, cells: [["Doors", 0, 0, 0, 2], ["ID", 1, 0], ["D1", 1, 1], ["D2", 1, 2]] },
  { sizes: [25, 18], heads: 1, cells: [["Doors", 0, 0, 0, 1], ["ID", 1, 0], ["D3", 1, 1]] },
]);
const long = read(project([["List", stored(pack(list))], ["Turned", stored(pack(across))]]));
const [rooms, turned] = long.schedules.map((s) => JSON.stringify({ widths: s.table?.widths.map(Math.round), heights: s.table?.heights.map(Math.round), rows: s.table?.rows.map((r) => r.map((c) => c?.text ?? "").join("|")), merges: s.table?.merges }));
check(long.difference === "", `the module reads tables in parts as the TypeScript does${long.difference ? `: ${long.difference.slice(0, 300)}` : ""}`);
check(rooms === JSON.stringify({ widths: [20, 30], heights: [10, 8, 6, 6, 9, 7], rows: ["Rooms|", "ID|Area", "1|12", "2|9", "1|12", "3|7"], merges: [[0, 0, 0, 1]] }), `a list in parts beside each other is one, its headings once and every element's row kept (${rooms})`);
check(turned === JSON.stringify({ widths: [25, 15, 15, 18], heights: [20, 30], rows: ["Doors|||", "ID|D1|D2|D3"], merges: [[0, 0, 0, 3]] }), `a turned table in parts below each other is one, its title over all of it (${turned})`);

// ---- samples ------------------------------------------------------------------------------------

/** Graphisoft's public samples (docs/formats/pln.md): the columns and rows of each schedule on their layouts that has a picture. */
const KNOWN: Readonly<Record<string, string>> = {
  "villa_patio_ac27.pla": "8x11 16x12 4x12 12x12 3x11 2x28",
  "AC29_Villa-Patio_GRAPHISOFT-Sample.pla": "8x11 16x12 4x12 12x12 3x11 2x28",
  "hillside_ac27.pla": "2x3 2x9",
  "AC29_Hillside-House_GRAPHISOFT-Sample.pla": "5x47 6x34 5x29 2x3 6x24 6x24 6x16 6x16 2x9 16x15 5x35",
  "Archicad28_RC_Residential.pla": "14x57 22x23 6x23 3x146 4x18 4x25 4x13",
  "AC29_Stacked-Tower_GRAPHISOFT-Sample.pla": "2x22 2x12 2x24 2x20 11x7",
  "archicad demoprojekt 30 ger.pln": "20x17 21x102 19x15 12x70 19x17 39x138 34x123",
};
const inOrder = (sizes: string): string => sizes.split(" ").sort().join(" ");
const folder = process.env.PLN_SAMPLES?.replace(/^~/, process.env.HOME ?? "~");
if (!folder) console.log("     PLN_SAMPLES isn't set: no files read");
else {
  const wanted = new Set([...PLACED_DRAWING_CLASSES, ...DATABASE_CLASSES.keys()]);
  let all = 0;
  for (const [i, name] of readdirSync(folder).filter((n) => /\.(pln|pla)$/i.test(n)).sort().entries()) {
    const got = read(objectsInFile(new Uint8Array(readFileSync(join(folder, name))), wanted));
    const known = KNOWN[name];
    const label = known ? name : `file ${i + 1}`;
    all += got.shown;
    const sizes = got.schedules.map((s) => (s.table ? `${s.table.widths.length}x${s.table.heights.length}` : "none")).join(" ");
    check(got.difference === "" && got.problems === 0, `${label}: ${got.schedules.length} schedules on ${got.shown} of its ${got.listed} placed ones, ${got.problems} that did not read; the module's are the same${got.difference ? `: no, ${got.difference.slice(0, 300)}` : ""}`);
    if (known) check(inOrder(sizes) === inOrder(known), `${label}: their columns and rows (${sizes})`);
  }
  console.log(`     ${all} placed schedules`);
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
