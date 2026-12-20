// Rhino hatch boundaries, read from the file's own record. rhino3dm (8.35) gives a hatch its pattern index,
// scale, rotation and plane, but none of its loops, so the ON_Hatch record is decoded here from the layout
// openNURBS writes (opennurbs_hatch.cpp: ON_Hatch::Write, ON_HatchLoop::Write). Each loop is a 2D curve in the
// hatch's own plane, stored as a class record: a polyline, a line or an arc are read and sampled; a NURBS curve
// or another class is left out and counted. A loop's 2D point (u, v) lies at origin + u·x + v·y, so in plan it
// is (origin.x + u, origin.y + v), the same rule the annotations use (rhinoAnnotation.ts).
// The pattern table is read here too (readHatchPatterns): each pattern's fill type and its lines, laid out as
// opennurbs_hatch.cpp writes them (ON_HatchPattern::WriteV5 for archives below 60, WriteV8 from 60 on; ON_HatchLine
// in both). The caller matches a record to its hatch object and decides what to draw.

import { NO_WASM } from "@rodeo.build/format";
import { patternStrokes, type PatternLine } from "@rodeo.build/dxf/read";
import { componentAttributes } from "./rhinoLinetype.ts";
import { wasm } from "./wasm.ts";
import type { Pt } from "@rodeo.build/vwx/types";

/** A loop of a hatch: its boundary sampled in plan (file units), and whether it is an outer boundary or a hole. */
export interface HatchLoop {
  readonly outer: boolean;
  readonly points: readonly (readonly [number, number])[];
}

/** A hatch record as the file keeps it: the fields rhino3dm gives too (to match it to its object), and its loops in plan. */
export interface HatchRecord {
  readonly origin: readonly [number, number, number];
  readonly pattern: number;
  readonly scale: number;
  readonly rotation: number;
  /**
   * the pattern's anchor in the hatch plane (ON_Hatch's base point, 2D): zero when the file predates archive 60, which
   * kept it in user data this does not read. The pattern lines start from origin + basePoint.
   */
  readonly basePoint: readonly [number, number];
  /** loops whose curve is a class this does not read (left out, counted) */
  readonly skippedLoops: number;
  readonly loops: readonly HatchLoop[];
}

/**
 * One line family of a hatch pattern as the pattern table keeps it (ON_HatchLine): its angle in radians from the
 * pattern's x axis, its base point, its offset to the next line of the family (in the line's own frame: x along the
 * line, y across it), and its dashes in drawing units (a line positive, a gap negative, a dot 0).
 */
export interface HatchPatternLine {
  readonly angle: number;
  readonly base: readonly [number, number];
  readonly offset: readonly [number, number];
  readonly dashes: readonly number[];
}

/**
 * A hatch pattern table entry: the index a hatch record names it by, its name, its fill type (0 Solid, 1 Lines, as
 * ON_HatchPattern::HatchFillType; -1 when the entry does not read) and its lines (null when they don't read, and for
 * a solid fill, which has none).
 */
export interface HatchPattern {
  readonly index: number;
  readonly name: string;
  readonly fillType: number;
  readonly lines: readonly HatchPatternLine[] | null;
  /**
   * ON_HatchPattern's always-model-distances flag: true when the pattern's lines and dashes are model distances, false
   * when they are printed (paper) distances, and null when the file does not say. Only archive 90 writes the flag (after
   * the lines, with the pattern's unit system); from archive 60 to 89 the record has no such field, and before 60 there is
   * no pattern record like it.
   */
  readonly alwaysModelDistances: boolean | null;
}

interface Chunk {
  readonly code: number;
  readonly value: number;
  readonly start: number;
  readonly body: number;
  readonly end: number;
}

const SHORT = 0x80000000;
const CRC = 0x8000;
const END_OF_TABLE = 0xffffffff;
const OBJECT_TABLE = 0x10000013;
// the hatch pattern table, whose entries are the patterns (each a chunk holding its name)
const PATTERN_TABLE = 0x10000022;
/** a pattern name is at most this many characters */
const MAX_NAME = 256;
const OBJECT_RECORD = 0x20000070;
const OPENNURBS_CLASS = 0x00027ffa;
const CLASS_UUID = 0x00027ffb;
const CLASS_DATA = 0x0002fffc;

/** whether a typecode is `want`, with or without the CRC bit (the bit is part of some codes, 0x0002fffc among them) */
const same = (code: number, want: number): boolean => (code | CRC) === (want | CRC);

/** ON_Hatch's class id, and the 2D curve classes a loop can hold (openNURBS' ON_OBJECT_IMPLEMENT ids) */
const HATCH_CLASS = "0559733b-5332-49d1-a936-0532ac76ade5";
const POLYLINE_CLASS = "4ed7d4e6-e947-11d3-bfe5-0010830122f0";
const LINE_CLASS = "4ed7d4db-e947-11d3-bfe5-0010830122f0";
const ARC_CLASS = "cf33be2a-09b4-11d4-bffb-0010830122f0";
// the NURBS class ON_NurbsCurve has, and the id the samples' hatch loops are written with (same layout: a NURBS curve)
const NURBS_CLASSES = new Set(["4ed7d4dd-e947-11d3-bfe5-0010830122f0", "5eaf1119-0b51-11d4-bffe-0010830122f0"]);

/** an arc's samples are at most this far apart, in radians (5 degrees) */
const ARC_STEP = Math.PI / 36;
/** An arc sampled at more points than this is left out (the module's MAX_ARC_SAMPLES; see curve()). */
const MAX_ARC_SAMPLES = 100000;
/** a loop count above this is a damaged record, not a hatch */
const MAX_LOOPS = 100000;
/** a pattern line's dash count above this is a damaged record */
const MAX_DASHES = 1000;
/** the anonymous chunk typecode (a 1.0 chunk with its CRC), which the archive-60 pattern records are written in */
const ANONYMOUS_CHUNK = 0x40008000;
/** the model attributes chunk that a pattern or linetype record may hold (TCODE_MODEL_ATTRIBUTES_CHUNK) */
const MODEL_ATTRIBUTES = 0x40008002;

/**
 * The hatches of a .3dm file in the order its object table has them, each with its loops in plan. Empty when the
 * file's chunks don't read as expected (an old or damaged file); one hatch that doesn't read is left out alone.
 */
export function readHatchRecords(bytes: Uint8Array): HatchRecord[] {
  const out = wasm.call(48, [bytes]);
  return out === NO_WASM ? readHatchRecordsTs(bytes) : (out as HatchRecord[]);
}

/** readHatchRecords in TypeScript (what the module is checked against). */
export function readHatchRecordsTs(bytes: Uint8Array): HatchRecord[] {
  try {
    return read(bytes);
  } catch {
    return [];
  }
}

/**
 * The names of a .3dm file's hatch patterns in the pattern table's order: a hatch record's pattern index is its place
 * in this list, and the pattern named "Solid" (index 0 in every public file that has one) is a solid fill. rhino3dm
 * (8.35) gives no pattern table, so the names are read here. Empty when the table does not read.
 */
export function readHatchPatternNames(bytes: Uint8Array): string[] {
  return readHatchPatterns(bytes).map((p) => p.name);
}

/**
 * The entries of a .3dm file's hatch pattern table in the table's order, each with its index, name, fill type and
 * lines. A hatch record names its pattern by index (Write3dmReferencedComponentIndex, the entry's own index). An entry
 * whose lines don't read keeps its name (found by scanning, as before) and comes back with null lines. Empty when the
 * table is missing or the file does not read.
 */
export function readHatchPatterns(bytes: Uint8Array): HatchPattern[] {
  // not routed: hatch.rs (rhino.wasm's op 49) gives the same value to the bit (rhinoGeomWasm.check.ts), but on the largest
  // public file it takes 0.7 ms against the TypeScript's under 0.1 (the file's bytes cross into the module for a few records)
  return readHatchPatternsTs(bytes);
}

/** readHatchPatterns in TypeScript (what the module is checked against). */
export function readHatchPatternsTs(bytes: Uint8Array): HatchPattern[] {
  try {
    return readPatterns(bytes);
  } catch {
    return [];
  }
}

function readPatterns(b: Uint8Array): HatchPattern[] {
  if (b.length < 40 || String.fromCharCode(...b.subarray(0, 24)) !== "3D Geometry File Format ") return [];
  const version = parseInt(String.fromCharCode(...b.subarray(24, 32)).trim(), 10);
  if (!Number.isFinite(version)) return [];
  const w = new Walker(b, new DataView(b.buffer, b.byteOffset, b.byteLength), version >= 50);
  for (const table of w.kids(32, b.length)) {
    if (!same(table.code, PATTERN_TABLE)) continue;
    const out: HatchPattern[] = [];
    for (const entry of w.kids(table.start, table.body)) {
      if (entry.code === END_OF_TABLE) break;
      out.push(patternEntry(w, entry, out.length));
    }
    return out;
  }
  return [];
}

/** One pattern table entry: decoded in full, or, when its layout does not read, by its name alone. */
function patternEntry(w: Walker, entry: Chunk, position: number): HatchPattern {
  try {
    const p = patternRecord(w, entry);
    if (p) return p;
  } catch {
    // a pattern that doesn't read keeps its name below
  }
  return { index: position, name: firstName(w.dv, entry.start, entry.body), fillType: -1, lines: null, alwaysModelDistances: null };
}

/**
 * A pattern record: a class wrapper whose data holds the pattern. From archive 60 the data is a 1.0 chunk with the
 * component's attributes (id, index, name), then the fill type, the description and a chunk of lines, each a 1.0
 * chunk (opennurbs_hatch.cpp: ON_HatchPattern::WriteV8, ON_HatchLine::Write). Before 60 the data is a 1.2 record of
 * the same fields with each line written inline (ON_HatchPattern::WriteV5, ON_HatchLine::WriteV5). Null when the
 * record has no class data.
 */
function patternRecord(w: Walker, entry: Chunk): HatchPattern | null {
  const dv = w.dv;
  const cls = [...w.kids(entry.start, entry.body)].find((x) => same(x.code, OPENNURBS_CLASS));
  if (!cls) return null;
  const data = [...w.kids(cls.start, cls.body)].find((x) => same(x.code, CLASS_DATA));
  if (!data) return null;
  if (dv.getUint32(data.start, true) === ANONYMOUS_CHUNK) {
    // archive 60 on: a 1.0 chunk (its version is 8 bytes of two ints), holding the attributes chunk first
    const anon = w.chunk(data.start);
    const attr = w.chunk(anon.start + 8);
    // the attributes come in two layouts: the status bytes of a model attributes chunk (archive 90, and linetypes), or
    // the older chunk of a version, the attribute bits, the id, the index and the name (what archive 80 files hold)
    let index: number;
    let name: string;
    if (same(attr.code, MODEL_ATTRIBUTES)) {
      const named = componentAttributes(w.b, attr.start + 8);
      index = named.index;
      name = named.name;
    } else {
      index = dv.getInt32(attr.start + 8 + 4 + 16, true);
      name = wString(dv, attr.start + 8 + 4 + 16 + 4).s;
    }
    let at = attr.end;
    const fillType = dv.getInt32(at, true);
    at += 4;
    at = wString(dv, at).end;
    const big = w.chunk(at);
    // the lines chunk: a count, then one 1.0 chunk per line
    const lines: HatchPatternLine[] = [];
    if (fillType === 1) {
      for (const l of w.kids(big.start + 4, big.body)) lines.push(lineAt(dv, l.start + 8).line);
    }
    // archive 90 adds the pattern's unit system (one byte) and the flag (a bool, one byte) after the lines chunk; the
    // anonymous chunk's body ends 4 bytes before its end (the CRC), so two bytes between the two are those fields
    const flag = anon.body - big.end === 2 ? dv.getUint8(big.end + 1) === 1 : null;
    return { index, name, fillType, lines: fillType === 1 ? lines : null, alwaysModelDistances: flag };
  }
  // before archive 60: a 1.2 record, with the lines inline, each a version byte then its fields
  let at = data.start + 1;
  const index = dv.getInt32(at, true);
  at += 4;
  const fillType = dv.getInt32(at, true);
  at += 4;
  const name = wString(dv, at);
  at = wString(dv, name.end).end;
  if (fillType !== 1) return { index, name: name.s, fillType, lines: null, alwaysModelDistances: null };
  const count = dv.getInt32(at, true);
  at += 4;
  const lines: HatchPatternLine[] = [];
  for (let i = 0; i < count; i++) {
    // the line's own version byte, then the same fields as the 1.0 chunk
    const got = lineAt(dv, at + 1);
    at = got.end;
    lines.push(got.line);
  }
  return { index, name: name.s, fillType, lines, alwaysModelDistances: null };
}

/** The ON_HatchLine fields from `at` (its angle): angle, base point, offset, then the dash count and the dashes; `end` after them. */
function lineAt(dv: DataView, at: number): { readonly line: HatchPatternLine; readonly end: number } {
  const angle = dv.getFloat64(at, true);
  const base: [number, number] = [dv.getFloat64(at + 8, true), dv.getFloat64(at + 16, true)];
  const offset: [number, number] = [dv.getFloat64(at + 24, true), dv.getFloat64(at + 32, true)];
  const n = dv.getInt32(at + 40, true);
  if (n < 0 || n > MAX_DASHES) throw new Error("a hatch line with too many dashes");
  const dashes: number[] = [];
  for (let i = 0; i < n; i++) dashes.push(dv.getFloat64(at + 44 + 8 * i, true));
  return { line: { angle, base, offset, dashes }, end: at + 44 + 8 * n };
}

/** An ON_wString at `at`: its length in UTF-16 units (the zero included), then the units. */
function wString(dv: DataView, at: number): { s: string; end: number } {
  const n = dv.getInt32(at, true);
  if (n < 0 || n > MAX_NAME) throw new Error("a string of the wrong length");
  let s = "";
  for (let i = 0; i < n - 1; i++) s += String.fromCharCode(dv.getUint16(at + 4 + 2 * i, true));
  return { s, end: at + 4 + 2 * n };
}

/**
 * The first string in a pattern entry that is a length (two to 256: at least one character and the zero) followed by
 * that many UTF-16 code units of printable text ending in a zero: a pattern's name, which openNURBS writes as an
 * ON_wString. "" when none.
 */
function firstName(dv: DataView, start: number, end: number): string {
  for (let at = start; at + 4 <= end; at++) {
    const n = dv.getUint32(at, true);
    if (n < 2 || n > MAX_NAME || at + 4 + 2 * n > end) continue;
    const units: number[] = [];
    for (let i = 0; i < n; i++) units.push(dv.getUint16(at + 4 + 2 * i, true));
    const last = units[n - 1];
    if (last !== 0 || !units.slice(0, n - 1).every((u) => u >= 0x20 && u < 0x7f)) continue;
    return String.fromCharCode(...units.slice(0, n - 1));
  }
  return "";
}

function read(b: Uint8Array): HatchRecord[] {
  if (b.length < 40 || String.fromCharCode(...b.subarray(0, 24)) !== "3D Geometry File Format ") return [];
  const version = parseInt(String.fromCharCode(...b.subarray(24, 32)).trim(), 10);
  if (!Number.isFinite(version)) return [];
  const w = new Walker(b, new DataView(b.buffer, b.byteOffset, b.byteLength), version >= 50);
  const out: HatchRecord[] = [];
  for (const table of w.kids(32, b.length)) {
    if (!same(table.code, OBJECT_TABLE)) continue;
    for (const record of w.kids(table.start, table.body)) {
      if (!same(record.code, OBJECT_RECORD)) continue;
      const parts = [...w.kids(record.start, record.body)];
      const cls = parts.find((x) => same(x.code, OPENNURBS_CLASS));
      if (!cls) continue;
      const sub = [...w.kids(cls.start, cls.body)];
      const id = sub.find((x) => same(x.code, CLASS_UUID));
      const data = sub.find((x) => same(x.code, CLASS_DATA));
      if (!id || !data || w.uuid(id.start) !== HATCH_CLASS) continue;
      try {
        const h = hatch(w, data);
        if (h) out.push(h);
      } catch {
        // one hatch that doesn't read is left out; the rest still come in
      }
    }
  }
  return out;
}

/** The walk over a file's chunks: each chunk's header and body, and the children of a chunk. */
class Walker {
  constructor(
    readonly b: Uint8Array,
    readonly dv: DataView,
    readonly wide: boolean,
  ) {}

  chunk(at: number): Chunk {
    const lengthSize = this.wide ? 8 : 4;
    const code = this.dv.getUint32(at, true);
    const value = this.wide ? Number(this.dv.getBigInt64(at + 4, true)) : this.dv.getInt32(at + 4, true);
    const bare = code === END_OF_TABLE || (code & SHORT) !== 0;
    const start = at + 4 + lengthSize;
    const end = bare ? start : start + value;
    return { code, value, start, end, body: bare ? start : end - ((code & CRC) !== 0 ? 4 : 0) };
  }

  *kids(start: number, end: number): Generator<Chunk> {
    const lengthSize = this.wide ? 8 : 4;
    let at = start;
    while (at + 4 + lengthSize <= end) {
      const c = this.chunk(at);
      if (c.end > end || c.end <= at) return;
      yield c;
      if (c.code === END_OF_TABLE) return;
      at = c.end;
    }
  }

  /** A class's UUID as openNURBS writes it: the first three fields little-endian, then eight bytes as they are. */
  uuid(at: number): string {
    const hex = (n: number, width: number): string => n.toString(16).padStart(width, "0");
    const d1 = this.dv.getUint32(at, true);
    const d2 = this.dv.getUint16(at + 4, true);
    const d3 = this.dv.getUint16(at + 6, true);
    const d4 = [...this.b.subarray(at + 8, at + 16)].map((x) => hex(x, 2)).join("");
    return `${hex(d1, 8)}-${hex(d2, 4)}-${hex(d3, 4)}-${d4.slice(0, 4)}-${d4.slice(4)}`;
  }

  /** A class record written in place at `at` (a whole class chunk with its id and data), and where it ends. */
  classAt(at: number): { id: string; data: Chunk | null; end: number } {
    const c = this.chunk(at);
    if (!same(c.code, OPENNURBS_CLASS)) throw new Error("not a class record");
    const sub = [...this.kids(c.start, c.body)];
    const id = sub.find((x) => same(x.code, CLASS_UUID));
    return { id: id ? this.uuid(id.start) : "", data: sub.find((x) => same(x.code, CLASS_DATA)) ?? null, end: c.end };
  }
}

/** A cursor over a chunk's bytes, little-endian. */
class Cursor {
  constructor(
    readonly dv: DataView,
    public at: number,
  ) {}
  byte(): number {
    return this.dv.getUint8(this.at++);
  }
  i32(): number {
    const v = this.dv.getInt32(this.at, true);
    this.at += 4;
    return v;
  }
  f64(): number {
    const v = this.dv.getFloat64(this.at, true);
    this.at += 8;
    return v;
  }
  doubles(n: number): number[] {
    const out: number[] = [];
    for (let i = 0; i < n; i++) out.push(this.f64());
    return out;
  }
}

/** The ON_Hatch record in a class's data: its plane, pattern scale and rotation, pattern index and loops. */
function hatch(w: Walker, data: Chunk): HatchRecord | null {
  const c = new Cursor(w.dv, data.start);
  const ver = c.byte();
  if (ver >> 4 !== 1) return null;
  // the minor version: 2 from archive 60 on, which adds the base point after the loops
  const minor = ver & 0x0f;
  // ON_Plane: origin, x, y, z axes (3 doubles each), then the plane equation (4 doubles)
  const plane = c.doubles(16);
  const scale = c.f64();
  const rotation = c.f64();
  const pattern = c.i32();
  const count = c.i32();
  if (count < 0 || count > MAX_LOOPS) return null;
  const loops: HatchLoop[] = [];
  let skipped = 0;
  const origin: [number, number, number] = [plane[0], plane[1], plane[2]];
  for (let i = 0; i < count; i++) {
    if (c.byte() >> 4 !== 1) return null;
    const type = c.i32();
    if (type !== 0 && type !== 1) return null;
    const cls = w.classAt(c.at);
    c.at = cls.end;
    const local = cls.data ? curve(w, cls.id, cls.data) : null;
    if (!local) {
      skipped++;
      continue;
    }
    // laid flat as the annotations are (rhinoAnnotation.ts): the loop's own (u, v) from the plane origin, in plan
    loops.push({ outer: type === 0, points: local.map((p) => [origin[0] + p[0], origin[1] + p[1]] as const) });
  }
  // the base point (ON_Hatch::BasePoint2d) comes after the loops, from minor version 2
  const basePoint: [number, number] = minor >= 2 ? [c.f64(), c.f64()] : [0, 0];
  return { origin, pattern, scale, rotation, basePoint, skippedLoops: skipped, loops };
}

/** A 2D curve's points in the hatch plane's own coordinates, sampled; null for a class this does not read. */
function curve(w: Walker, id: string, data: Chunk): [number, number][] | null {
  const c = new Cursor(w.dv, data.start);
  if (id === POLYLINE_CLASS) {
    // ON_PolylineCurve 1.0: points (3 doubles each), parameters (doubles), dimension (int)
    if (c.byte() >> 4 !== 1) return null;
    const n = c.i32();
    const pts: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const p = c.doubles(3);
      pts.push([p[0], p[1]]);
    }
    return pts;
  }
  if (id === LINE_CLASS) {
    // ON_LineCurve 1.0: from and to (3 doubles each), domain (2 doubles), dimension (int)
    if (c.byte() >> 4 !== 1) return null;
    const from = c.doubles(3);
    const to = c.doubles(3);
    return [
      [from[0], from[1]],
      [to[0], to[1]],
    ];
  }
  if (id === ARC_CLASS) {
    // ON_ArcCurve 1.0: the arc's plane (16 doubles), radius, angle interval (2), then domain and dimension
    if (c.byte() >> 4 !== 1) return null;
    const plane = c.doubles(16);
    const radius = c.f64();
    const a0 = c.f64();
    const a1 = c.f64();
    const sweep = a1 - a0;
    const n = Math.max(2, Math.ceil(Math.abs(sweep) / ARC_STEP));
    // a sweep of thousands of radians is a damaged record: left out, as an unreadable class is (the module does the same)
    if (n > MAX_ARC_SAMPLES) return null;
    const pts: [number, number][] = [];
    for (let i = 0; i <= n; i++) {
      const a = a0 + (sweep * i) / n;
      const cs = Math.cos(a) * radius;
      const sn = Math.sin(a) * radius;
      // the arc's own x and y axes are at plane[3..5] and plane[6..8]
      pts.push([plane[0] + cs * plane[3] + sn * plane[6], plane[1] + cs * plane[4] + sn * plane[7]]);
    }
    return pts;
  }
  if (NURBS_CLASSES.has(id)) return nurbs(c);
  return null;
}

/**
 * A NURBS curve in the plane (dimension 2): order, control points (homogeneous when rational), and knots as openNURBS
 * keeps them (without the first and last). Sampled by de Boor's algorithm at every knot and between knots; a degree 1
 * curve is its control polygon, so its knots are its corners and it is exact.
 */
function nurbs(c: Cursor): [number, number][] | null {
  if (c.byte() >> 4 !== 1) return null;
  const dim = c.i32();
  const rat = c.i32();
  const order = c.i32();
  const cvCount = c.i32();
  c.i32(); // reserved
  c.i32(); // reserved
  c.doubles(6); // the bounding box
  if (dim !== 2 || (rat !== 0 && rat !== 1) || order < 2 || cvCount < order || cvCount > MAX_LOOPS) return null;
  const knotCount = c.i32();
  if (knotCount !== order + cvCount - 2) return null;
  const inner = c.doubles(knotCount);
  if (c.i32() !== cvCount) return null;
  const size = dim + rat;
  const cvs: number[][] = [];
  for (let i = 0; i < cvCount; i++) cvs.push(c.doubles(size));
  const t = [inner[0], ...inner, inner[inner.length - 1]];
  const p = order - 1;
  const n = cvCount - 1;
  const steps = p >= 2 ? 4 : 1;
  const distinct = [...new Set(t.slice(p, n + 2))].sort((a, b) => a - b);
  const samples: number[] = [];
  for (let i = 0; i + 1 < distinct.length; i++) {
    for (let j = 0; j < steps; j++) samples.push(distinct[i] + ((distinct[i + 1] - distinct[i]) * j) / steps);
  }
  samples.push(distinct[distinct.length - 1]);
  const out: [number, number][] = [];
  for (const u of samples) {
    let k = p;
    while (k < n && t[k + 1] <= u) k++;
    // de Boor on the homogeneous control points of the span
    const d: number[][] = [];
    for (let j = 0; j <= p; j++) d.push(cvs[j + k - p].slice());
    for (let r = 1; r <= p; r++) {
      for (let j = p; j >= r; j--) {
        const i = j + k - p;
        const den = t[i + p + 1 - r] - t[i];
        const a = den === 0 ? 0 : (u - t[i]) / den;
        d[j] = d[j].map((v, m) => (1 - a) * d[j - 1][m] + a * v);
      }
    }
    const q = d[p];
    const w = rat ? q[dim] : 1;
    out.push([q[0] / w, q[1] / w]);
  }
  return out;
}

/** A family whose lines would be closer than this many to a hatch's width is too fine to draw (left out and counted). */
const MAX_FAMILY_LINES = 20000;

/**
 * A hatch's pattern lines cut to its loops (even-odd, so a hole stays open), as strokes in plan in the file's units.
 * Each family is placed the way Rhino draws it (ON_Hatch): its angle is turned by the hatch's rotation; its base point
 * and its offset are scaled by the hatch's pattern scale and turned by the rotation, and the offset is turned with
 * the family's own angle first, since it is in the line's frame (x along the line, y across it); its dashes are scaled;
 * and it starts from the hatch's base point (origin + basePoint). The cutting is patternStrokes (dxf.ts). A family
 * whose lines would be more than MAX_FAMILY_LINES across the hatch is left out, counted in `tooFine`.
 */
export function hatchStrokes(
  rec: HatchRecord,
  lines: readonly HatchPatternLine[],
): { segments: [Pt, Pt][]; tooFine: number } {
  // one call per hatch (rhino.wasm's op 50): the whole cutting runs in the module
  const out = wasm.call(50, [rec, lines]);
  return out === NO_WASM ? hatchStrokesTs(rec, lines) : (out as { segments: [Pt, Pt][]; tooFine: number });
}

/** hatchStrokes in TypeScript (what the module is checked against). */
export function hatchStrokesTs(
  rec: HatchRecord,
  lines: readonly HatchPatternLine[],
): { segments: [Pt, Pt][]; tooFine: number } {
  const rings = rec.loops.map((l) => l.points.map((p) => ({ x: p[0], y: p[1] })));
  let lo = { x: Infinity, y: Infinity };
  let hi = { x: -Infinity, y: -Infinity };
  for (const r of rings) {
    for (const p of r) {
      lo = { x: Math.min(lo.x, p.x), y: Math.min(lo.y, p.y) };
      hi = { x: Math.max(hi.x, p.x), y: Math.max(hi.y, p.y) };
    }
  }
  const across = Math.hypot(hi.x - lo.x, hi.y - lo.y);
  const S = rec.scale;
  const R = rec.rotation;
  const turn = (x: number, y: number, by: number): { x: number; y: number } => ({
    x: S * (Math.cos(by) * x - Math.sin(by) * y),
    y: S * (Math.sin(by) * x + Math.cos(by) * y),
  });
  const anchor = { x: rec.origin[0] + rec.basePoint[0], y: rec.origin[1] + rec.basePoint[1] };
  const families: PatternLine[] = [];
  let tooFine = 0;
  for (const line of lines) {
    const angle = line.angle + R;
    const step = Math.abs(S * line.offset[1]);
    if (step > 0 && across / step > MAX_FAMILY_LINES) {
      tooFine++;
      continue;
    }
    const base = turn(line.base[0], line.base[1], R);
    const offset = turn(line.offset[0], line.offset[1], angle);
    families.push({
      angle: (angle * 180) / Math.PI,
      base: { x: anchor.x + base.x, y: anchor.y + base.y },
      offset,
      dashes: line.dashes.map((d) => d * S),
    });
  }
  const segments = patternStrokes(rings, families) ?? [];
  return { segments, tooFine };
}
