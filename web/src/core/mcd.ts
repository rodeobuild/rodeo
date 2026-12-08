// Reads MiniCAD 7 drawings (.mcd, 1997), the program Vectorworks grew from. A file is a 0x822-byte
// header, then a stream of records laid end to end: each starts with its size as a u32, the next
// mark (0x05792ca4, or 0 at the end of a list), a u32 aux pointer, and the object type at +0x0d, as
// Vectorworks 2013 keeps them, but with a 26-byte header (no GUID). The object types are Vectorworks'
// own codes: 2 line, 3 rectangle, 4 oval, 5 polygon, 10 text, 11 group, 13 rounded rectangle, 15
// symbol instance, 16 symbol definition, 31 layer; a type 0 record closes the list it ends. Coordinates
// are signed 32-bit integers, the first of each (y, x) pair being y, in millionths of an inch on the
// page. Each layer record holds its scale as an 80-bit extended real at +0x80 (1 to 1200, the usual
// architectural scales): the objects that follow a layer record belong to it, and their page size
// times the scale is the drawing's size. A symbol definition's contents are not drawn where they lie;
// each symbol instance (15) places them, with the two corners of the definition's box (+0x1a and
// +0x22) carried to the instance's two corners, which gives its offset, turn and size. y is taken as
// stored (the title blocks sit low in it, see docs/formats/vwx.md), not negated. docs/formats/vwx.md
// has the measurements; the 1997 sample drawings they were made from are local tests only.
//
// Not read yet: arcs (6, the sweep and the ends are not decoded, so they are counted and left out),
// polylines (21), a text's size, font and angle (its height is 9 point at the layer's scale), and a
// rounded rectangle's corner radii (drawn sharp). A record of another type is counted in `skipped`.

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
/** an oval: its box's two corners, as a rectangle's, 42 bytes */
const OVAL_SIZE = 42;
/** a rounded rectangle: its box's two corners, then a pair at +0x2a not decoded, 50 bytes */
const ROUND_SIZE = 50;
/** a symbol definition's box: two corners at +0x1a and +0x22, and its name (u16) at +0x0e */
const DEF_NAME_AT = 0x0e;
/** a symbol instance's name (u16) at +0x2c names its definition */
const INSTANCE_NAME_AT = 0x2c;
const INSTANCE_SIZE = 108;
/** a polygon: flags u16 at +0x2a (bit 0 set: closed), n u16 at +0x2c, n (y, x) pairs from +0x2e; 46 + 8n bytes */
const POLY_FLAGS_AT = 0x2a;
const POLY_N_AT = 0x2c;
const POLY_VERTICES_AT = 0x2e;
/** a text: its (y, x) anchor at +0x1a, then the text in Mac OS Roman to the record's end, from +0x4a */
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
const ROUNDED = 13;
const GROUP = 11;
const INSTANCE = 15;
const DEFINITION = 16;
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

/** A drawing as the file gives it: coordinates in page inches, y as stored. */
export interface McdRead {
  readonly records: number;
  /** layer names in file order (a name that doesn't read is "Layer n") */
  readonly layers: readonly string[];
  /** each layer's scale (1:N as N), 1 when its record holds none that reads */
  readonly scales: readonly number[];
  readonly lines: readonly (McdItem & { a: Pt; b: Pt })[];
  readonly rects: readonly (McdItem & McdRect)[];
  readonly ovals: readonly (McdItem & McdRect)[];
  readonly polygons: readonly (McdItem & { points: Pt[]; closed: boolean })[];
  readonly texts: readonly (McdItem & { at: Pt; text: string })[];
  /** rounded rectangles drawn as sharp rectangles (their corner radii are not decoded) */
  readonly roundRects: number;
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

/** Reads a MiniCAD 7 drawing's objects, layers, scales and symbol definitions and instances, in page inches. */
export function readMcd(bytes: Uint8Array): McdRead {
  const recs = mcdRecords(bytes);
  const dv = view(bytes);
  const lines: (McdItem & { a: Pt; b: Pt })[] = [];
  const rects: (McdItem & McdRect)[] = [];
  const ovals: (McdItem & McdRect)[] = [];
  const polygons: (McdItem & { points: Pt[]; closed: boolean })[] = [];
  const texts: (McdItem & { at: Pt; text: string })[] = [];
  const layers: string[] = [];
  const scales: number[] = [];
  const definitions: McdBox[] = [];
  const instances: McdBox[] = [];
  let roundRects = 0;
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
          rects.push({ ...item, x0: a.x, y0: a.y, x1: b.x, y1: b.y });
          roundRects++;
        } else skip("rounded rectangle of another size");
        break;
      case OVAL:
        if (rec.size === OVAL_SIZE) {
          const a = pointAt(dv, p + GEOM_AT);
          const b = pointAt(dv, p + GEOM_AT + 8);
          ovals.push({ ...item, x0: a.x, y0: a.y, x1: b.x, y1: b.y });
        } else skip("oval of another size");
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
      case TEXT: {
        const text = rec.size > TEXT_AT ? textAt(bytes, p + TEXT_AT, p + rec.size) : null;
        if (text !== null) texts.push({ ...item, at: pointAt(dv, p + GEOM_AT), text });
        else skip("text not at +0x4a or with control characters");
        break;
      }
      case GROUP:
        break;
      case 6:
        skip("arc (sweep and ends not decoded)");
        break;
      case 21:
        skip("polyline (not decoded)");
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
    ovals,
    polygons,
    texts,
    roundRects,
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
  for (const o of read.ovals) if (o.def === null) add(o.layer, ovalShape(o, (q) => mmOf(o.layer, q)));
  for (const pg of read.polygons) if (pg.def === null) add(pg.layer, { kind: "polygon", points: pg.points.map((q) => mmOf(pg.layer, q)), closed: pg.closed });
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
    for (const l of read.lines) if (l.def === inst.name) add(n, { kind: "line", a: mm(l.a), b: mm(l.b) });
    for (const r of read.rects) if (r.def === inst.name) add(n, rectShape(r, mm));
    for (const o of read.ovals) if (o.def === inst.name) add(n, ovalShape(o, mm));
    for (const pg of read.polygons) if (pg.def === inst.name) add(n, { kind: "polygon", points: pg.points.map(mm), closed: pg.closed });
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
