// Reads MiniCAD 7 drawings (.mcd, 1997), the program Vectorworks grew from. A file is a 0x822-byte
// header, then a stream of records laid end to end: each starts with its size as a u32, the next
// mark (0x05792ca4, or 0 at the end of a list), a u32 aux pointer, and the object type at +0x0d, as
// Vectorworks 2013 keeps them, but with a 26-byte header (no GUID). The object types are Vectorworks'
// own codes: 2 line, 3 rectangle, 4 oval, 5 polygon, 6 arc, 10 text, 11 group, 13 rounded rectangle,
// 15 symbol instance, 16 symbol definition, 21 polyline, 31 layer; a type 0 record closes the list it
// ends. Coordinates are signed 32-bit integers, the first of each (y, x) pair being y, in millionths of
// an inch on the page. Each layer record holds its scale as an 80-bit extended real at +0x80 (1 to 1200,
// the usual architectural scales): the objects that follow a layer record belong to it, and their page
// size times the scale is the drawing's size. A symbol definition's contents are not drawn where they
// lie; each symbol instance (15) places them, with the two corners of the definition's box (+0x1a and
// +0x22) carried to the instance's two corners, which gives its offset, turn and size. y is taken as
// stored (the title blocks sit low in it), not negated. docs/formats/vwx.md has the measurements; the
// 1997 sample drawings they were made from are local tests only.
//
// An arc (6) is its box (the whole circle's or ellipse's), its end B at +0x38 and its end A at +0x30,
// the QuickDraw angle of B at +0x48 and the clockwise sweep from B to A at +0x4c (both 16.16 fixed, in
// degrees). A polyline (21) has 18-byte vertices from +0x2e: a point, a kind byte at +0x09 (0 corner, 1
// bezier, 2 cubic, 3 arc with its fillet radius as an int32 at +0x0a, 4 a point on an arc), and an edge
// flag (0x80 in the byte at +0x08; clear on a hidden edge); flags at +0x2a (bit 0 closed) and the vertex
// count at +0x2c. A rounded rectangle (13) has its corner diameters at +0x2a (y, over the height) and
// +0x2e (x, over the width), as QuickDraw's ovalHeight and ovalWidth, so each corner radius is half.
//
// Not read yet: a text's size and font (it is drawn 9 point on paper at its layer's scale), the 8 bytes
// of a cubic or bezier vertex after its radius (the curve is placed from the points), and the list
// walk's strays (see docs/formats/vwx.md). A record of another type is counted in `skipped`.

import { blankDrawing } from "./blank.ts";
import { macRoman } from "./legacyDoc.ts";
import { Model } from "./model.ts";
import { Session } from "./edit.ts";
import type { NewShape, Pt, VertexKind } from "./types.ts";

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
/** an oval: its box's two corners, as a rectangle's, 42 bytes */
const OVAL_SIZE = 42;
/** a rounded rectangle: its box's two corners, then its corner diameters (y, x) at +0x2a, 50 bytes */
const ROUND_SIZE = 50;
const ROUND_DIAM_AT = 0x2a;
/** a symbol definition's box: two corners at +0x1a and +0x22, and its name (u16) at +0x0e */
const DEF_NAME_AT = 0x0e;
/** a symbol instance's name (u16) at +0x2c names its definition */
const INSTANCE_NAME_AT = 0x2c;
const INSTANCE_SIZE = 108;
/** an arc: its box as a rectangle's (the whole circle's or ellipse's), the QuickDraw angle of its end B at +0x48 and the clockwise sweep from B to its other end A at +0x4c, both 16.16 fixed; 80 bytes */
const ARC_SIZE = 80;
const ARC_START_AT = 0x48;
const ARC_SWEEP_AT = 0x4c;
/** a polygon: flags u16 at +0x2a (bit 0 set: closed), n u16 at +0x2c, n (y, x) pairs from +0x2e; 46 + 8n bytes */
const POLY_FLAGS_AT = 0x2a;
const POLY_N_AT = 0x2c;
const POLY_VERTICES_AT = 0x2e;
/** a polyline: the same header as a polygon's, then n vertices of 18 bytes: (y, x), the edge flag at +0x08, the kind at +0x09, the radius (int32) at +0x0a */
const POLYLINE_VERTEX_SIZE = 18;
const VERTEX_EDGE_AT = 0x08;
const VERTEX_KIND_AT = 0x09;
const VERTEX_RADIUS_AT = 0x0a;
/** a text: its (y, x) anchor at +0x1a, then the text in Mac OS Roman to the record's end, from +0x4a (or later, see textAt) */
const TEXT_AT = 0x4a;
/** a layer: its name is a Pascal string (length byte, then the text) at +0x4e, its scale an 80-bit real at +0x80 */
const LAYER_NAME_AT = 0x4e;
const LAYER_SCALE_AT = 0x80;
const LAYER = 31;
const TEXT = 10;
const POLYGON = 5;
const RECTANGLE = 3;
const LINE = 2;
const OVAL = 4;
const ARC = 6;
const ROUNDED = 13;
const POLYLINE = 21;
const GROUP = 11;
const INSTANCE = 15;
const DEFINITION = 16;
/** a polyline vertex's kind byte: Rodeo's kinds, as Vectorworks codes them (0 is a corner) */
const VERTEX_KIND_OF: Readonly<Record<number, VertexKind>> = { 0: "corner", 1: "bezier", 2: "cubic", 3: "arc", 4: "through" };
/** the records that open a list (a child list ended by a type 0 record); the others are leaves */
const OPENERS = new Set([GROUP, DEFINITION, LAYER, 33, 54, 80]);
/** types that carry no drawing of their own (lists, styles, the header and the like): not counted as skipped */
const STRUCTURAL = new Set([0, 30, 31, 33, 35, 54, 55, 57, 74, 79, 80, GROUP, DEFINITION, INSTANCE]);
/** a text's height in millimetres on paper (9 point), taken at the layer's scale as Rodeo sizes a text */
const TEXT_PAPER_MM = 3.175;
/** the millimetres in one inch */
const MM_PER_INCH = 25.4;

/** the file's coordinates are integers in millionths of an inch */
export const UNITS_PER_INCH = 1_000_000;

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

/** What every drawn object carries: its layer (the index into `layers`, -1 before the first layer record) and the name of the symbol definition holding it (null when none). */
export interface McdItem {
  readonly layer: number;
  readonly def: number | null;
}

/** A symbol definition's box (its two corners in its own frame) or an instance's box (its two corners on the page). */
export interface McdBox {
  readonly name: number;
  readonly p0: Pt;
  readonly p1: Pt;
  readonly layer: number;
}

/** An arc: its centre and radii (x, then y, in page inches), and its QuickDraw start (of end B) and clockwise sweep, in degrees. */
export interface McdArc {
  readonly center: Pt;
  readonly rx: number;
  readonly ry: number;
  readonly start: number;
  readonly sweep: number;
}

/** A polyline's vertices (page inches), their kinds, the fillet radius of each arc vertex (page inches, 0 otherwise) and the indices whose edge to the next is hidden. */
export interface McdPolyline {
  readonly points: Pt[];
  readonly closed: boolean;
  readonly kinds: VertexKind[];
  readonly radii: number[];
  readonly hidden: number[];
}

/** A drawing as the file gives it: coordinates in page inches, y as stored. */
export interface McdRead {
  readonly records: number;
  /** layer names in file order (a name that doesn't read is "Layer n") */
  readonly layers: readonly string[];
  /** each layer's scale (1:N as N), 1 when its record holds none that reads */
  readonly scales: readonly number[];
  readonly lines: readonly (McdItem & { a: Pt; b: Pt })[];
  readonly rects: readonly (McdItem & McdRect)[];
  /** rounded rectangles: their box and each corner's radii (half the corner diameters), in page inches */
  readonly roundRects: readonly (McdItem & McdRect & { rx: number; ry: number })[];
  readonly ovals: readonly (McdItem & McdRect)[];
  readonly arcs: readonly (McdItem & McdArc)[];
  readonly polygons: readonly (McdItem & { points: Pt[]; closed: boolean })[];
  readonly polylines: readonly (McdItem & McdPolyline)[];
  readonly texts: readonly (McdItem & { at: Pt; text: string })[];
  readonly definitions: readonly McdBox[];
  readonly instances: readonly McdBox[];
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

/** True when the first bytes of a file (its head, at least 8 bytes) hold MiniCAD 7's signature; the app and the converter sniff with it before the whole file is read. */
export function looksLikeMcd(head: Uint8Array): boolean {
  if (head.length < 8) return false;
  const dv = view(head);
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

/** A byte that reads as text: a printable one, a tab or a return. */
function readsAsText(c: number): boolean {
  return c >= 0x20 || c === 0x09 || c === 0x0d;
}

/**
 * A text's string: from +0x4a to the record's end (trailing zeros dropped), or null when there is none or a
 * control character is in it. Most texts start at +0x4a; one whose first byte there is a control byte has a
 * u16 before its string (in most of them its first line's length with its return), so its string starts at
 * +0x4c. (The u16's low byte can be a printable one, so the start is not found by skipping control bytes.)
 */
function textAt(bytes: Uint8Array, at: number, end: number): string | null {
  let stop = end;
  while (stop > at && bytes[stop - 1] === 0) stop--;
  const start = readsAsText(bytes[at]) ? at : at + 2;
  if (start >= stop) return null;
  for (let i = start; i < stop; i++) if (!readsAsText(bytes[i])) return null;
  return macRoman(bytes.subarray(start, stop));
}

/** A layer's name: the Pascal string at +0x4e, or null when that is not one. */
function layerNameAt(bytes: Uint8Array, rec: McdRecord): string | null {
  const n = bytes[rec.at + LAYER_NAME_AT];
  if (n === 0 || LAYER_NAME_AT + 1 + n > rec.size) return null;
  const at = rec.at + LAYER_NAME_AT + 1;
  return textAt(bytes, at, at + n);
}

/**
 * An 80-bit extended real (sign and 15-bit exponent in the first two bytes, bias 16383, then a 64-bit
 * mantissa with the integer bit explicit), as a number. A value that isn't a usable scale is 1.
 */
function extendedAt(dv: DataView, at: number): number {
  const se = dv.getUint16(at);
  const e = se & 0x7fff;
  const m = dv.getBigUint64(at + 2);
  if (e === 0 && m === 0n) return 1;
  const v = (se & 0x8000 ? -1 : 1) * Number(m) * 2 ** (e - 16383 - 63);
  return Number.isFinite(v) && v > 0 ? v : 1;
}

/** The scale a layer record holds, or 1 when the record is too short to hold one. */
function layerScale(dv: DataView, rec: McdRecord): number {
  return rec.size >= LAYER_SCALE_AT + 10 ? extendedAt(dv, rec.at + LAYER_SCALE_AT) : 1;
}

/** A 16.16 fixed-point number of degrees at `at`. */
function fixedAt(dv: DataView, at: number): number {
  return dv.getInt32(at) / 65536;
}

/** Reads a MiniCAD 7 drawing's objects, layers, scales and symbol definitions and instances, in page inches. */
export function readMcd(bytes: Uint8Array): McdRead {
  const recs = mcdRecords(bytes);
  const dv = view(bytes);
  const lines: (McdItem & { a: Pt; b: Pt })[] = [];
  const rects: (McdItem & McdRect)[] = [];
  const roundRects: (McdItem & McdRect & { rx: number; ry: number })[] = [];
  const ovals: (McdItem & McdRect)[] = [];
  const arcs: (McdItem & McdArc)[] = [];
  const polygons: (McdItem & { points: Pt[]; closed: boolean })[] = [];
  const polylines: (McdItem & McdPolyline)[] = [];
  const texts: (McdItem & { at: Pt; text: string })[] = [];
  const layers: string[] = [];
  const scales: number[] = [];
  const definitions: McdBox[] = [];
  const instances: McdBox[] = [];
  const skipped: Record<string, number> = {};
  const skip = (why: string) => {
    skipped[why] = (skipped[why] ?? 0) + 1;
  };
  // the open lists: each type that opened one, and for a symbol definition its name
  const open: { type: number; name: number }[] = [];
  let layer = -1;
  for (const rec of recs) {
    const p = rec.at;
    const t = rec.type;
    if (t === 0) {
      if (open.length) open.pop();
      else skip("stray type 0 record (no list open)");
      continue;
    }
    // the symbol definition this record lies in, the innermost open one, or null for the drawing itself
    let def: number | null = null;
    for (let k = open.length - 1; k >= 0; k--) {
      if (open[k].type === DEFINITION) {
        def = open[k].name;
        break;
      }
    }
    const item = { layer, def };
    switch (t) {
      case LAYER: {
        const name = layerNameAt(bytes, rec);
        layers.push(name ?? `Layer ${layers.length + 1}`);
        if (name === null) skip("layer name not a Pascal string at +0x4e");
        scales.push(layerScale(dv, rec));
        layer = layers.length - 1;
        break;
      }
      case DEFINITION:
        if (rec.size >= GEOM_AT + 16) definitions.push({ name: dv.getUint16(p + DEF_NAME_AT), p0: pointAt(dv, p + GEOM_AT), p1: pointAt(dv, p + GEOM_AT + 8), layer });
        break;
      case INSTANCE:
        if (def !== null) skip("symbol instance inside a symbol definition");
        else if (rec.size === INSTANCE_SIZE) instances.push({ name: dv.getUint16(p + INSTANCE_NAME_AT), p0: pointAt(dv, p + GEOM_AT), p1: pointAt(dv, p + GEOM_AT + 8), layer });
        else skip("symbol instance of another size");
        break;
      case LINE:
        if (rec.size === LINE_SIZE) lines.push({ ...item, a: pointAt(dv, p + GEOM_AT), b: pointAt(dv, p + GEOM_AT + 8) });
        else skip("line of another size");
        break;
      case RECTANGLE:
        if (rec.size === RECT_SIZE) {
          const a = pointAt(dv, p + GEOM_AT);
          const b = pointAt(dv, p + GEOM_AT + 8);
          rects.push({ ...item, x0: a.x, y0: a.y, x1: b.x, y1: b.y });
        } else skip("rectangle of another size");
        break;
      case ROUNDED:
        if (rec.size === ROUND_SIZE) {
          const a = pointAt(dv, p + GEOM_AT);
          const b = pointAt(dv, p + GEOM_AT + 8);
          // the diameters, y over the height then x over the width; a corner's radius is half of one
          const dy = Math.max(0, dv.getInt32(p + ROUND_DIAM_AT)) / UNITS_PER_INCH;
          const dx = Math.max(0, dv.getInt32(p + ROUND_DIAM_AT + 4)) / UNITS_PER_INCH;
          roundRects.push({ ...item, x0: a.x, y0: a.y, x1: b.x, y1: b.y, rx: dx / 2, ry: dy / 2 });
        } else skip("rounded rectangle of another size");
        break;
      case OVAL:
        if (rec.size === OVAL_SIZE) {
          const a = pointAt(dv, p + GEOM_AT);
          const b = pointAt(dv, p + GEOM_AT + 8);
          ovals.push({ ...item, x0: a.x, y0: a.y, x1: b.x, y1: b.y });
        } else skip("oval of another size");
        break;
      case ARC:
        if (rec.size === ARC_SIZE) {
          const box = { y0: dv.getInt32(p + GEOM_AT) / UNITS_PER_INCH, x0: dv.getInt32(p + GEOM_AT + 4) / UNITS_PER_INCH, y1: dv.getInt32(p + GEOM_AT + 8) / UNITS_PER_INCH, x1: dv.getInt32(p + GEOM_AT + 12) / UNITS_PER_INCH };
          const start = fixedAt(dv, p + ARC_START_AT);
          const sweep = fixedAt(dv, p + ARC_SWEEP_AT);
          if (sweep === 0) skip("arc with no sweep");
          else {
            arcs.push({
              ...item,
              center: { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 },
              rx: Math.abs(box.x1 - box.x0) / 2,
              ry: Math.abs(box.y1 - box.y0) / 2,
              start,
              sweep,
            });
          }
        } else skip("arc of another size");
        break;
      case POLYGON: {
        const n = dv.getUint16(p + POLY_N_AT);
        if (n >= 2 && rec.size === POLY_VERTICES_AT + 8 * n) {
          const points: Pt[] = [];
          for (let i = 0; i < n; i++) points.push(pointAt(dv, p + POLY_VERTICES_AT + 8 * i));
          polygons.push({ ...item, points, closed: (dv.getUint16(p + POLY_FLAGS_AT) & 1) === 1 });
        } else skip("polygon not 46 + 8n bytes");
        break;
      }
      case POLYLINE: {
        const n = dv.getUint16(p + POLY_N_AT);
        if (n >= 2 && rec.size === POLY_VERTICES_AT + POLYLINE_VERTEX_SIZE * n) {
          const points: Pt[] = [];
          const kinds: VertexKind[] = [];
          const radii: number[] = [];
          const hidden: number[] = [];
          for (let i = 0; i < n; i++) {
            const at = p + POLY_VERTICES_AT + POLYLINE_VERTEX_SIZE * i;
            points.push(pointAt(dv, at));
            const kind = VERTEX_KIND_OF[bytes[at + VERTEX_KIND_AT]] ?? "corner";
            kinds.push(kind);
            // an arc vertex's radius (0 as large as fits); the other kinds keep none
            radii.push(kind === "arc" ? Math.max(0, dv.getInt32(at + VERTEX_RADIUS_AT)) / UNITS_PER_INCH : 0);
            if ((bytes[at + VERTEX_EDGE_AT] & 0x80) === 0) hidden.push(i);
          }
          polylines.push({ ...item, points, closed: (dv.getUint16(p + POLY_FLAGS_AT) & 1) === 1, kinds, radii, hidden });
        } else skip("polyline not 46 + 18n bytes");
        break;
      }
      case TEXT: {
        const text = rec.size > TEXT_AT ? textAt(bytes, p + TEXT_AT, p + rec.size) : null;
        if (text !== null) texts.push({ ...item, at: pointAt(dv, p + GEOM_AT), text });
        else skip("text with no string, or a control character after its string starts");
        break;
      }
      case GROUP:
        break;
      default:
        if (!STRUCTURAL.has(t)) skip(`type ${t}`);
    }
    if (OPENERS.has(t)) open.push({ type: t, name: t === DEFINITION ? dv.getUint16(p + DEF_NAME_AT) : -1 });
  }
  return {
    records: recs.length,
    layers,
    scales,
    lines,
    rects,
    roundRects,
    ovals,
    arcs,
    polygons,
    polylines,
    texts,
    definitions,
    instances,
    skipped,
  };
}

/**
 * The similarity (turn, scale and offset) that carries a symbol definition's box corner d0 to the
 * instance's corner q0 and d1 to q1. Degenerate boxes give an offset only.
 */
export function similarity(d0: Pt, d1: Pt, q0: Pt, q1: Pt): (p: Pt) => Pt {
  const vx = d1.x - d0.x;
  const vy = d1.y - d0.y;
  const wx = q1.x - q0.x;
  const wy = q1.y - q0.y;
  const vl = Math.hypot(vx, vy);
  const wl = Math.hypot(wx, wy);
  if (vl < 1e-9 || wl < 1e-9) return (p) => ({ x: p.x - d0.x + q0.x, y: p.y - d0.y + q0.y });
  const s = wl / vl;
  const turn = Math.atan2(wy, wx) - Math.atan2(vy, vx);
  const c = Math.cos(turn) * s;
  const k = Math.sin(turn) * s;
  return (p) => {
    const dx = p.x - d0.x;
    const dy = p.y - d0.y;
    return { x: q0.x + c * dx - k * dy, y: q0.y + k * dx + c * dy };
  };
}

/** One object of a MiniCAD drawing as a shape, on the MiniCAD layer it is on (-1: before the first layer record). */
export interface McdShape {
  readonly layer: number;
  readonly shape: NewShape;
}

/**
 * The shapes a MiniCAD 7 drawing is made of, in millimetres: each object at its page size times its
 * layer's scale (y as stored), a symbol definition's objects carried to each instance by the similarity
 * of the two boxes, and text at 9 point on paper at the layer's scale. `unplaced` counts the instances
 * whose definition is not in the file.
 */
export function mcdShapes(read: McdRead): { shapes: McdShape[]; unplaced: number } {
  const shapes: McdShape[] = [];
  const add = (layer: number, shape: NewShape) => shapes.push({ layer, shape });
  const scaleOf = (n: number): number => (n >= 0 && n < read.scales.length ? read.scales[n] : 1);
  // page inches to millimetres at the layer's scale
  const mmOf = (n: number, q: Pt): Pt => {
    const s = scaleOf(n) * MM_PER_INCH;
    return { x: q.x * s, y: q.y * s };
  };
  // the drawing's own objects; a symbol definition's objects are drawn only through its instances
  for (const l of read.lines) if (l.def === null) add(l.layer, { kind: "line", a: mmOf(l.layer, l.a), b: mmOf(l.layer, l.b) });
  for (const r of read.rects) if (r.def === null) add(r.layer, rectShape(r, (q) => mmOf(r.layer, q)));
  for (const r of read.roundRects) if (r.def === null) add(r.layer, roundShape(r, (q) => mmOf(r.layer, q), scaleOf(r.layer) * MM_PER_INCH, 0));
  for (const o of read.ovals) if (o.def === null) add(o.layer, ovalShape(o, (q) => mmOf(o.layer, q)));
  for (const a of read.arcs) if (a.def === null) add(a.layer, arcShape(a, (q) => mmOf(a.layer, q), scaleOf(a.layer) * MM_PER_INCH, 0));
  for (const pg of read.polygons) if (pg.def === null) add(pg.layer, { kind: "polygon", points: pg.points.map((q) => mmOf(pg.layer, q)), closed: pg.closed });
  for (const pl of read.polylines) if (pl.def === null) add(pl.layer, polylineShape(pl, (q) => mmOf(pl.layer, q), scaleOf(pl.layer) * MM_PER_INCH));
  for (const t of read.texts) if (t.def === null) add(t.layer, { kind: "text", at: mmOf(t.layer, t.at), text: t.text, height: TEXT_PAPER_MM * scaleOf(t.layer) });
  // a symbol instance: its definition's objects carried by the similarity of the two boxes, then to millimetres at the instance's layer
  let unplaced = 0;
  for (const inst of read.instances) {
    const def = read.definitions.find((d) => d.name === inst.name);
    if (!def) {
      unplaced++;
      continue;
    }
    const to = similarity(def.p0, def.p1, inst.p0, inst.p1);
    const n = inst.layer;
    const mm = (q: Pt) => mmOf(n, to(q));
    // the placement's turn (degrees) and its scale, from where the definition's x axis goes
    const origin = to({ x: 0, y: 0 });
    const ex = to({ x: 1, y: 0 });
    const turnDeg = (Math.atan2(ex.y - origin.y, ex.x - origin.x) * 180) / Math.PI;
    const k = Math.hypot(ex.x - origin.x, ex.y - origin.y) * scaleOf(n) * MM_PER_INCH;
    for (const l of read.lines) if (l.def === inst.name) add(n, { kind: "line", a: mm(l.a), b: mm(l.b) });
    for (const r of read.rects) if (r.def === inst.name) add(n, rectShape(r, mm));
    for (const r of read.roundRects) if (r.def === inst.name) add(n, roundShape(r, mm, k, turnDeg));
    for (const o of read.ovals) if (o.def === inst.name) add(n, ovalShape(o, mm));
    for (const a of read.arcs) if (a.def === inst.name) add(n, arcShape(a, mm, k, turnDeg));
    for (const pg of read.polygons) if (pg.def === inst.name) add(n, { kind: "polygon", points: pg.points.map(mm), closed: pg.closed });
    for (const pl of read.polylines) if (pl.def === inst.name) add(n, polylineShape(pl, mm, k));
    for (const t of read.texts) if (t.def === inst.name) add(n, { kind: "text", at: mm(t.at), text: t.text, height: TEXT_PAPER_MM * scaleOf(n) });
  }
  return { shapes, unplaced };
}

/**
 * A new drawing (blank, in millimetres) holding a MiniCAD 7 file: one Rodeo layer per MiniCAD layer,
 * named from the file and at its scale, with the shapes of mcdShapes on them, built with the same
 * builders the editor uses (Session.addObjects). Objects before the first layer record go on a layer
 * of their own at scale 1.
 */
export function mcdSession(bytes: Uint8Array, fileName = "drawing.mcd"): { session: Session; read: McdRead; added: number; unplaced: number } {
  const read = readMcd(bytes);
  const session = new Session(new Model(blankDrawing("mm"), fileName));
  const blank = session.doc.layers()[0].id;
  const used = new Set<string>();
  const unique = (name: string): string => {
    const base = name.trim() || "Layer";
    let out = base;
    for (let n = 2; used.has(out); n++) out = `${base} ${n}`;
    used.add(out);
    return out;
  };
  // the Rodeo layer for each MiniCAD layer: the blank's layer takes the first name, the others are made
  const ids: string[] = [];
  read.layers.forEach((name, i) => {
    const want = unique(name);
    let id = blank;
    if (i === 0) {
      try {
        session.renameLayer(blank, want);
      } catch {
        // the name the editor refuses stays on the blank layer
      }
    } else {
      try {
        id = session.createLayer(want, "design");
      } catch {
        id = session.createLayer(unique(`Layer ${i + 1}`), "design");
      }
    }
    try {
      session.setLayerScale(id, read.scales[i] ?? 1);
    } catch {
      // a scale the editor refuses stays at its default
    }
    ids.push(id);
  });
  const { shapes, unplaced } = mcdShapes(read);
  // the objects before the first layer record go on a layer of their own; a file with no layer uses the blank's
  let orphan: string | null = null;
  const layerId = (n: number): string => {
    if (n >= 0 && n < ids.length) return ids[n];
    if (ids.length === 0) return blank;
    if (orphan === null) {
      orphan = session.createLayer(unique("MiniCAD objects"), "design");
    }
    return orphan;
  };
  const byLayer = new Map<string, NewShape[]>();
  for (const { layer, shape } of shapes) {
    const id = layerId(layer);
    const list = byLayer.get(id) ?? [];
    list.push(shape);
    byLayer.set(id, list);
  }
  let added = 0;
  for (const [id, list] of byLayer) added += session.addObjects(id, list).length;
  return { session, read, added, unplaced };
}

/** The four corners of a box carried through a point mapping, and whether they still stand square to the axes (a turn by a multiple of 90 degrees, or none). */
function boxCorners(r: McdRect, f: (q: Pt) => Pt): { corners: Pt[]; square: boolean } {
  const corners = [f({ x: r.x0, y: r.y0 }), f({ x: r.x1, y: r.y0 }), f({ x: r.x1, y: r.y1 }), f({ x: r.x0, y: r.y1 })];
  const [a, b, , d] = corners;
  const tol = 1e-6 * (1 + Math.abs(a.x) + Math.abs(a.y));
  const level = Math.abs(a.y - b.y) < tol && Math.abs(a.x - d.x) < tol;
  const upright = Math.abs(a.x - b.x) < tol && Math.abs(a.y - d.y) < tol;
  return { corners, square: level || upright };
}

/** A rectangle's shape at the given point mapping: a rectangle while it stands square, else the polygon of its four corners (a symbol placed at another angle). */
function rectShape(r: McdRect, f: (q: Pt) => Pt): NewShape {
  const { corners, square } = boxCorners(r, f);
  if (!square) return { kind: "polygon", points: corners, closed: true };
  return { kind: "rect", x0: corners[0].x, y0: corners[0].y, x1: corners[2].x, y1: corners[2].y };
}

/** An oval as the ellipse inscribed in its box, carried through the point mapping: an ellipse while its box stands square, else a 96-point polygon. */
function ovalShape(o: McdRect, f: (q: Pt) => Pt): NewShape {
  const { corners, square } = boxCorners(o, f);
  const [a, , c] = corners;
  if (square) {
    return { kind: "arc", center: { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 }, radius: Math.abs(c.x - a.x) / 2, radiusY: Math.abs(c.y - a.y) / 2, startAngle: 0, sweepAngle: 360 };
  }
  const cx = (o.x0 + o.x1) / 2;
  const cy = (o.y0 + o.y1) / 2;
  const rx = Math.abs(o.x1 - o.x0) / 2;
  const ry = Math.abs(o.y1 - o.y0) / 2;
  const points: Pt[] = [];
  for (let i = 0; i < 96; i++) {
    const t = (2 * Math.PI * i) / 96;
    points.push(f({ x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) }));
  }
  return { kind: "polygon", points, closed: true };
}

/** True when a turn in degrees is not zero (a turn of 360, or of a rounding error about 0, is none). */
function isTurned(deg: number): boolean {
  const m = Math.abs(deg) % 360;
  return Math.min(m, 360 - m) > 1e-9;
}

/**
 * An arc carried through a point mapping f, with k millimetres per inch of the definition (the layer's
 * scale, and the instance's own scale) and a turn in degrees. A circle is an arc of its radius, its start
 * turned with the placement (the start is 90 degrees less the QuickDraw angle, as Rodeo measures it);
 * an ellipse keeps its radii while the placement stands square, else it is a polygon of its points.
 */
function arcShape(a: McdArc, f: (q: Pt) => Pt, k: number, turnDeg: number): NewShape {
  const full = Math.abs(a.sweep) >= 360;
  const circle = Math.abs(a.rx - a.ry) <= 1e-9 * Math.max(1, a.rx);
  const turned = isTurned(turnDeg);
  if (circle || !turned) {
    const center = f(a.center);
    const startAngle = 90 - a.start + turnDeg;
    // the arc is drawn from the start by a clockwise sweep, which Rodeo's counter-clockwise sweep takes as negative
    if (circle) return { kind: "arc", center, radius: a.rx * k, startAngle, sweepAngle: -a.sweep };
    return { kind: "arc", center, radius: a.rx * k, radiusY: a.ry * k, startAngle, sweepAngle: -a.sweep };
  }
  // a turned ellipse: its points by the parametric angle, each through the mapping (2.5 degrees a step at most)
  const steps = Math.min(360, Math.max(12, Math.ceil(Math.abs(a.sweep) / 2.5)));
  const points: Pt[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = ((a.start + (a.sweep * i) / steps) * Math.PI) / 180;
    points.push(f({ x: a.center.x + a.rx * Math.sin(t), y: a.center.y + a.ry * Math.cos(t) }));
  }
  if (full) points.pop();
  return { kind: "polygon", points, closed: full };
}

/**
 * A polyline carried through a point mapping f, with k millimetres per inch: its vertices (their kinds,
 * each arc vertex's fillet radius, and the hidden edges by index) as Rodeo's polyline keeps them.
 */
function polylineShape(p: McdPolyline, f: (q: Pt) => Pt, k: number): NewShape {
  const hidden = p.hidden.length ? p.hidden : undefined;
  return {
    kind: "polyline",
    points: p.points.map(f),
    closed: p.closed,
    vertices: p.kinds,
    radii: p.radii.map((r) => r * k),
    ...(hidden ? { hidden } : {}),
  };
}

/**
 * A rounded rectangle through a point mapping f, k millimetres per inch and a turn in degrees: a rounded
 * rectangle while it is upright (no turn, its sides level), else the outline sampled round its corners.
 */
function roundShape(r: McdRect & { rx: number; ry: number }, f: (q: Pt) => Pt, k: number, turnDeg: number): NewShape {
  const { corners, square } = boxCorners(r, f);
  const turned = isTurned(turnDeg);
  const w = Math.abs(r.x1 - r.x0);
  const h = Math.abs(r.y1 - r.y0);
  const rx = Math.min(r.rx, w / 2);
  const ry = Math.min(r.ry, h / 2);
  if (square && !turned) {
    const [a, , c] = corners;
    const rxMm = rx * k;
    const ryMm = ry * k;
    return { kind: "roundrect", x0: a.x, y0: a.y, x1: c.x, y1: c.y, rx: Math.min(rxMm, Math.abs(c.x - a.x) / 2), ry: Math.min(ryMm, Math.abs(c.y - a.y) / 2) };
  }
  // the outline: a quarter ellipse at each corner, from the low corner round, each mapped through f
  const xl = Math.min(r.x0, r.x1);
  const xh = Math.max(r.x0, r.x1);
  const yl = Math.min(r.y0, r.y1);
  const yh = Math.max(r.y0, r.y1);
  const steps = 8;
  const quarter = (cx: number, cy: number, from: number): Pt[] => {
    const out: Pt[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = from + (Math.PI / 2) * (i / steps);
      out.push(f({ x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) }));
    }
    return out;
  };
  const points = [
    ...quarter(xh - rx, yl + ry, -Math.PI / 2),
    ...quarter(xh - rx, yh - ry, 0),
    ...quarter(xl + rx, yh - ry, Math.PI / 2),
    ...quarter(xl + rx, yl + ry, Math.PI),
  ];
  return { kind: "polygon", points, closed: true };
}

