// Checks the MiniCAD 7 reader (mcd.ts) on a tiny drawing built in this file, byte by byte in the
// layout mcd.ts reads, and on the public-free local sample set when MCD_SAMPLES is set. Run from web/:
//   npx tsx src/core/mcd.check.ts
//   MCD_SAMPLES=/path/to/folder npx tsx src/core/mcd.check.ts   (one row of counts per .mcd file)
// The built drawing has a header of the signature, a fill run where the header's settings are,
// a document header, a layer named by a Pascal string, a line, a rectangle, two polygons (one
// closed, one open), a text, a terminator, and a record that breaks the chain (which must throw).
// The check proves the reading and the builder's shape count; it does not prove any Vectorworks
// file opens. No file of the user's is read unless MCD_SAMPLES names a folder.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { isMcd, mcdRecords, mcdSession, mcdShapes, readMcd, similarity } from "./mcd.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const MARK = 0x05792ca4;
const UNITS = 1_000_000;

/** A record of `size` bytes with its header: size, mark, aux 0, type at +0x0d. */
function record(type: number, size: number, mark = MARK): Uint8Array {
  const r = new Uint8Array(size);
  const dv = new DataView(r.buffer);
  dv.setUint32(0, size);
  dv.setUint32(4, mark);
  r[0x0d] = type;
  return r;
}

/** Writes a signed 32-bit value of millionths of an inch at `at`. */
function put(r: Uint8Array, at: number, inches: number): void {
  new DataView(r.buffer).setInt32(at, Math.round(inches * UNITS));
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** The 0x822-byte header: the signature, the 0x200000 word, and the 0xf1 fill over the settings. */
function header(): Uint8Array {
  const h = new Uint8Array(0x822);
  const dv = new DataView(h.buffer);
  dv.setUint32(0, 0x822);
  dv.setUint32(0x0c, 0x200000);
  h.fill(0xf1, 0x375, 0x774);
  return h;
}

/** Each (y, x) pair of a geometry record: y first, as the reader expects. */
function pairs(r: Uint8Array, at: number, pts: [number, number][]): void {
  pts.forEach(([y, x], i) => {
    put(r, at + 8 * i, y);
    put(r, at + 8 * i + 4, x);
  });
}

function layer(name: string): Uint8Array {
  const r = record(31, 0x4e + 1 + 40);
  r[0x4e] = name.length;
  for (let i = 0; i < name.length; i++) r[0x4f + i] = name.charCodeAt(i);
  return r;
}

function line(a: [number, number], b: [number, number]): Uint8Array {
  const r = record(2, 46);
  pairs(r, 0x1a, [a, b]);
  return r;
}

function rect(a: [number, number], b: [number, number]): Uint8Array {
  const r = record(3, 42);
  pairs(r, 0x1a, [a, b]);
  return r;
}

function polygon(verts: [number, number][], closed: boolean): Uint8Array {
  const r = record(5, 46 + 8 * verts.length);
  const dv = new DataView(r.buffer);
  dv.setUint16(0x2a, closed ? 1 : 0);
  dv.setUint16(0x2c, verts.length);
  pairs(r, 0x2e, verts);
  return r;
}

function text(at: [number, number], s: string): Uint8Array {
  const r = record(10, 0x4a + s.length);
  pairs(r, 0x1a, [at]);
  for (let i = 0; i < s.length; i++) r[0x4a + i] = s.charCodeAt(i);
  return r;
}

const TERMINATOR = record(0, 22, 0);

// the drawing: one layer, a line that meets a rectangle's corner, a rectangle, a closed square, an
// open three-point polygon, and a text inside the square
const parts = [
  header(),
  record(33, 32),
  layer("1st floor plan"),
  line([1.5, 2.0], [1.5, 4.25]),
  rect([0.5, 0.25], [-1.0, 3.0]),
  polygon([[0, 0], [0, 1], [1, 1], [1, 0]], true),
  polygon([[2, 0], [2, 1], [3, 0.5]], false),
  text([0.25, 0.5], "SECTION  A"),
  TERMINATOR,
];
const file = concat(parts);

check(isMcd(file), "the built file starts with MiniCAD 7's signature (2082, then 0)");
check(!isMcd(new Uint8Array(0x900)), "a file of zeros is not MiniCAD 7");
const recs = mcdRecords(file);
check(recs.length === 8, `the records chain to the file's end (${recs.length} records, the 8 built)`);

const read = readMcd(file);
check(read.lines.length === 1, "one line is read");
check(read.lines[0] !== undefined && Math.abs(read.lines[0].a.x - 2) < 1e-9 && Math.abs(read.lines[0].a.y - 1.5) < 1e-9, "the line starts at y 1.5, x 2 (y first in each pair)");
check(read.lines[0] !== undefined && Math.abs(read.lines[0].b.x - 4.25) < 1e-9, "the line ends at x 4.25");
check(read.rects.length === 1 && read.rects[0].x0 === 0.25 && read.rects[0].y0 === 0.5 && read.rects[0].x1 === 3 && read.rects[0].y1 === -1, "the rectangle's two corners are read (x0, y0, x1, y1)");
check(read.polygons.length === 2, "two polygons are read");
check(read.polygons[0] !== undefined && read.polygons[0].points.length === 4 && read.polygons[0].closed === true, "the closed square has 4 points and is closed");
check(read.polygons[1] !== undefined && read.polygons[1].points.length === 3 && read.polygons[1].closed === false, "the open polygon has 3 points and is open");
check(read.texts.length === 1 && read.texts[0].text === "SECTION  A", "the text is read from +0x4a to the record's end, two spaces kept");
check(read.texts[0] !== undefined && Math.abs(read.texts[0].at.x - 0.5) < 1e-9 && Math.abs(read.texts[0].at.y - 0.25) < 1e-9, "the text's anchor is read as (y, x) = (0.25, 0.5)");
check(read.layers.length === 1 && read.layers[0] === "1st floor plan", "the layer's Pascal name is read");
check(Object.keys(read.skipped).length === 0, "nothing is skipped in the built drawing");

// a record that breaks the chain must throw, naming where
const broken = concat([header(), line([0, 0], [1, 1]), new Uint8Array(3)]);
let threw = false;
try {
  readMcd(broken);
} catch (e) {
  threw = String(e).includes("records") || String(e).includes("MiniCAD");
}
check(threw, "a file whose records do not reach its end throws, naming the problem");

const badMark = concat([header(), record(2, 46, 0x12345678), line([0, 0], [1, 1])]);
let threwMark = false;
try {
  readMcd(badMark);
} catch {
  threwMark = true;
}
check(threwMark, "a record with a wrong next mark throws");

// a polygon whose size does not fit its vertex count is skipped and counted, not read
const oddPoly = record(5, 60);
new DataView(oddPoly.buffer).setUint16(0x2c, 3);
const oddFile = concat([header(), oddPoly, TERMINATOR]);
const oddRead = readMcd(oddFile);
check(oddRead.polygons.length === 0 && oddRead.skipped["polygon not 46 + 8n bytes"] === 1, "a polygon of the wrong size is skipped and counted");

// the builder: the same objects in a blank drawing's session
const built = mcdSession(file, "check.mcd");
check(built.added === 5, `the builder adds the 5 shapes read (line, rectangle, 2 polygons, text): ${built.added}`);
check(built.session.doc.layers().length >= 1, "the built drawing has its layer");

// ---- layers with a scale, nesting, symbols, and the shapes the builder makes from them ----

/** An 80-bit extended real holding a positive integer (sign 0, exponent, the integer bit explicit), as the layer record keeps its scale. */
function ext80(value: number, dv: DataView, at: number): void {
  const k = Math.floor(Math.log2(value));
  dv.setUint16(at, k + 16383);
  dv.setBigUint64(at + 2, BigInt(value) << BigInt(63 - k));
}

/** A layer record of 330 bytes with its name and its scale at +0x80. */
function layerScaled(name: string, scale: number): Uint8Array {
  const r = record(31, 330);
  r[0x4e] = name.length;
  for (let i = 0; i < name.length; i++) r[0x4f + i] = name.charCodeAt(i);
  ext80(scale, new DataView(r.buffer), 0x80);
  return r;
}

/** A group (11) of 74 bytes; its children follow it and a terminator closes it. */
function group(): Uint8Array {
  return record(11, 74);
}

/** A symbol definition (16) of 212 bytes: its name (u16) at +0x0e and its box's two corners at +0x1a and +0x22. */
function definition(name: number, p0: [number, number], p1: [number, number]): Uint8Array {
  const r = record(16, 212);
  new DataView(r.buffer).setUint16(0x0e, name);
  pairs(r, 0x1a, [p0, p1]);
  return r;
}

/** A symbol instance (15) of 108 bytes: its name (u16) at +0x2c and its box's two corners at +0x1a and +0x22. */
function instance(name: number, p0: [number, number], p1: [number, number]): Uint8Array {
  const r = record(15, 108);
  new DataView(r.buffer).setUint16(0x2c, name);
  pairs(r, 0x1a, [p0, p1]);
  return r;
}

/** An oval (4) of 42 bytes: its box's two corners, as a rectangle's. */
function oval(a: [number, number], b: [number, number]): Uint8Array {
  const r = record(4, 42);
  pairs(r, 0x1a, [a, b]);
  return r;
}

/** A rounded rectangle (13) of 50 bytes: its box's two corners, and a pair at +0x2a that is not decoded. */
function roundRect(a: [number, number], b: [number, number]): Uint8Array {
  const r = record(13, 50);
  pairs(r, 0x1a, [a, b]);
  return r;
}

/** An arc (6) of 80 bytes: its box, the rest not decoded. */
function arc(a: [number, number], b: [number, number]): Uint8Array {
  const r = record(6, 80);
  pairs(r, 0x1a, [a, b]);
  return r;
}

// a drawing with a scaled layer (scale 48) holding a line, a group with a rectangle, an oval, a rounded
// rectangle and an arc; a second layer at scale 1200 with one line; a symbol definition (name 7) with a
// line inside it, and an instance of it moved to (x 20, y 10) with its box turned (the definition's box
// is (x 0..2, y 0..1), the instance's (x 20..22, y 10..11)); an instance of a missing definition (name 9)
const SCALED = 48;
const scaled = concat([
  header(),
  record(33, 32),
  layerScaled("scaled plan", SCALED),
  line([1.0, 1.0], [1.0, 3.0]),
  group(),
  rect([0.0, 0.0], [2.0, 2.0]),
  TERMINATOR,
  oval([0.0, 0.0], [1.0, 2.0]),
  roundRect([0.0, 0.0], [1.0, 2.0]),
  arc([0.0, 0.0], [1.0, 1.0]),
  layerScaled("tall", 1200),
  line([0.5, 0.5], [0.5, 1.5]),
  definition(7, [0.0, 0.0], [1.0, 2.0]),
  group(),
  line([0.5, 0.5], [0.5, 1.5]),
  TERMINATOR,
  TERMINATOR,
  instance(7, [10.0, 20.0], [11.0, 22.0]),
  instance(9, [0.0, 0.0], [1.0, 1.0]),
  TERMINATOR,
]);
const sc = readMcd(scaled);
check(sc.layers.length === 2 && sc.layers[0] === "scaled plan" && sc.layers[1] === "tall", "two layers are read with their names");
check(sc.scales[0] === SCALED && sc.scales[1] === 1200, "each layer's scale is read from the 80-bit real at +0x80 (48 and 1200)");
check(sc.lines.length === 3 && sc.lines[0].layer === 0 && sc.lines[1].layer === 1 && sc.lines[2].layer === 1, "each line is on the layer whose record precedes it (the third is inside the definition)");
check(sc.rects[0].layer === 0 && sc.rects[0].def === null, "a rectangle inside a group is drawn on its layer (the group's contents are drawn)");
check(sc.ovals.length === 1 && sc.ovals[0].def === null, "an oval is read");
check(sc.roundRects === 1 && sc.rects.length === 2, "a rounded rectangle is read as a rectangle and counted");
check(sc.skipped["arc (sweep and ends not decoded)"] === 1, "an arc is skipped and counted");
check(sc.definitions.length === 1 && sc.definitions[0].name === 7, "the symbol definition is read by its name at +0x0e");
check(sc.instances.length === 2 && sc.instances[0].name === 7 && sc.instances[1].name === 9, "the two instances are read, each with its name at +0x2c");
const inDef = sc.lines.filter((l) => l.def === 7);
check(inDef.length === 1 && sc.lines.filter((l) => l.def === null).length === 2, "a symbol definition's line is held by the definition, not drawn where it lies");

// the shapes: scale applies to each object, the instance's similarity carries the definition's line
const ms = mcdShapes(sc);
const lineShapes = ms.shapes.filter((s) => s.shape.kind === "line");
const mm = 25.4;
const first = lineShapes.find((s) => s.layer === 0);
check(first !== undefined && first.shape.kind === "line" && Math.abs(first.shape.a.y - 1.0 * SCALED * mm) < 1e-6 && Math.abs(first.shape.a.x - 1.0 * SCALED * mm) < 1e-6, "a layer's objects come at page size times its scale, in millimetres (1 inch at 1:48 is 48 inches)");
const tall = lineShapes.find((s) => s.layer === 1);
check(tall !== undefined && tall.shape.kind === "line" && Math.abs(tall.shape.a.x - 0.5 * 1200 * mm) < 1e-6, "a layer at 1:1200 scales its objects by 1200");
check(ms.unplaced === 1, "an instance of no definition is counted, not drawn");
const placed = lineShapes.filter((s) => s.layer === 1 && s.shape.kind === "line" && s.shape.a.x > 20 * 1200 * mm * 0.9);
check(placed.length === 1 && placed[0].shape.kind === "line" && Math.abs(placed[0].shape.a.x - (20.5 * 1200) * mm) < 1e-6, "the instance on layer 2 places the definition's line at its corner (20.5, 10.5) at the instance's scale");

// the similarity: a definition's box carried to an instance's box, corner to corner, and distances kept
const t = similarity({ x: 0, y: 0 }, { x: 2, y: 1 }, { x: 20, y: 10 }, { x: 22, y: 11 });
check(Math.abs(t({ x: 0, y: 0 }).x - 20) < 1e-9 && Math.abs(t({ x: 2, y: 1 }).y - 11) < 1e-9, "a translated box maps its corners to the instance's corners");
const turned = similarity({ x: 0, y: 0 }, { x: 2, y: 1 }, { x: 0, y: 0 }, { x: 1, y: 2 });
const a1 = turned({ x: 2, y: 1 });
check(Math.abs(a1.x - 1) < 1e-9 && Math.abs(a1.y - 2) < 1e-9, "a turned box maps its far corner to the instance's far corner");
const q = turned({ x: 0.5, y: 1.5 });
const dist = Math.hypot(0.5 - 2, 1.5 - 1) * 1;
check(Math.abs(Math.hypot(q.x, q.y) - Math.hypot(0.5, 1.5)) < 1e-9 && Math.abs(Math.hypot(q.x - a1.x, q.y - a1.y) - dist) < 1e-9, "a turned similarity keeps distances (rigid turn, no stretch)");

// a symbol placed at 45 degrees: its rectangle comes as the polygon of its four turned corners, its oval as a polygon
// round its turned centre; at 90 degrees they stay a rectangle and an ellipse with their sides swapped
const r2 = Math.SQRT1_2 * 2;
const turnedFile = (q1: [number, number]) =>
  concat([header(), layerScaled("one", 1), definition(3, [0.0, 0.0], [0.0, 2.0]), rect([0.0, 0.0], [1.0, 2.0]), oval([0.0, 0.0], [1.0, 2.0]), TERMINATOR, instance(3, [0.0, 0.0], q1), TERMINATOR]);
const at45 = mcdShapes(readMcd(turnedFile([r2, r2]))).shapes;
const poly45 = at45.filter((s) => s.shape.kind === "polygon");
const corner = poly45.find((s) => s.shape.kind === "polygon" && s.shape.points.length === 4);
check(poly45.length === 2 && corner !== undefined && corner.shape.kind === "polygon" && Math.abs(corner.shape.points[1].x - r2 * mm) < 1e-4 && Math.abs(corner.shape.points[1].y - r2 * mm) < 1e-4, "a rectangle in a symbol placed at 45 degrees is the polygon of its turned corners (its (2, 0) corner at (1.41, 1.41), to the file's millionths of an inch)");
const at90 = mcdShapes(readMcd(turnedFile([2.0, 0.0]))).shapes;
const rect90 = at90.find((s) => s.shape.kind === "rect");
const oval90 = at90.find((s) => s.shape.kind === "arc");
check(rect90 !== undefined && rect90.shape.kind === "rect" && Math.abs(Math.abs(rect90.shape.x1 - rect90.shape.x0) - 1 * mm) < 1e-6 && Math.abs(Math.abs(rect90.shape.y1 - rect90.shape.y0) - 2 * mm) < 1e-6, "at 90 degrees the rectangle stays a rectangle: 2 inches wide and 1 high, it stands 1 wide and 2 high");
check(oval90 !== undefined && oval90.shape.kind === "arc" && Math.abs(oval90.shape.radius - 0.5 * mm) < 1e-6 && Math.abs((oval90.shape.radiusY ?? 0) - 1 * mm) < 1e-6, "at 90 degrees the oval stays an ellipse, its radii swapped");

// the y rule: y is kept as stored, so a line at stored y 1.0 comes at +1.0 page inches
check(first !== undefined && first.shape.kind === "line" && first.shape.a.y > 0, "y is taken as stored (not negated)");

// the builder: the scaled file makes a layer per MiniCAD layer, and an object before the first layer makes one more
const built2 = mcdSession(scaled, "scaled.mcd");
check(built2.session.doc.layers().length >= 2, "the builder makes a Rodeo layer for each MiniCAD layer");
check(built2.unplaced === 1, "the builder reports the instance of no definition");
const before = concat([header(), line([1, 1], [2, 2]), layerScaled("late", 1), TERMINATOR]);
const bf = readMcd(before);
check(bf.lines.length === 1 && bf.lines[0].layer === -1, "an object before any layer record is on no layer (-1)");
const bfs = mcdShapes(bf);
check(bfs.shapes.length === 1 && bfs.shapes[0].shape.kind === "line" && Math.abs(bfs.shapes[0].shape.a.x - 1 * mm) < 1e-6, "an object before the first layer comes at scale 1");

const samples = process.env.MCD_SAMPLES;
if (samples) {
  // counts only: the names of the drawings are not printed
  const names = readdirSync(samples).filter((n) => n.toLowerCase().endsWith(".mcd")).sort();
  let i = 0;
  for (const n of names) {
    const path = join(samples, n);
    if (!statSync(path).isFile()) continue;
    i++;
    const bytes = new Uint8Array(readFileSync(path));
    try {
      const r = readMcd(bytes);
      const s = mcdSession(bytes, "sample.mcd");
      const skipped = Object.values(r.skipped).reduce((a, b) => a + b, 0);
      console.log(`row ${i}: ${bytes.length} bytes, records ${r.records}, lines ${r.lines.length}, rectangles ${r.rects.length}, polygons ${r.polygons.length}, texts ${r.texts.length}, layers ${r.layers.length}, shapes added ${s.added}, skipped ${skipped} (${Object.keys(r.skipped).join("; ") || "none"})`);
    } catch (e) {
      console.log(`row ${i}: ${bytes.length} bytes, refused: ${String(e).slice(0, 160)}`);
      failures++;
    }
  }
  console.log(`${i} files read from MCD_SAMPLES`);
}

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
