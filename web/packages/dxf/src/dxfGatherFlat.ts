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
// layer, class index, name, byClass, turned, worksheet, clip, inClasses or bounds, nor the attribute it never reads
// (penBack). The row slots are read by write_flat.rs; keep the two in step.
//
// The cost (2026-12-18, opt-dxf-gather-rust): each field is read once, by its name, in straight-line code (the checks
// first, then the writes in the same order, so the string table is the same as before); the points and vertices go into
// growing Float64Arrays rather than JavaScript arrays of numbers, which are copied out once at the end.

import type { ObjectInfo, ResourceInfo } from "@rodeo.build/vwx/types";
import type { DxfGather } from "./dxfGather.ts";

/** Floats a row takes. */
export const FLAT_W = 46;

// the flags (slot 1): each is one bit, written as a power of two so the sum stays exact
export const FL_WIRE = 1; // wireframe (truthy)
export const FL_ATTRS = 2; // attrs present (its eight numbers in slots 10 to 16 and 45)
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
export const FL_ROUND = 1073741824; // roundRect present (slots 41 to 44)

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
  penOpacity: 45,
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

/** The fields of an object a row reads, by name (its other fields are not the writer's). */
interface RowObject {
  id?: unknown;
  kind?: unknown;
  className?: unknown;
  type?: unknown;
  wireframe?: unknown;
  parentId?: unknown;
  symbol?: unknown;
  insertion?: unknown;
  patternScale?: unknown;
  fillMap?: unknown;
  attrs?: unknown;
  shape?: unknown;
}
/** The attributes a row reads. */
interface RowAttrs {
  lineStyle?: unknown;
  lineWeight?: unknown;
  penFore?: unknown;
  fillBack?: unknown;
  fillFore?: unknown;
  fillPattern?: unknown;
  fillOpacity?: unknown;
  penOpacity?: unknown;
}
/** The fields of a shape a row reads. */
interface RowShape {
  kind?: unknown;
  lines?: unknown;
  hidden?: unknown;
  image?: unknown;
  imageMime?: unknown;
  heldImage?: unknown;
  light?: unknown;
  points?: unknown;
  closed?: unknown;
  bbox?: unknown;
  vertices?: unknown;
  center?: unknown;
  anchor?: unknown;
  rx?: unknown;
  ry?: unknown;
  startAngle?: unknown;
  sweepAngle?: unknown;
  textSize?: unknown;
  textAngle?: unknown;
  hAlign?: unknown;
  vAlign?: unknown;
  fontIndex?: unknown;
  textStyle?: unknown;
  text?: unknown;
  bold?: unknown;
  italic?: unknown;
  underline?: unknown;
  roundRect?: unknown;
}

/** Whether `p` reads as a Pt in the module: an object whose x and y are numbers. */
const isPt = (p: unknown): p is { x: number; y: number } => {
  if (typeof p !== "object" || p === null) return false;
  const q = p as { x?: unknown; y?: unknown };
  return typeof q.x === "number" && typeof q.y === "number";
};
const absent = (v: unknown): boolean => v === undefined || v === null;

/** A growing array of floats: points and vertices are pushed as numbers, and copied out once, exact in length. */
class Floats {
  a: Float64Array;
  n = 0;

  constructor(cap: number) {
    this.a = new Float64Array(cap);
  }

  private grow(need: number): void {
    let c = Math.max(64, this.a.length * 2);
    while (c < need) c *= 2;
    const b = new Float64Array(c);
    b.set(this.a.subarray(0, this.n));
    this.a = b;
  }

  push2(x: number, y: number): void {
    if (this.n + 2 > this.a.length) this.grow(this.n + 2);
    this.a[this.n++] = x;
    this.a[this.n++] = y;
  }

  push4(x: number, y: number, z: number, w: number): void {
    if (this.n + 4 > this.a.length) this.grow(this.n + 4);
    this.a[this.n++] = x;
    this.a[this.n++] = y;
    this.a[this.n++] = z;
    this.a[this.n++] = w;
  }

  done(): Float64Array {
    return this.a.slice(0, this.n);
  }
}

/** The writer of one block: the rows, and the tables as they are filled (plain code, no closures per object). */
class Block {
  readonly rows: Float64Array;
  readonly pts: Floats;
  readonly verts: Floats;
  readonly strs: string[] = [];
  readonly rest: [number, ObjectInfo][] = [];
  private readonly index = new Map<string, number>();

  constructor(n: number) {
    this.rows = new Float64Array(n * FLAT_W);
    this.pts = new Floats(Math.max(64, n * 4));
    this.verts = new Floats(Math.max(64, n * 4));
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
    return { rows: this.rows, pts: this.pts.done(), verts: this.verts.done(), strs: this.strs, rest: this.rest };
  }
}

/** The attributes as write_flat.rs reads them: each of the eight a number or absent (a null is refused). */
function attrsOk(a: RowAttrs): boolean {
  return (a.lineStyle === undefined || typeof a.lineStyle === "number") && (a.lineWeight === undefined || typeof a.lineWeight === "number") && (a.penFore === undefined || typeof a.penFore === "number") && (a.fillBack === undefined || typeof a.fillBack === "number") && (a.fillFore === undefined || typeof a.fillFore === "number") && (a.fillPattern === undefined || typeof a.fillPattern === "number") && (a.fillOpacity === undefined || typeof a.fillOpacity === "number") && (a.penOpacity === undefined || typeof a.penOpacity === "number");
}

/** A shape as write_flat.rs reads it (its checks; the shape is present, not null). */
function shapeOk(sh: RowShape): boolean {
  if (typeof sh !== "object" || typeof sh.kind !== "string") return false;
  if (!absent(sh.lines) || !absent(sh.hidden) || !absent(sh.image) || !absent(sh.imageMime) || !absent(sh.heldImage) || !absent(sh.light)) return false;
  if (sh.points !== undefined && !(Array.isArray(sh.points) && sh.points.every(isPt))) return false;
  const bb = sh.bbox as { x0?: unknown; y0?: unknown; x1?: unknown; y1?: unknown } | null | undefined;
  if (!absent(bb) && !(typeof bb === "object" && typeof bb!.x0 === "number" && typeof bb!.y0 === "number" && typeof bb!.x1 === "number" && typeof bb!.y1 === "number")) return false;
  if (!absent(sh.vertices) && !(Array.isArray(sh.vertices) && sh.vertices.every(vertexOk))) return false;
  if (!absent(sh.center) && !isPt(sh.center)) return false;
  if (!absent(sh.anchor) && !isPt(sh.anchor)) return false;
  if (!absent(sh.rx) && typeof sh.rx !== "number") return false;
  if (!absent(sh.ry) && typeof sh.ry !== "number") return false;
  if (!absent(sh.startAngle) && typeof sh.startAngle !== "number") return false;
  if (!absent(sh.sweepAngle) && typeof sh.sweepAngle !== "number") return false;
  if (!absent(sh.textSize) && typeof sh.textSize !== "number") return false;
  if (!absent(sh.textAngle) && typeof sh.textAngle !== "number") return false;
  if (!absent(sh.hAlign) && typeof sh.hAlign !== "number") return false;
  if (!absent(sh.vAlign) && typeof sh.vAlign !== "number") return false;
  if (!absent(sh.fontIndex) && typeof sh.fontIndex !== "number") return false;
  if (!absent(sh.textStyle) && typeof sh.textStyle !== "number") return false;
  if (!absent(sh.text) && typeof sh.text !== "string") return false;
  if (!absent(sh.bold) && typeof sh.bold !== "boolean") return false;
  if (!absent(sh.italic) && typeof sh.italic !== "boolean") return false;
  if (!absent(sh.underline) && typeof sh.underline !== "boolean") return false;
  if (!absent(sh.roundRect) && !roundOk(sh.roundRect)) return false;
  return true;
}

/**
 * One object's row at `o` (a row's first slot), or false when it can't be one (then nothing of it was written, and the
 * caller sends it whole). The checks follow write_flat.rs's reads one for one.
 */
function rowOf(b: Block, o: number, ob: ObjectInfo): boolean {
  const f = ob as unknown as RowObject;
  const id = f.id;
  const kind = f.kind;
  const className = f.className;
  const type = f.type;
  if (typeof id !== "string" || typeof kind !== "string" || typeof className !== "string" || typeof type !== "number") return false;
  const parent = f.parentId;
  if (!absent(parent) && typeof parent !== "string") return false;
  const symbol = f.symbol;
  if (!absent(symbol) && typeof symbol !== "number") return false;
  const insertion = f.insertion;
  if (!absent(insertion) && !isPt(insertion)) return false;
  const patternScale = f.patternScale;
  if (!absent(patternScale) && typeof patternScale !== "number") return false;
  if (!absent(f.fillMap)) return false;
  const attrs = f.attrs as RowAttrs | null | undefined;
  if (!absent(attrs)) {
    if (typeof attrs !== "object" || !attrsOk(attrs!)) return false;
  }
  const shape = f.shape as RowShape | null | undefined;
  if (shape !== null && shape !== undefined && !shapeOk(shape)) return false;

  // every check passed: write the row, in the order the string table has always been filled in
  const r = b.rows;
  let flags = 0;
  r[o + S.type] = type;
  if (f.wireframe) flags += FL_WIRE;
  // an id is unique to its object, so it goes into the table as it is (no lookup)
  r[o + S.id] = b.push(id);
  r[o + S.kind] = b.intern(kind);
  r[o + S.className] = b.intern(className);
  if (typeof parent === "string") {
    flags += FL_PARENT;
    r[o + S.parent] = b.intern(parent);
  }
  if (typeof symbol === "number") {
    flags += FL_SYMBOL;
    r[o + S.symbol] = symbol;
  }
  if (isPt(insertion)) {
    flags += FL_INSERT;
    r[o + S.insX] = insertion.x;
    r[o + S.insY] = insertion.y;
  }
  if (typeof patternScale === "number") {
    flags += FL_PATSCALE;
    r[o + S.patternScale] = patternScale;
  }
  if (!absent(attrs)) {
    const a = attrs as RowAttrs;
    flags += FL_ATTRS;
    r[o + S.lineStyle] = a.lineStyle === undefined ? Number.NaN : (a.lineStyle as number);
    r[o + S.lineWeight] = a.lineWeight === undefined ? Number.NaN : (a.lineWeight as number);
    r[o + S.penFore] = a.penFore === undefined ? Number.NaN : (a.penFore as number);
    r[o + S.fillBack] = a.fillBack === undefined ? Number.NaN : (a.fillBack as number);
    r[o + S.fillFore] = a.fillFore === undefined ? Number.NaN : (a.fillFore as number);
    r[o + S.fillPattern] = a.fillPattern === undefined ? Number.NaN : (a.fillPattern as number);
    r[o + S.fillOpacity] = a.fillOpacity === undefined ? Number.NaN : (a.fillOpacity as number);
    r[o + S.penOpacity] = a.penOpacity === undefined ? Number.NaN : (a.penOpacity as number);
  }
  if (shape !== null && shape !== undefined) {
    const sh = shape as RowShape;
    flags += FL_SHAPE;
    r[o + S.shapeKind] = b.intern(sh.kind as string);
    if (sh.points !== undefined) {
      const ps = sh.points as { x: number; y: number }[];
      flags += FL_POINTS;
      r[o + S.pointsAt] = b.pts.n / 2;
      r[o + S.pointsN] = ps.length;
      for (let i = 0; i < ps.length; i++) b.pts.push2(ps[i]!.x, ps[i]!.y);
    }
    if (sh.closed) flags += FL_CLOSED;
    if (!absent(sh.bbox)) {
      const bb = sh.bbox as { x0: number; y0: number; x1: number; y1: number };
      flags += FL_BBOX;
      r[o + S.bx0] = bb.x0;
      r[o + S.by0] = bb.y0;
      r[o + S.bx1] = bb.x1;
      r[o + S.by1] = bb.y1;
    }
    if (!absent(sh.vertices)) {
      const vs = sh.vertices as { p: { x: number; y: number }; kind?: unknown; radius?: unknown }[];
      flags += FL_VERTS;
      r[o + S.vertsAt] = b.verts.n / 4;
      r[o + S.vertsN] = vs.length;
      for (let i = 0; i < vs.length; i++) {
        const v = vs[i]!;
        const radius = v.radius === undefined ? Number.NaN : v.radius === null ? 0 : (v.radius as number);
        b.verts.push4(v.p.x, v.p.y, radius, absent(v.kind) ? -1 : b.intern(v.kind as string));
      }
    }
    if (!absent(sh.center)) {
      flags += FL_CENTER;
      r[o + S.cx] = (sh.center as { x: number }).x;
      r[o + S.cy] = (sh.center as { y: number }).y;
    }
    if (typeof sh.rx === "number") {
      flags += FL_RX;
      r[o + S.rx] = sh.rx;
    }
    if (typeof sh.ry === "number") {
      flags += FL_RY;
      r[o + S.ry] = sh.ry;
    }
    if (typeof sh.startAngle === "number") {
      flags += FL_START;
      r[o + S.startAngle] = sh.startAngle;
    }
    if (typeof sh.sweepAngle === "number") {
      flags += FL_SWEEP;
      r[o + S.sweepAngle] = sh.sweepAngle;
    }
    if (typeof sh.textSize === "number") {
      flags += FL_TSIZE;
      r[o + S.textSize] = sh.textSize;
    }
    if (typeof sh.textAngle === "number") {
      flags += FL_TANG;
      r[o + S.textAngle] = sh.textAngle;
    }
    if (typeof sh.hAlign === "number") {
      flags += FL_HALIGN;
      r[o + S.hAlign] = sh.hAlign;
    }
    if (typeof sh.vAlign === "number") {
      flags += FL_VALIGN;
      r[o + S.vAlign] = sh.vAlign;
    }
    if (typeof sh.fontIndex === "number") {
      flags += FL_FONT;
      r[o + S.font] = sh.fontIndex;
    }
    if (typeof sh.textStyle === "number") {
      flags += FL_TSTYLE;
      r[o + S.textStyle] = sh.textStyle;
    }
    if (typeof sh.text === "string") {
      flags += FL_TEXT;
      r[o + S.text] = b.intern(sh.text);
    }
    if (!absent(sh.anchor)) {
      flags += FL_ANCHOR;
      r[o + S.ax] = (sh.anchor as { x: number }).x;
      r[o + S.ay] = (sh.anchor as { y: number }).y;
    }
    if (typeof sh.bold === "boolean") flags += FL_BOLD + (sh.bold ? FL_BOLD_ON : 0);
    if (typeof sh.italic === "boolean") flags += FL_ITALIC + (sh.italic ? FL_ITALIC_ON : 0);
    if (typeof sh.underline === "boolean") flags += FL_UNDERLINE + (sh.underline ? FL_UNDERLINE_ON : 0);
    if (!absent(sh.roundRect)) {
      const rr = sh.roundRect as { corners: { x: number; y: number }[]; rx: number; ry: number };
      flags += FL_ROUND;
      r[o + S.roundAt] = b.pts.n / 2;
      r[o + S.roundN] = rr.corners.length;
      for (let i = 0; i < rr.corners.length; i++) b.pts.push2(rr.corners[i]!.x, rr.corners[i]!.y);
      r[o + S.roundRx] = rr.rx;
      r[o + S.roundRy] = rr.ry;
    }
  }
  r[o + S.flags] = flags;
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
    if (!rowOf(b, i * FLAT_W, list[i]!)) {
      b.rows[i * FLAT_W + S.flags] = -1;
      b.rest.push([i, list[i]!]);
    }
  }
  return b.finish();
}

/** A resource as the writer reads it (write_gather.rs): its index, name, hatch and gradient. */
type WireResource = Pick<ResourceInfo, "index" | "name" | "hatch" | "gradient">;

/**
 * The resources the writer reads: those with a hatch or a gradient (not null or undefined), each with only the four
 * fields it reads. The writer keys the others by nothing (a fill pattern finds a resource by its index among the ones
 * with a hatch or gradient, in their order), so leaving them out writes the same file; a resource whose name is not a
 * string goes too, so the module still hands that gather to the TypeScript. The rest of a resource (its previews, a
 * texture's image and mask) was most of the message on a drawing with textures: a private sample's 1 MB of 4.6.
 */
function wireResources(list: readonly ResourceInfo[]): WireResource[] {
  const out: WireResource[] = [];
  for (const r of list) {
    if (r.hatch == null && r.gradient == null && typeof r.name === "string") continue;
    const w: WireResource = { index: r.index, name: r.name };
    if (r.hatch !== undefined) w.hatch = r.hatch;
    if (r.gradient !== undefined) w.gradient = r.gradient;
    out.push(w);
  }
  return out;
}

/**
 * The gather as dxf.wasm's operation 151 takes it: the same gather with each layer's and each definition's objects as
 * flat blocks (`flat`), the rest as dxfGather.ts makes it. The writer's answers are the same as for the gather itself.
 */
export function flatDxfGather(g: DxfGather): Omit<DxfGather, "objects" | "symbols" | "resources"> & {
  objects: { layer: string; flat: FlatBlock }[];
  symbols: { index: number; shapes: number; flat: FlatBlock }[];
  resources: WireResource[];
} {
  return {
    ...g,
    resources: wireResources(g.resources),
    objects: g.objects.map((o) => ({ layer: o.layer, flat: flatBlock(o.list) })),
    symbols: g.symbols.map((s) => ({ index: s.index, shapes: s.shapes, flat: flatBlock(s.objects) })),
  };
}
