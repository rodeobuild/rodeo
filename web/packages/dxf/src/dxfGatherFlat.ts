// The DxfGather's objects as flat rows for dxf.wasm's operation 151 (vwx's dxf_write/write_flat.rs reads them). Each
// layer's objects, and each symbol definition's, go as one block: a Float64Array row per object (its scalars, its flags,
// the attributes the writer reads, its shape's scalars), one Float64Array of point pairs (the shape's points, then a
// rounded rectangle's corners), one of vertex rows (a polyline's vertices: x, y, radius, kind), one string table (ids,
// kinds, class and parent names, text, vertex kinds) and a generic `rest` for an object a row can't say exactly, as the
// Value form (the writer reads it through Shape::from_value and obj_of, so the answer is the same either way).
//
// The rule is exactness: a row is written only when every field the module reads has the type it reads (a number where it
// reads a number, an object with numeric x and y where it reads a point, a string where it reads a string, absent or null
// where it reads None). Anything else goes whole. The wire keeps only what the writer reads: not an object's type name,
// layer, class index, name, byClass, turned, worksheet, clip, inClasses or bounds, nor the attributes it never reads
// (penBack, penOpacity). The row slots are read by write_flat.rs; keep the two in step.

import type { ObjectInfo } from "@rodeo.build/vwx/types";
import type { DxfGather } from "./dxfGather.ts";

/** Floats a row takes. */
export const FLAT_W = 46;

// the flags (slot 1): each is one bit, written as a power of two so the sum stays exact
export const FL_WIRE = 1; // wireframe (truthy)
export const FL_ATTRS = 2; // attrs present (its seven numbers in slots 10 to 16)
export const FL_SHAPE = 4; // a shape present
export const FL_PARENT = 8; // parentId present (slot 4)
export const FL_SYMBOL = 16; // symbol present (slot 6)
export const FL_INSERT = 32; // insertion present (slots 7, 8)
export const FL_PATSCALE = 64; // patternScale present (slot 9)
export const FL_BBOX = 128; // the shape's bbox present (slots 20 to 23)
export const FL_CLOSED = 256; // the shape's closed (truthy)
export const FL_POINTS = 512; // the shape's points present (slots 18, 19)
export const FL_CENTER = 1024; // the arc's centre present (slots 24, 25)
export const FL_RX = 2048; // rx present (slot 26)
export const FL_RY = 4096; // ry present (slot 27)
export const FL_START = 8192; // startAngle present (slot 28)
export const FL_SWEEP = 16384; // sweepAngle present (slot 29)
export const FL_TEXT = 32768; // the text's string present (slot 30)
export const FL_ANCHOR = 65536; // the text's anchor present (slots 31, 32)
export const FL_TSIZE = 131072; // textSize present (slot 33)
export const FL_TANG = 262144; // textAngle present (slot 34)
export const FL_HALIGN = 524288; // hAlign present (slot 35)
export const FL_VALIGN = 1048576; // vAlign present (slot 36)
export const FL_FONT = 2097152; // fontIndex present (slot 37)
export const FL_TSTYLE = 4194304; // textStyle present (slot 38)
export const FL_BOLD = 8388608; // bold present (its value in FL_BOLD_ON)
export const FL_BOLD_ON = 16777216;
export const FL_ITALIC = 33554432;
export const FL_ITALIC_ON = 67108864;
export const FL_UNDERLINE = 134217728;
export const FL_UNDERLINE_ON = 268435456;
export const FL_VERTS = 536870912; // vertices present (slots 39, 40)
export const FL_ROUND = 1073741824; // roundRect present (slots 41 to 45)

/** The slots of a row (read by write_flat.rs). */
export const S = {
  type: 0,
  flags: 1,
  id: 2,
  kind: 3,
  parent: 4,
  className: 5,
  symbol: 6,
  insX: 7,
  insY: 8,
  patternScale: 9,
  lineStyle: 10,
  lineWeight: 11,
  penFore: 12,
  fillBack: 13,
  fillFore: 14,
  fillPattern: 15,
  fillOpacity: 16,
  shapeKind: 17,
  pointsAt: 18,
  pointsN: 19,
  bx0: 20,
  by0: 21,
  bx1: 22,
  by1: 23,
  cx: 24,
  cy: 25,
  rx: 26,
  ry: 27,
  startAngle: 28,
  sweepAngle: 29,
  text: 30,
  ax: 31,
  ay: 32,
  textSize: 33,
  textAngle: 34,
  hAlign: 35,
  vAlign: 36,
  font: 37,
  textStyle: 38,
  vertsAt: 39,
  vertsN: 40,
  roundAt: 41,
  roundN: 42,
  roundRx: 43,
  roundRy: 44,
} as const;

/** One block of a layer's or a definition's objects. */
export interface FlatBlock {
  rows: Float64Array;
  pts: Float64Array;
  verts: Float64Array;
  strs: string[];
  /** [index in the list, the object whole] for each object a row can't say */
  rest: [number, ObjectInfo][];
}

/** Whether `p` reads as a Pt in the module: an object whose x and y are numbers. */
const isPt = (p: unknown): p is { x: number; y: number } => {
  if (typeof p !== "object" || p === null) return false;
  const q = p as { x?: unknown; y?: unknown };
  return typeof q.x === "number" && typeof q.y === "number";
};
const absent = (v: unknown): boolean => v === undefined || v === null;
const ATTR_KEYS = ["lineStyle", "lineWeight", "penFore", "fillBack", "fillFore", "fillPattern", "fillOpacity"] as const;
// the shape's numeric fields the writer reads, checked and written (made once: a list built per object was most of the flatten's time)
const SHAPE_NUMBER_KEYS = ["rx", "ry", "startAngle", "sweepAngle", "textSize", "textAngle", "hAlign", "vAlign", "fontIndex", "textStyle"] as const;
const SHAPE_BOOL_KEYS = ["bold", "italic", "underline"] as const;
const SHAPE_NUMBERS: [number, number, string][] = [
  [FL_RX, S.rx, "rx"],
  [FL_RY, S.ry, "ry"],
  [FL_START, S.startAngle, "startAngle"],
  [FL_SWEEP, S.sweepAngle, "sweepAngle"],
  [FL_TSIZE, S.textSize, "textSize"],
  [FL_TANG, S.textAngle, "textAngle"],
  [FL_HALIGN, S.hAlign, "hAlign"],
  [FL_VALIGN, S.vAlign, "vAlign"],
  [FL_FONT, S.font, "fontIndex"],
  [FL_TSTYLE, S.textStyle, "textStyle"],
];

/** The writer of one block: the rows, the arrays grow as objects are written (plain loops, no closures per object). */
class Block {
  rows: Float64Array;
  pts: number[] = [];
  verts: number[] = [];
  strs: string[] = [];
  rest: [number, ObjectInfo][] = [];
  private index = new Map<string, number>();

  constructor(n: number) {
    this.rows = new Float64Array(n * FLAT_W);
  }

  /** A string as the next entry of the table (for a string that is unique to its object). */
  push(s: string): number {
    this.strs.push(s);
    return this.strs.length - 1;
  }

  intern(s: string): number {
    let i = this.index.get(s);
    if (i === undefined) {
      i = this.strs.length;
      this.strs.push(s);
      this.index.set(s, i);
    }
    return i;
  }

  finish(): FlatBlock {
    return { rows: this.rows, pts: Float64Array.from(this.pts), verts: Float64Array.from(this.verts), strs: this.strs, rest: this.rest };
  }
}

/**
 * One object's row at `o` (a row's first slot), or false when it can't be one (then nothing of it was written, and the
 * caller sends it whole). The checks follow write_flat.rs's reads one for one.
 */
function rowOf(b: Block, o: number, ob: ObjectInfo): boolean {
  const r = b.rows;
  const at = (k: number): number => o + k;
  const f = ob as unknown as Record<string, unknown>;
  if (typeof f.id !== "string" || typeof f.kind !== "string" || typeof f.className !== "string" || typeof f.type !== "number") return false;
  const parent = f.parentId;
  if (!absent(parent) && typeof parent !== "string") return false;
  const symbol = f.symbol;
  if (!absent(symbol) && typeof symbol !== "number") return false;
  const insertion = f.insertion;
  if (!absent(insertion) && !isPt(insertion)) return false;
  const patternScale = f.patternScale;
  if (!absent(patternScale) && typeof patternScale !== "number") return false;
  if (!absent(f.fillMap)) return false;
  const attrs = f.attrs;
  if (!absent(attrs)) {
    if (typeof attrs !== "object") return false;
    for (const k of ATTR_KEYS) {
      const x = (attrs as Record<string, unknown>)[k];
      if (!(x === undefined || typeof x === "number")) return false;
    }
  }
  const shape = f.shape as Record<string, unknown> | null | undefined;
  if (shape !== null && shape !== undefined) {
    if (typeof shape !== "object" || typeof shape.kind !== "string") return false;
    if (!absent(shape.lines) || !absent(shape.hidden) || !absent(shape.image) || !absent(shape.imageMime) || !absent(shape.heldImage) || !absent(shape.light)) return false;
    if (shape.points !== undefined && !(Array.isArray(shape.points) && shape.points.every(isPt))) return false;
    if (!absent(shape.bbox) && !(typeof shape.bbox === "object" && typeof (shape.bbox as Record<string, unknown>).x0 === "number" && typeof (shape.bbox as Record<string, unknown>).y0 === "number" && typeof (shape.bbox as Record<string, unknown>).x1 === "number" && typeof (shape.bbox as Record<string, unknown>).y1 === "number")) return false;
    if (!absent(shape.vertices) && !(Array.isArray(shape.vertices) && shape.vertices.every(vertexOk))) return false;
    if (!absent(shape.center) && !isPt(shape.center)) return false;
    if (!absent(shape.anchor) && !isPt(shape.anchor)) return false;
    for (const k of SHAPE_NUMBER_KEYS) {
      const x = shape[k];
      if (!absent(x) && typeof x !== "number") return false;
    }
    if (!absent(shape.text) && typeof shape.text !== "string") return false;
    for (const k of SHAPE_BOOL_KEYS) {
      const x = shape[k];
      if (!absent(x) && typeof x !== "boolean") return false;
    }
    if (!absent(shape.roundRect) && !roundOk(shape.roundRect)) return false;
  }

  // every check passed: write the row
  let flags = 0;
  r[at(S.type)] = f.type;
  if (f.wireframe) flags += FL_WIRE;
  // an id is unique to its object, so it goes into the table as it is (no lookup)
  r[at(S.id)] = b.push(f.id);
  r[at(S.kind)] = b.intern(f.kind);
  r[at(S.className)] = b.intern(f.className);
  if (typeof parent === "string") {
    flags += FL_PARENT;
    r[at(S.parent)] = b.intern(parent);
  }
  if (typeof symbol === "number") {
    flags += FL_SYMBOL;
    r[at(S.symbol)] = symbol;
  }
  if (isPt(insertion)) {
    flags += FL_INSERT;
    r[at(S.insX)] = insertion.x;
    r[at(S.insY)] = insertion.y;
  }
  if (typeof patternScale === "number") {
    flags += FL_PATSCALE;
    r[at(S.patternScale)] = patternScale;
  }
  if (!absent(attrs)) {
    flags += FL_ATTRS;
    for (let j = 0; j < ATTR_KEYS.length; j++) {
      const x = (attrs as Record<string, unknown>)[ATTR_KEYS[j]!];
      r[at(S.lineStyle + j)] = x === undefined ? Number.NaN : (x as number);
    }
  }
  if (shape !== null && shape !== undefined) {
    const sh = shape as Record<string, unknown>;
    flags += FL_SHAPE;
    r[at(S.shapeKind)] = b.intern(sh.kind as string);
    if (sh.points !== undefined) {
      const ps = sh.points as { x: number; y: number }[];
      flags += FL_POINTS;
      r[at(S.pointsAt)] = b.pts.length / 2;
      r[at(S.pointsN)] = ps.length;
      for (const p of ps) b.pts.push(p.x, p.y);
    }
    if (sh.closed) flags += FL_CLOSED;
    if (!absent(sh.bbox)) {
      const bb = sh.bbox as { x0: number; y0: number; x1: number; y1: number };
      flags += FL_BBOX;
      r[at(S.bx0)] = bb.x0;
      r[at(S.by0)] = bb.y0;
      r[at(S.bx1)] = bb.x1;
      r[at(S.by1)] = bb.y1;
    }
    if (!absent(sh.vertices)) {
      const vs = sh.vertices as { p: { x: number; y: number }; kind?: unknown; radius?: unknown }[];
      flags += FL_VERTS;
      r[at(S.vertsAt)] = b.verts.length / 4;
      r[at(S.vertsN)] = vs.length;
      for (const v of vs) {
        b.verts.push(v.p.x, v.p.y, v.radius === undefined ? Number.NaN : v.radius === null ? 0 : (v.radius as number), absent(v.kind) ? -1 : b.intern(v.kind as string));
      }
    }
    if (!absent(sh.center)) {
      flags += FL_CENTER;
      r[at(S.cx)] = (sh.center as { x: number }).x;
      r[at(S.cy)] = (sh.center as { y: number }).y;
    }
    for (const [bit, slot, key] of SHAPE_NUMBERS) {
      const x = sh[key];
      if (typeof x === "number") {
        flags += bit;
        r[at(slot)] = x;
      }
    }
    if (typeof sh.text === "string") {
      flags += FL_TEXT;
      r[at(S.text)] = b.intern(sh.text);
    }
    if (!absent(sh.anchor)) {
      flags += FL_ANCHOR;
      r[at(S.ax)] = (sh.anchor as { x: number }).x;
      r[at(S.ay)] = (sh.anchor as { y: number }).y;
    }
    if (typeof sh.bold === "boolean") flags += FL_BOLD + (sh.bold ? FL_BOLD_ON : 0);
    if (typeof sh.italic === "boolean") flags += FL_ITALIC + (sh.italic ? FL_ITALIC_ON : 0);
    if (typeof sh.underline === "boolean") flags += FL_UNDERLINE + (sh.underline ? FL_UNDERLINE_ON : 0);
    if (!absent(sh.roundRect)) {
      const rr = sh.roundRect as { corners: { x: number; y: number }[]; rx: number; ry: number };
      flags += FL_ROUND;
      r[at(S.roundAt)] = b.pts.length / 2;
      r[at(S.roundN)] = rr.corners.length;
      for (const c of rr.corners) b.pts.push(c.x, c.y);
      r[at(S.roundRx)] = rr.rx;
      r[at(S.roundRy)] = rr.ry;
    }
  }
  r[at(S.flags)] = flags;
  return true;
}

/** A vertex as write_flat.rs reads it: its point an object with numeric x and y, a kind a string or absent, a radius a number or absent. */
function vertexOk(v: unknown): boolean {
  if (typeof v !== "object" || v === null) return false;
  const q = v as { p?: unknown; kind?: unknown; radius?: unknown };
  return isPt(q.p) && (absent(q.kind) || typeof q.kind === "string") && (q.radius === undefined || typeof q.radius === "number" || q.radius === null);
}

/** A rounded rectangle as write_flat.rs reads it: corners that are points, and numeric rx and ry. */
function roundOk(r: unknown): boolean {
  if (typeof r !== "object" || r === null) return false;
  const q = r as { corners?: unknown; rx?: unknown; ry?: unknown };
  return Array.isArray(q.corners) && q.corners.every(isPt) && typeof q.rx === "number" && typeof q.ry === "number";
}

/** The objects of one list as a block (see the header): a row each, or the object whole in `rest`. */
export function flatBlock(list: ObjectInfo[]): FlatBlock {
  const b = new Block(list.length);
  for (let i = 0; i < list.length; i++) {
    // a row is only written once every check has passed (rowOf), so a rest object leaves nothing behind; its flags are -1
    if (!rowOf(b, i * FLAT_W, list[i])) {
      b.rows[i * FLAT_W + S.flags] = -1;
      b.rest.push([i, list[i]]);
    }
  }
  return b.finish();
}

/**
 * The gather as dxf.wasm's operation 151 takes it: the same gather with each layer's and each definition's objects as
 * flat blocks (`flat`), the rest as dxfGather.ts makes it. The writer's answers are the same as for the gather itself.
 */
export function flatDxfGather(g: DxfGather): Omit<DxfGather, "objects" | "symbols"> & {
  objects: { layer: string; flat: FlatBlock }[];
  symbols: { index: number; shapes: number; flat: FlatBlock }[];
} {
  return {
    ...g,
    objects: g.objects.map((o) => ({ layer: o.layer, flat: flatBlock(o.list) })),
    symbols: g.symbols.map((s) => ({ index: s.index, shapes: s.shapes, flat: flatBlock(s.objects) })),
  };
}
