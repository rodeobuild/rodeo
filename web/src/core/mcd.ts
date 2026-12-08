// Reads MiniCAD 7 drawings (.mcd, 1997), the program Vectorworks grew from. A file is a 0x822-byte
// header, then a stream of records laid end to end: each starts with its size as a u32, the next
// mark (0x05792ca4, or 0 at the end of a list), a u32 aux pointer, and the object type at +0x0d, as
// Vectorworks 2013 keeps them, but with a 26-byte header (no GUID). The object types are Vectorworks'
// own codes: 2 line, 3 rectangle, 5 polygon, 10 text, 31 layer. Coordinates are signed 32-bit
// integers, the first of each (y, x) pair being y (QuickDraw order), where Vectorworks 2013 stores
// f64. The unit is taken as millionths of an inch on the page (UNITS_PER_INCH): text boxes come out
// at type sizes that way. Each layer record holds its scale (an 80-bit extended real at +0x80: 1, 12,
// 48, 96, 1200…), which this reader does not apply yet, nor does it negate QuickDraw's downward y.
// docs/formats/vwx.md has the measurements; the 1997 sample drawings they were made from are local
// tests only.
//
// Not read yet: arcs (6), ovals (4), rounded rectangles (13), symbols and groups, a text's size and
// font (its height is a fixed default), and which layer an object is on (the layer names are read
// and the objects go on the drawing's first layer). A record of another type is counted in
// `skipped` and left out.

import { blankDrawing } from "./blank.ts";
import { macRoman } from "./legacyDoc.ts";
import { Model } from "./model.ts";
import { Session } from "./edit.ts";
import type { NewShape, Pt } from "./types.ts";

/** where the first record starts: after the 0x822-byte header */
const FIRST_RECORD = 0x822;
/** the next-sibling mark a record in a list carries (0 on the last of one) */
const MARK = 0x05792ca4;
/** the object type's offset in a record */
const TYPE_AT = 0x0d;
/** the first coordinate (y, then x), in every object that has one: a 26-byte header */
const GEOM_AT = 0x1a;
/** a line: two (y, x) pairs, 46 bytes */
const LINE_SIZE = 46;
/** a rectangle: two opposite corners, (y, x) each, 42 bytes */
const RECT_SIZE = 42;
/** a polygon: flags u16 at +0x2a (bit 0 set: closed), n u16 at +0x2c, n (y, x) pairs from +0x2e; 46 + 8n bytes */
const POLY_FLAGS_AT = 0x2a;
const POLY_N_AT = 0x2c;
const POLY_VERTICES_AT = 0x2e;
/** a text: its (y, x) anchor at +0x1a, then the text in Mac OS Roman to the record's end, from +0x4a */
const TEXT_AT = 0x4a;
/** a layer: its name is a Pascal string (length byte, then the text) at +0x4e */
const LAYER_NAME_AT = 0x4e;
const LAYER = 31;
const TEXT = 10;
const POLYGON = 5;
const RECTANGLE = 3;
const LINE = 2;
/** types that carry no drawing of their own (lists, styles, the header and the like): not counted as skipped */
const STRUCTURAL = new Set([0, 30, 31, 33, 35, 54, 55, 57, 74, 79, 80]);

/** the file's coordinates are integers in millionths of an inch */
export const UNITS_PER_INCH = 1_000_000;
const MM_PER_INCH = 25.4;
/** a text's height in millimetres: not read from the file, so a fixed 1/8 inch */
const TEXT_HEIGHT_MM = 3.175;

export interface McdRecord {
  /** where the record starts in the file */
  readonly at: number;
  readonly size: number;
  readonly type: number;
}

export interface McdRect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** A drawing as the file gives it, in inches. */
export interface McdRead {
  readonly records: number;
  readonly lines: readonly { a: Pt; b: Pt }[];
  readonly rects: readonly McdRect[];
  readonly polygons: readonly { points: Pt[]; closed: boolean }[];
  readonly texts: readonly { at: Pt; text: string }[];
  /** layer names in file order; which objects are on which layer is not read */
  readonly layers: readonly string[];
  /** what was left out, by reason */
  readonly skipped: Readonly<Record<string, number>>;
}

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** True when the file starts with MiniCAD 7's signature: u32 2082 (0x822, PRONOM fmt/1137), then 0. */
export function isMcd(bytes: Uint8Array): boolean {
  if (bytes.length < FIRST_RECORD + 20) return false;
  const dv = view(bytes);
  return dv.getUint32(0) === 0x822 && dv.getUint32(4) === 0;
}

/**
 * The records of a MiniCAD 7 file, in order. Their sizes must land exactly on the end of the file,
 * each with the mark 0x05792ca4 or 0; a file that doesn't chain like that throws, naming where.
 */
export function mcdRecords(bytes: Uint8Array): McdRecord[] {
  if (!isMcd(bytes)) throw new Error("Not a MiniCAD 7 drawing: the file does not start with the MiniCAD 7 signature");
  const dv = view(bytes);
  const out: McdRecord[] = [];
  let p = FIRST_RECORD;
  while (p < bytes.length) {
    if (bytes.length - p < 20) throw new Error(`MiniCAD 7 records end at 0x${p.toString(16)} with ${bytes.length - p} bytes left`);
    const size = dv.getUint32(p);
    const mark = dv.getUint32(p + 4);
    if (size < 20 || p + size > bytes.length || (mark !== MARK && mark !== 0)) {
      throw new Error(`MiniCAD 7 record at 0x${p.toString(16)}: size ${size}, next mark 0x${mark.toString(16)}; the records do not chain to the end of the file`);
    }
    out.push({ at: p, size, type: bytes[p + TYPE_AT] });
    p += size;
  }
  return out;
}

/** The (y, x) pair at `at`, in inches: its first word is y. */
function pointAt(dv: DataView, at: number): Pt {
  return { x: dv.getInt32(at + 4) / UNITS_PER_INCH, y: dv.getInt32(at) / UNITS_PER_INCH };
}

/** A text's bytes as text, or null when they hold a control character (the text doesn't start at +0x4a). */
function textAt(bytes: Uint8Array, at: number, end: number): string | null {
  let stop = end;
  while (stop > at && bytes[stop - 1] === 0) stop--;
  for (let i = at; i < stop; i++) {
    const c = bytes[i];
    if (c < 0x20 && c !== 0x09 && c !== 0x0d) return null;
  }
  return macRoman(bytes.subarray(at, stop));
}

/** A layer's name: the Pascal string at +0x4e, or null when that is not one. */
function layerNameAt(bytes: Uint8Array, rec: McdRecord): string | null {
  const n = bytes[rec.at + LAYER_NAME_AT];
  if (n === 0 || LAYER_NAME_AT + 1 + n > rec.size) return null;
  const at = rec.at + LAYER_NAME_AT + 1;
  const text = textAt(bytes, at, at + n);
  return text;
}

/** Reads a MiniCAD 7 drawing's lines, rectangles, polygons, texts and layer names, in inches. */
export function readMcd(bytes: Uint8Array): McdRead {
  const recs = mcdRecords(bytes);
  const dv = view(bytes);
  const lines: { a: Pt; b: Pt }[] = [];
  const rects: McdRect[] = [];
  const polygons: { points: Pt[]; closed: boolean }[] = [];
  const texts: { at: Pt; text: string }[] = [];
  const layers: string[] = [];
  const skipped: Record<string, number> = {};
  const skip = (why: string) => {
    skipped[why] = (skipped[why] ?? 0) + 1;
  };
  for (const rec of recs) {
    const p = rec.at;
    switch (rec.type) {
      case LINE:
        if (rec.size === LINE_SIZE) lines.push({ a: pointAt(dv, p + GEOM_AT), b: pointAt(dv, p + GEOM_AT + 8) });
        else skip("line of another size");
        break;
      case RECTANGLE:
        if (rec.size === RECT_SIZE) {
          const a = pointAt(dv, p + GEOM_AT);
          const b = pointAt(dv, p + GEOM_AT + 8);
          rects.push({ x0: a.x, y0: a.y, x1: b.x, y1: b.y });
        } else skip("rectangle of another size");
        break;
      case POLYGON: {
        const n = dv.getUint16(p + POLY_N_AT);
        if (n >= 2 && rec.size === POLY_VERTICES_AT + 8 * n) {
          const points: Pt[] = [];
          for (let i = 0; i < n; i++) points.push(pointAt(dv, p + POLY_VERTICES_AT + 8 * i));
          polygons.push({ points, closed: (dv.getUint16(p + POLY_FLAGS_AT) & 1) === 1 });
        } else skip("polygon not 46 + 8n bytes");
        break;
      }
      case TEXT: {
        const text = rec.size > TEXT_AT ? textAt(bytes, p + TEXT_AT, p + rec.size) : null;
        if (text !== null) texts.push({ at: pointAt(dv, p + GEOM_AT), text });
        else skip("text not at +0x4a or with control characters");
        break;
      }
      case LAYER: {
        const name = layerNameAt(bytes, rec);
        if (name !== null) layers.push(name);
        else skip("layer name not a Pascal string at +0x4e");
        break;
      }
      default:
        if (!STRUCTURAL.has(rec.type)) skip(`type ${rec.type}`);
    }
  }
  return { records: recs.length, lines, rects, polygons, texts, layers, skipped };
}

/**
 * A new drawing (blank, in millimetres, with one layer) holding a MiniCAD 7 file's lines,
 * rectangles, polygons and texts, built with the same builders the editor uses (Session.addObjects).
 * The inch values are taken as millimetres by 25.4. Not wired into the open path yet.
 */
export function mcdSession(bytes: Uint8Array, fileName = "drawing.mcd"): { session: Session; read: McdRead; added: number } {
  const read = readMcd(bytes);
  const session = new Session(new Model(blankDrawing("mm"), fileName));
  const layer = session.doc.layers()[0].id;
  const mm = (p: Pt): Pt => ({ x: p.x * MM_PER_INCH, y: p.y * MM_PER_INCH });
  const shapes: NewShape[] = [];
  for (const l of read.lines) shapes.push({ kind: "line", a: mm(l.a), b: mm(l.b) });
  for (const r of read.rects) shapes.push({ kind: "rect", x0: r.x0 * MM_PER_INCH, y0: r.y0 * MM_PER_INCH, x1: r.x1 * MM_PER_INCH, y1: r.y1 * MM_PER_INCH });
  for (const pg of read.polygons) shapes.push({ kind: "polygon", points: pg.points.map(mm), closed: pg.closed });
  for (const t of read.texts) shapes.push({ kind: "text", at: mm(t.at), text: t.text, height: TEXT_HEIGHT_MM });
  const ids = session.addObjects(layer, shapes);
  return { session, read, added: ids.length };
}
