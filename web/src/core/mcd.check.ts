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
import { isMcd, mcdRecords, mcdSession, readMcd } from "./mcd.ts";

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
