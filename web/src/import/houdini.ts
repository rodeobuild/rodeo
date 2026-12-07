// The Houdini geometry reader (.geo, .bgeo, and their .gz forms): the point, vertex and primitive file that SideFX's
// Houdini writes from version 13 on. A file is one value tree in two encodings: .geo is JSON text, .bgeo is "binary
// JSON" (a 0x7f byte, then the magic "NSJb" for little-endian or "bJSN" for big-endian, then the same tree in typed
// tokens). Both come to the same tree here, a flat key-and-value list is read as its pairs, so one walk reads both.
//
// Sources, all read as facts and no code taken: SideFX's HDK notes on the geometry file format (the layout names and the
// fileversion string); the binary token codes, the length rule (a byte under 0xf1 is the length itself; 0xf2, 0xf4 and
// 0xf8 mean a 2, 4 or 8 byte length after it) and the uniform array rule, as LaikaStudios/bgeo_reader (Apache-2.0 or
// MIT: bgeo/parser/*.cpp), towazumi/blender_bgeo_script (Unlicense: bgeo_writer.py) and nyue/hougeo (MIT) agree on them;
// the Polygon_run, run and nvertices layouts from the public test files of those repositories, which this reader was
// checked against (see docs/formats/houdini.md).
//
// Primitives: Poly (one polygon, its vertex numbers and closed flag), run (a run of Polys with their vertices per primitive,
// Houdini 13), Polygon_run (a run of polygons: startvertex, nprimitives, and either nvertices_rle pairs of (corners, count)
// or the plain nvertices list of Houdini 18 and 19.5). Each polygon comes in as its corners' triangles: a fan when convex, earcut
// when not (triangulate from off.ts). Open polygons are curves and are counted, not drawn. Packed, volume, sphere and other
// primitives are counted by their type name. Primitive groups are read as flags per primitive; a primitive's part is its
// material (shop_materialpath) when it has one, else the first group it is in, else the file's name. Cd (point, vertex or
// primitive colour) is averaged over a polygon's corners; parts are split by colour up to 256 colours, then averaged.
//
// Houdini is right-handed, y up, metres by default, so the file says `frame { mm: 1000, yUp: true }` and no point is moved.
// Compressed .sc (Blosc) and .lzma files and the classic PGEOMETRY and Bgeo formats (Houdini 12 and older) are refused with
// what to re-save as. Gzipped files (.geo.gz, .bgeo.gz) are inflated with the gzip helper.

import type { MeshFile, MeshLine, MeshPart } from "./mesh.ts";
import { triangulate, type Pt } from "./off.ts";
import { gunzip } from "./gzip.ts";

/** A value in the tree: a flat key-and-value list, an object map, a number list, a string, a boolean or null. */
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const JID = {
  NULL: 0x00,
  BOOL: 0x10,
  INT8: 0x11,
  INT16: 0x12,
  INT32: 0x13,
  INT64: 0x14,
  REAL16: 0x18,
  REAL32: 0x19,
  REAL64: 0x1a,
  UINT8: 0x21,
  UINT16: 0x22,
  TOKENREF: 0x26,
  STRING: 0x27,
  TOKENDEF: 0x2b,
  VALUE_SEPARATOR: 0x2c,
  KEY_SEPARATOR: 0x3a,
  TOKENUNDEF: 0x2d,
  FALSE: 0x30,
  TRUE: 0x31,
  UNIFORM_ARRAY: 0x40,
  ARRAY_BEGIN: 0x5b,
  ARRAY_END: 0x5d,
  MAP_BEGIN: 0x7b,
  MAP_END: 0x7d,
  MAGIC: 0x7f,
} as const;

/**
 * The short names Houdini 16 writes for a few of its own keys and values in binary files: a token defined as "s_v" stands
 * for "startvertex", and so on. Read from the public 16.0 and 16.5 files (LaikaStudios' test/geo, and the bgeo writer in
 * towazumi/blender_bgeo_script, which writes the same short names). Only tokens are expanded, not plain strings.
 */
const SHORT_NAMES: Record<string, string> = {
  s_v: "startvertex",
  n_p: "nprimitives",
  n_v: "nvertices",
  r_v: "nvertices_rle",
  p_r: "Polygon_run",
};

/** What the binary reader returns for an element that closes an array or a map. */
const ARRAY_CLOSE = Symbol("array close");
const MAP_CLOSE = Symbol("map close");
const SEPARATOR = Symbol("separator");

class BinaryReader {
  private pos = 0;
  private readonly dv: DataView;
  private readonly tokens = new Map<number, string>();

  constructor(
    private readonly bytes: Uint8Array,
    private readonly little: boolean,
  ) {
    this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.pos = 5;
  }

  /** The file's one top-level value. */
  top(): Json {
    const v = this.element();
    if (v === ARRAY_CLOSE || v === MAP_CLOSE || v === SEPARATOR) throw new Error("the Houdini binary file has no top-level value");
    return v;
  }

  private byte(): number {
    if (this.pos >= this.bytes.length) throw new Error("the Houdini binary file ends too soon");
    return this.bytes[this.pos++]!;
  }

  private u16(): number {
    return this.dv.getUint16(this.need(2), this.little);
  }
  private u32(): number {
    return this.dv.getUint32(this.need(4), this.little);
  }
  private need(n: number): number {
    if (this.pos + n > this.bytes.length) throw new Error("the Houdini binary file ends too soon");
    const at = this.pos;
    this.pos += n;
    return at;
  }

  /** A length: a byte under 0xf1 is the length; 0xf2, 0xf4 and 0xf8 are followed by a 2, 4 or 8 byte length. */
  private length(): number {
    const b = this.byte();
    if (b < 0xf1) return b;
    if (b === 0xf2) return this.u16();
    if (b === 0xf4) return this.u32();
    if (b === 0xf8) {
      const at = this.need(8);
      const v = this.little ? this.dv.getBigUint64(at, true) : this.dv.getBigUint64(at, false);
      return Number(v);
    }
    throw new Error(`the Houdini binary file has a length code 0x${b.toString(16)} it does not know`);
  }

  private text(): string {
    const n = this.length();
    const at = this.need(n);
    return new TextDecoder("utf-8").decode(this.bytes.subarray(at, at + n));
  }

  private readTypedNumber(type: number): number {
    switch (type) {
      case JID.INT8:
        return this.dv.getInt8(this.need(1));
      case JID.UINT8:
        return this.dv.getUint8(this.need(1));
      case JID.INT16:
        return this.dv.getInt16(this.need(2), this.little);
      case JID.UINT16:
        return this.dv.getUint16(this.need(2), this.little);
      case JID.INT32:
        return this.dv.getInt32(this.need(4), this.little);
      case JID.INT64: {
        const at = this.need(8);
        return Number(this.little ? this.dv.getBigInt64(at, true) : this.dv.getBigInt64(at, false));
      }
      case JID.REAL16:
        return halfToNumber(this.dv.getUint16(this.need(2), this.little));
      case JID.REAL32:
        return this.dv.getFloat32(this.need(4), this.little);
      case JID.REAL64:
        return this.dv.getFloat64(this.need(8), this.little);
      default:
        throw new Error(`the Houdini binary file has a number type 0x${type.toString(16)} it does not know`);
    }
  }

  /** The next element, skipping token definitions and undefinitions, which are not values. */
  private element(): Json | typeof ARRAY_CLOSE | typeof MAP_CLOSE | typeof SEPARATOR {
    let t = this.byte();
    while (t === JID.TOKENDEF || t === JID.TOKENUNDEF) {
      if (t === JID.TOKENDEF) {
        const id = this.length();
        const word = this.text();
        this.tokens.set(id, SHORT_NAMES[word] ?? word);
      } else {
        this.tokens.delete(this.length());
      }
      t = this.byte();
    }
    switch (t) {
      case JID.MAP_BEGIN: {
        const map: { [key: string]: Json } = {};
        for (;;) {
          const k = this.element();
          if (k === MAP_CLOSE) return map;
          if (k === SEPARATOR) continue;
          if (typeof k !== "string") throw new Error("the Houdini binary file has a map key that is not text");
          const v = this.element();
          if (v === MAP_CLOSE || v === ARRAY_CLOSE) throw new Error("the Houdini binary file closes a map before a value");
          if (v === SEPARATOR) continue;
          map[k] = v;
        }
      }
      case JID.ARRAY_BEGIN: {
        const arr: Json[] = [];
        for (;;) {
          const v = this.element();
          if (v === ARRAY_CLOSE) return arr;
          if (v === MAP_CLOSE) throw new Error("the Houdini binary file closes an array as a map");
          if (v === SEPARATOR) continue;
          arr.push(v);
        }
      }
      case JID.MAP_END:
        return MAP_CLOSE;
      case JID.ARRAY_END:
        return ARRAY_CLOSE;
      case JID.VALUE_SEPARATOR:
      case JID.KEY_SEPARATOR:
        return SEPARATOR;
      case JID.NULL:
        return null;
      case JID.BOOL:
        return this.byte() !== 0;
      case JID.FALSE:
        return false;
      case JID.TRUE:
        return true;
      case JID.INT8:
      case JID.INT16:
      case JID.INT32:
      case JID.INT64:
      case JID.UINT8:
      case JID.UINT16:
      case JID.REAL16:
      case JID.REAL32:
      case JID.REAL64:
        return this.readTypedNumber(t);
      case JID.STRING:
        return this.text();
      case JID.TOKENREF: {
        const id = this.length();
        const s = this.tokens.get(id);
        if (s === undefined) throw new Error(`the Houdini binary file refers to token ${id} before it is defined`);
        return s;
      }
      case JID.UNIFORM_ARRAY:
        return this.uniformArray();
      default:
        throw new Error(`the Houdini binary file has a token 0x${t.toString(16)} it does not know`);
    }
  }

  private uniformArray(): Json[] {
    const elementType = this.byte();
    const n = this.length();
    const out: Json[] = new Array<Json>(n);
    if (elementType === JID.STRING) {
      for (let i = 0; i < n; i++) out[i] = this.text();
      return out;
    }
    if (elementType === JID.BOOL) {
      // booleans are packed 32 to a block of one unsigned 32-bit word, least significant bit first
      let i = 0;
      while (i < n) {
        const at = this.need(4);
        const word = this.dv.getUint32(at, this.little);
        for (let bit = 0; bit < 32 && i < n; bit++, i++) out[i] = ((word >>> bit) & 1) !== 0;
      }
      return out;
    }
    for (let i = 0; i < n; i++) out[i] = this.readTypedNumber(elementType);
    return out;
  }
}

/** An IEEE 754 half-precision number, as a JavaScript number. */
function halfToNumber(h: number): number {
  const sign = h & 0x8000 ? -1 : 1;
  const exp = (h >> 10) & 0x1f;
  const frac = h & 0x3ff;
  if (exp === 0) return sign * frac * 2 ** -24;
  if (exp === 0x1f) return frac ? NaN : sign * Infinity;
  return sign * (1 + frac / 1024) * 2 ** (exp - 15);
}

/** The tree of a .geo (JSON text) or .bgeo (binary JSON) file, from its bytes. */
function readTree(bytes: Uint8Array, name: string): Json {
  if (bytes.length >= 5 && bytes[0] === JID.MAGIC) {
    const m = String.fromCharCode(bytes[1]!, bytes[2]!, bytes[3]!, bytes[4]!);
    if (m === "NSJb") return new BinaryReader(bytes, true).top();
    if (m === "bJSN") return new BinaryReader(bytes, false).top();
    throw new Error(`${name} starts with the byte 0x7f but not the binary JSON magic: it is not a Houdini .bgeo file`);
  }
  const head = String.fromCharCode(...bytes.subarray(0, Math.min(bytes.length, 12)));
  if (head.startsWith("PGEOMETRY") || head.startsWith("Bgeo")) {
    throw new Error(
      `${name} is in the classic Houdini format (Houdini 12 and older, PGEOMETRY or Bgeo): open it in Houdini 13 or later and save it as .geo or .bgeo`,
    );
  }
  const text = new TextDecoder("utf-8").decode(bytes).replace(/^﻿/, "");
  let tree: Json;
  try {
    tree = JSON.parse(text) as Json;
  } catch {
    throw new Error(`${name} is not a Houdini geometry file: it is neither JSON text (.geo) nor binary JSON (.bgeo)`);
  }
  return tree;
}

/** The fields of a flat key-and-value list, or of an object map, by key. */
function fields(v: Json | undefined): Map<string, Json> {
  const m = new Map<string, Json>();
  if (Array.isArray(v)) {
    for (let i = 0; i + 1 < v.length; i += 2) {
      const k = v[i];
      if (typeof k === "string") m.set(k, v[i + 1]!);
    }
  } else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) m.set(k, x);
  }
  return m;
}

function str(v: Json | undefined): string {
  return typeof v === "string" ? v : "";
}

/** Every number in a nested list, in order (a boolean counts as 1 or 0). */
function numbers(v: Json | undefined, what: string): number[] {
  const out: number[] = [];
  const walk = (x: Json | undefined): void => {
    if (typeof x === "number") out.push(x);
    else if (typeof x === "boolean") out.push(x ? 1 : 0);
    else if (Array.isArray(x)) for (const y of x) walk(y);
    else throw new Error(`${what} is not a list of numbers`);
  };
  walk(v);
  return out;
}

/** One attribute's values: a numeric list of `size` numbers per element, or a string table with one index per element. */
interface Attr {
  name: string;
  type: string;
  size: number;
  data: number[];
  strings?: string[];
}

/**
 * The values of a numeric list of `count` elements, `size` numbers each, as the file holds them. A list written as
 * numbers (tuples or arrays) is read as it is. A list in pages (binary .bgeo, Houdini 13 on: rawpagedata) is unpacked
 * the way Houdini packs it: each page of `pagesize` elements holds one block per pack of components (packing says how
 * many components each pack has); a pack flagged constant on that page is stored once, else element by element.
 */
function numericValues(m: Map<string, Json>, name: string, count: number): { size: number; data: number[] } {
  const size = Number(m.get("size") ?? 1);
  if (!m.has("rawpagedata")) {
    const data = numbers(m.get("tuples") ?? m.get("arrays") ?? [], `the data of attribute "${name}"`);
    if (data.length !== count * size) throw new Error(`attribute "${name}" holds ${data.length} numbers, not ${count} x ${size}`);
    return { size, data };
  }
  const pageSize = Number(m.get("pagesize") ?? count) || count || 1;
  const packing = m.has("packing") ? numbers(m.get("packing"), `the packing of "${name}"`) : [size];
  const packTotal = packing.reduce((a, b) => a + b, 0);
  if (packTotal !== size) throw new Error(`attribute "${name}" packs ${packTotal} components into ${size}`);
  const pages = count > 0 ? Math.ceil(count / pageSize) : 0;
  const flags = new Array<boolean>(packing.length * pages).fill(false);
  const cpf = m.get("constantpageflags");
  if (Array.isArray(cpf)) {
    if (cpf.length && Array.isArray(cpf[0])) {
      // one list per pack; an empty list leaves its pages unflagged
      cpf.forEach((list, pack) => {
        if (!Array.isArray(list)) return;
        list.forEach((f, page) => {
          if (pack < packing.length && page < pages) flags[pack * pages + page] = f === true || Number(f) !== 0;
        });
      });
    } else {
      cpf.forEach((f, i) => {
        if (i < flags.length) flags[i] = f === true || Number(f) !== 0;
      });
    }
  }
  const raw = numbers(m.get("rawpagedata") ?? [], `the pages of attribute "${name}"`);
  const data = new Array<number>(count * size).fill(0);
  let at = 0;
  for (let page = 0; page < pages; page++) {
    const base = page * pageSize;
    const n = Math.min(pageSize, count - base);
    let comp = 0;
    for (let pack = 0; pack < packing.length; pack++) {
      const width = packing[pack]!;
      const constant = flags[pack * pages + page] === true;
      if (constant) {
        for (let c = 0; c < width; c++) {
          const v = raw[at + c];
          if (v === undefined) throw new Error(`the pages of attribute "${name}" end too soon`);
          for (let el = 0; el < n; el++) data[(base + el) * size + comp + c] = v;
        }
        at += width;
      } else {
        for (let el = 0; el < n; el++) {
          for (let c = 0; c < width; c++) {
            const v = raw[at + el * width + c];
            if (v === undefined) throw new Error(`the pages of attribute "${name}" end too soon`);
            data[(base + el) * size + comp + c] = v;
          }
        }
        at += width * n;
      }
      comp += width;
    }
  }
  if (at !== raw.length) throw new Error(`the pages of attribute "${name}" hold ${raw.length} numbers, ${at} were used`);
  return { size, data };
}

/** An attribute read as numbers or as a string table; a dictionary, array or other kind comes back as null (not read). */
function readAttr(a: Json, scope: string, count: number): Attr | null {
  if (!Array.isArray(a) || a.length < 2) throw new Error(`the ${scope} attribute list is damaged`);
  const meta = fields(a[0]);
  const body = fields(a[1]);
  const name = str(meta.get("name"));
  const type = str(meta.get("type"));
  if (type !== "numeric" && type !== "string") return null;
  const isString = type === "string";
  const numeric = fields(isString ? body.get("indices") : body.get("values") ?? body.get("indices"));
  const { size, data } = numericValues(numeric, name, count);
  const out: Attr = { name, type, size, data };
  if (isString) out.strings = (Array.isArray(body.get("strings")) ? (body.get("strings") as Json[]) : []).map((s) => str(s));
  return out;
}

/** The primitive groups' flags, one per primitive, by name. A group the reader does not know is left out. */
function readGroups(top: Map<string, Json>, primCount: number, warnings: string[]): { name: string; flags: Uint8Array }[] {
  const groups: { name: string; flags: Uint8Array }[] = [];
  const list = top.get("primitivegroups");
  if (!Array.isArray(list)) return groups;
  for (const g of list) {
    if (!Array.isArray(g) || g.length < 2) continue;
    const meta = fields(g[0]);
    const sel = fields(fields(g[1]).get("selection"));
    const flags = new Uint8Array(primCount);
    const unordered = sel.get("unordered");
    const enc = fields(unordered);
    const name = str(meta.get("name"));
    const i8 = enc.get("i8");
    const rle = enc.get("boolRLE");
    if (Array.isArray(i8)) {
      for (let i = 0; i < primCount && i < i8.length; i++) flags[i] = Number(i8[i]) ? 1 : 0;
    } else if (Array.isArray(rle)) {
      let at = 0;
      for (let i = 0; i + 1 < rle.length; i += 2) {
        const count = Number(rle[i]);
        const on = rle[i + 1] === true || Number(rle[i + 1]) !== 0;
        for (let k = 0; k < count && at < primCount; k++) flags[at++] = on ? 1 : 0;
      }
    } else {
      warnings.push(`the primitive group "${name}" is written in a form the reader does not read: it is not drawn as a group`);
      continue;
    }
    groups.push({ name, flags });
  }
  return groups;
}

/** A polygon's corners as vertex numbers, the primitive it is, and whether it is closed. */
interface Polygon {
  type: string;
  verts: number[];
  closed: boolean;
  /** the primitive's number in the file, which its primitive attributes and groups index */
  index: number;
}

/** the points a file with no faces may hold that come in as 3D loci; past this many the rest are counted */
const MAX_LOOSE_POINTS = 200_000;

/** Houdini's primitive type names as a message counts them ("2 volumes", "1 packed primitive"). */
const KINDS: Record<string, string> = {
  Volume: "volume",
  VDB: "VDB volume",
  PackedGeometry: "packed primitive",
  PackedDisk: "packed disk primitive",
  PackedFragment: "packed fragment",
  AlembicRef: "packed Alembic primitive",
  PolySoup: "polygon soup",
  Sphere: "sphere",
  Tube: "tube",
  Circle: "circle",
  MetaBall: "metaball",
  MetaSQuad: "metaball",
  NURBCurve: "NURBS curve",
  BezierCurve: "Bézier curve",
  NURBMesh: "NURBS surface",
  BezierMesh: "Bézier surface",
  Mesh: "mesh primitive",
  Part: "particle system",
  Tetrahedron: "tetrahedron",
};
const kindOf = (type: string): string => KINDS[type] ?? `${type} primitive`;

function readPrimitives(top: Map<string, Json>, skipped: Record<string, number>): Polygon[] {
  const out: Polygon[] = [];
  const list = top.get("primitives");
  if (!Array.isArray(list)) return out;
  let index = 0;
  const count = (type: string, n = 1) => {
    const kind = kindOf(type);
    skipped[kind] = (skipped[kind] ?? 0) + n;
  };
  for (const p of list) {
    if (!Array.isArray(p) || p.length < 2) throw new Error("a primitive in the file is damaged");
    const head = fields(p[0]);
    const type = str(head.get("type"));
    const body = p[1];
    if (type === "Poly") {
      const d = fields(body);
      const verts = numbers(d.get("vertex"), "a Poly's vertex list");
      out.push({ type, verts, closed: d.get("closed") !== false, index: index++ });
    } else if (type === "run") {
      const runType = str(head.get("runtype"));
      const fieldNames = Array.isArray(head.get("varyingfields")) ? (head.get("varyingfields") as Json[]).map((x) => str(x)) : [];
      const uniform = fields(head.get("uniformfields"));
      const vertexAt = fieldNames.indexOf("vertex");
      if (runType !== "Poly" || vertexAt < 0 || !Array.isArray(body)) {
        const n = Array.isArray(body) ? body.length : 1;
        count(runType || type, n);
        index += n;
        continue;
      }
      const closed = uniform.get("closed") !== false;
      for (const item of body) {
        const fieldValues = Array.isArray(item) ? item : [];
        out.push({ type: "Poly", verts: numbers(fieldValues[vertexAt], "a run's vertex list"), closed, index: index++ });
      }
    } else if (type === "Polygon_run") {
      const d = fields(body);
      const nprim = Number(d.get("nprimitives") ?? 0);
      const start = Number(d.get("startvertex") ?? 0);
      let counts: number[] = [];
      if (d.has("nvertices_rle")) {
        const rle = numbers(d.get("nvertices_rle"), "nvertices_rle");
        for (let i = 0; i + 1 < rle.length; i += 2) for (let k = 0; k < rle[i + 1]!; k++) counts.push(rle[i]!);
      } else {
        counts = numbers(d.get("nvertices"), "nvertices");
      }
      let v = start;
      for (let i = 0; i < nprim; i++) {
        const n = counts[i] ?? 0;
        const verts: number[] = [];
        for (let k = 0; k < n; k++) verts.push(v++);
        out.push({ type: "Polygon", verts, closed: true, index: index++ });
      }
    } else {
      if (type) count(type);
      else skipped["unnamed primitive"] = (skipped["unnamed primitive"] ?? 0) + 1;
      index++;
    }
  }
  return out;
}

/** The colour in the tree's Cd attribute for a polygon, averaged over its corners in the attribute's class. */
function colourOf(
  poly: Polygon,
  cd: Attr | undefined,
  cdClass: "vertex" | "point" | "primitive" | null,
  pointOf: (vertex: number) => number,
): { r: number; g: number; b: number } | undefined {
  if (!cd || !cdClass || cd.size < 3) return undefined;
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  if (cdClass === "primitive") {
    r = cd.data[poly.index * cd.size] ?? 0;
    g = cd.data[poly.index * cd.size + 1] ?? 0;
    b = cd.data[poly.index * cd.size + 2] ?? 0;
    n = 1;
  } else {
    for (const v of poly.verts) {
      const at = cdClass === "vertex" ? v : pointOf(v);
      r += cd.data[at * cd.size] ?? 0;
      g += cd.data[at * cd.size + 1] ?? 0;
      b += cd.data[at * cd.size + 2] ?? 0;
      n++;
    }
  }
  if (!n) return undefined;
  const clamp = (x: number) => Math.min(1, Math.max(0, x / n));
  return { r: clamp(r), g: clamp(g), b: clamp(b) };
}

/** The file's name without its folders and extensions, the name of a part with nothing else to call it. */
function baseName(name: string): string {
  const slash = Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\"));
  const base = name.slice(slash + 1);
  return base.replace(/\.(gz|bgeo|geo)$/i, "").replace(/\.(bgeo|geo)$/i, "") || "geometry";
}

/** The Houdini geometry file (.geo, .bgeo or a .gz of either) as a mesh: its polygons' triangles, in parts. */
export function readHoudiniGeo(bytes: Uint8Array, name: string): MeshFile {
  const lower = name.toLowerCase();
  if (/\.(sc|lzma|lz4)$/.test(lower) || /\.bgeo\.(sc|lzma)$/.test(lower)) {
    throw new Error(`${name} is compressed in a form Rodeo does not read (Blosc .sc or LZMA): re-save it from Houdini as .bgeo or .geo`);
  }
  let data = bytes;
  if (bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) data = gunzip(bytes);
  const root = readTree(data, name);
  if (!Array.isArray(root)) throw new Error(`${name} is not a Houdini geometry file: its top level is not a list`);
  const top = fields(root);

  const version = str(top.get("fileversion"));
  const major = Number(version.split(".")[0]);
  if (!version || !Number.isFinite(major)) throw new Error(`${name} has no fileversion: it is not a Houdini geometry file`);
  const pointCount = Number(top.get("pointcount") ?? 0);
  const vertexCount = Number(top.get("vertexcount") ?? 0);
  const primCount0 = Number(top.get("primitivecount") ?? 0);

  const skipped: Record<string, number> = {};
  const warnings: string[] = [];

  const topo = fields(top.get("topology"));
  const pointRef = numbers(fields(topo.get("pointref")).get("indices"), "the topology's point references");
  if (pointRef.length < vertexCount) throw new Error(`${name} lists ${vertexCount} vertices but its topology has ${pointRef.length}`);

  // attributes, by scope
  const attrs: Record<"point" | "vertex" | "primitive", Map<string, Attr>> = {
    point: new Map(),
    vertex: new Map(),
    primitive: new Map(),
  };
  const attrLists = fields(top.get("attributes"));
  const scopes: [string, "point" | "vertex" | "primitive"][] = [
    ["pointattributes", "point"],
    ["vertexattributes", "vertex"],
    ["primitiveattributes", "primitive"],
  ];
  const counts = { point: pointCount, vertex: vertexCount, primitive: primCount0 };
  for (const [key, scope] of scopes) {
    const list = attrLists.get(key);
    if (!Array.isArray(list)) continue;
    for (const a of list) {
      const at = readAttr(a, key, counts[scope]);
      if (at?.name) attrs[scope].set(at.name, at);
    }
  }

  const P = attrs.point.get("P");
  if (!P || P.size < 3) throw new Error(`${name} has no point positions (P): it is not a mesh`);
  const pointCountUsed = pointCount;
  const pts: Pt[] = new Array<Pt>(pointCountUsed);
  for (let i = 0; i < pointCountUsed; i++) {
    const x = P.data[i * P.size]!;
    const y = P.data[i * P.size + 1]!;
    const z = P.data[i * P.size + 2]!;
    const w = P.size >= 4 ? P.data[i * P.size + 3]! : 1;
    pts[i] = w && w !== 1 ? [x / w, y / w, z / w] : [x, y, z];
  }

  const polys = readPrimitives(top, skipped);
  const groups = readGroups(top, Math.max(primCount0, polys.length ? polys[polys.length - 1]!.index + 1 : 0), warnings);

  const matAttr = attrs.primitive.get("shop_materialpath") ?? attrs.vertex.get("shop_materialpath");
  const matScope: "primitive" | "vertex" | null = attrs.primitive.get("shop_materialpath") ? "primitive" : attrs.vertex.get("shop_materialpath") ? "vertex" : null;
  const cd = attrs.vertex.get("Cd") ?? attrs.point.get("Cd") ?? attrs.primitive.get("Cd");
  const cdClass: "vertex" | "point" | "primitive" | null = attrs.vertex.get("Cd") ? "vertex" : attrs.point.get("Cd") ? "point" : attrs.primitive.get("Cd") ? "primitive" : null;
  const pointOf = (v: number) => pointRef[v] ?? 0;

  const fileBase = baseName(name);
  type Item = { name: string; colour?: { r: number; g: number; b: number }; tris: number[][] };
  const items: Item[] = [];
  // an open polygon is a curve: it comes in as a 3D polyline through its points, on its material's or group's class
  const lines: MeshLine[] = [];
  let flat = 0;
  for (const poly of polys) {
    if (!poly.closed) {
      if (poly.verts.length < 2) {
        flat++;
        continue;
      }
      const at: number[] = [];
      for (const v of poly.verts) {
        const q = pts[pointOf(v)];
        if (!q) throw new Error(`${name}: primitive ${poly.index} uses point ${pointOf(v)}, but the file has ${pts.length} points`);
        at.push(q[0], q[1], q[2]);
      }
      lines.push({ points: at, closed: false });
      continue;
    }
    if (poly.verts.length < 3) {
      flat++;
      continue;
    }
    const corners: Pt[] = poly.verts.map((v) => {
      const p = pointOf(v);
      const q = pts[p];
      if (!q) throw new Error(`${name}: primitive ${poly.index} uses point ${p}, but the file has ${pts.length} points`);
      return q;
    });
    const tris = triangulate(corners);
    if (!tris.length) {
      flat++;
      continue;
    }
    let mat = "";
    if (matScope === "primitive") mat = matAttr?.strings?.[matAttr.data[poly.index] ?? -1] ?? "";
    else if (matScope === "vertex") mat = matAttr?.strings?.[matAttr.data[poly.verts[0]!] ?? -1] ?? "";
    let group = "";
    for (const g of groups) {
      if (g.flags[poly.index]) {
        group = g.name;
        break;
      }
    }
    const partName = mat || group || fileBase;
    const colour = colourOf(poly, cd, cdClass, pointOf);
    const faceList = tris.map((t) => {
      const f: number[] = [];
      for (const c of t) f.push(corners[c]![0], corners[c]![1], corners[c]![2]);
      return f;
    });
    items.push({ name: partName, colour, tris: faceList });
  }
  if (flat) skipped["flat polygon"] = flat;
  // in a file of points alone (a particle system, a scattered point cloud), the points no vertex uses come in as 3D
  // loci; a volume's or packed primitive's own point is used by its vertex, so it is left with its primitive, and a
  // mesh's stray unused points are not drawn (Houdini's shaded view does not show them either)
  const used = new Uint8Array(pts.length);
  for (const p of pointRef) if (p >= 0 && p < pts.length) used[p] = 1;
  const loose: { at: number[] }[] = [];
  let past = 0;
  for (let i = 0; i < pts.length && !items.length && !lines.length; i++) {
    if (used[i]) continue;
    if (loose.length < MAX_LOOSE_POINTS) loose.push({ at: [pts[i]![0], pts[i]![1], pts[i]![2]] });
    else past++;
  }
  if (past) skipped[`point past the first ${MAX_LOOSE_POINTS.toLocaleString("en")}`] = past;

  // parts: one per name, split by colour while the colours stay few
  const colourKeys = new Set<string>();
  for (const it of items) if (it.colour) colourKeys.add(keyOf(it.colour));
  const split = colourKeys.size <= 256;
  if (!split && colourKeys.size) warnings.push(`${colourKeys.size} colours in Cd are averaged into one colour per part`);
  const parts = new Map<string, MeshPart & { n?: number; sum?: [number, number, number] }>();
  for (const it of items) {
    const key = split || !it.colour ? `${it.name}|${it.colour ? keyOf(it.colour) : ""}` : it.name;
    let part = parts.get(key);
    if (!part) {
      part = { name: it.name, faces: [] };
      parts.set(key, part);
    }
    for (const f of it.tris) part.faces.push(f);
    if (it.colour && !split) {
      part.sum = part.sum ?? [0, 0, 0];
      part.sum[0] += it.colour.r * it.tris.length;
      part.sum[1] += it.colour.g * it.tris.length;
      part.sum[2] += it.colour.b * it.tris.length;
      part.n = (part.n ?? 0) + it.tris.length;
    } else if (it.colour && split) {
      part.color = it.colour;
    }
  }
  const out: MeshPart[] = [];
  for (const part of parts.values()) {
    if (part.sum && part.n) part.color = { r: part.sum[0] / part.n, g: part.sum[1] / part.n, b: part.sum[2] / part.n };
    delete part.sum;
    delete part.n;
    out.push(part);
  }

  if (!lines.length && !loose.length) {
    const result: MeshFile = { parts: out, skipped, frame: { mm: 1000, yUp: true } };
    if (warnings.length) result.warnings = warnings;
    return result;
  }
  // with curves or loose points the file comes as a tree, which is z up: Houdini's y up is turned, (x, y, z) to (x, −z, y)
  const turn = (v: number[]): number[] => {
    const o = new Array<number>(v.length);
    for (let i = 0; i < v.length; i += 3) {
      o[i] = v[i]!;
      o[i + 1] = -v[i + 2]!;
      o[i + 2] = v[i + 1]!;
    }
    return o;
  };
  const turned = out.map((p) => ({ ...p, faces: p.faces.map(turn) }));
  const result: MeshFile = {
    parts: [],
    tree: { symbols: [], top: { parts: turned, groups: [], instances: [], ...(lines.length ? { lines: lines.map((l) => ({ ...l, points: turn(l.points) })) } : {}), ...(loose.length ? { points: loose.map((q) => ({ at: turn(q.at) })) } : {}) } },
    skipped,
    frame: { mm: 1000, yUp: false },
  };
  if (warnings.length) result.warnings = warnings;
  return result;
}

function keyOf(c: { r: number; g: number; b: number }): string {
  return `${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)}`;
}
