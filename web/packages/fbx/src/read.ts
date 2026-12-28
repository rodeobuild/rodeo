// FBX import, the reading side (no DOM). FBX is Autodesk's exchange format, which Blender, 3ds Max,
// Maya, Revit, SketchUp, Unity and Unreal all speak: a tree of named records with typed properties,
// written in binary (from "Kaydara FBX Binary") or as ASCII (from "; FBX"). parseFbx reads each Mesh
// geometry's polygons, placed by the world transform of the model it hangs from (the whole FBX chain:
// translation, rotation with its offsets and pivots, pre and post rotation, scaling, and the model's
// geometric offsets), one part per material, coloured by its diffuse colour. Polygons stay whole, not
// triangulated. `frame` gives the millimetres per unit and whether y or z is up, with the axes made
// right-handed: a file that declares a left-handed frame has its coordinates mirrored and its faces
// turned round. NURBS curves and Line geometry come in as the tree's lines, placed as the parts of their
// model are, and a curve or surface that does not fit is counted and left out. A polygon's material comes in with its diffuse colour and opacity, and its diffuse texture
// comes in too when the file embeds the picture (PNG or JPEG), with the polygon's texture coordinates.
// A Light node attribute on a model comes in as a light (see lightOf); cameras, normals, edges, deformers and animation are ignored, a model's own Visibility (or
// FBX 6's Hidden) hides its parts, and each model inherits its parent's transform by its InheritType (Normal
// as a whole, or the componentwise and ignore-parent-scale modes, as ufbx places them). FBX 6 keeps a mesh in
// its Model and its properties in Properties60; both read here. Models that
// share geometry (Blender's linked duplicates, the instances write.ts writes) come back as a
// tree: the topmost model of each repeat (the same geometries and materials, with the same models
// under it the same way) is an instance of one symbol, z up, of what it and the models under it
// hold, models in it that repeat more often than it does placing symbols of their own. It reads what
// write.ts writes.

import { SMOOTH_MAX_FACES, smoothLevels, subdivideMesh } from "@rodeo.build/geom/subdivide";
import { placementOf, type MeshLight, type MeshLine, type MeshPart, type MeshTexture, type MeshTreeInstance, faceCount, type MeshPartDraft, flatPart } from "@rodeo.build/format";
import { treeTop, type MeshFile, type MeshTree, type MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import { inflate } from "@rodeo.build/codecs";
import { tessellateNurbsCurve, tessellateNurbsSurface, type Polyline } from "./fbxNurbs.ts";
import { legacyScene } from "./fbxLegacy.ts";
import { uvToTextureMap, type TexturePlacement, type V3 as TextureV3 } from "./fbxTexture.ts";

/**
 * A property's value: a number (Y, Z, C, I, F, D, a small ASCII number), a bigint (L, or a large ASCII
 * integer), text (S, or a bare ASCII word), raw bytes (R), or an array: f, d and i as Float64Array,
 * l as BigInt64Array, b and c as bytes.
 */
type Value = number | bigint | string | Uint8Array | Float64Array | BigInt64Array;

/** A record of the file: its name, its properties and the records inside it. */
export interface Node {
  /** the record's name, such as "Model" or "P" */
  name: string;
  /** its properties, in order */
  props: Value[];
  /** the records inside it, in order */
  children: Node[];
}

/** x, y, z */
type V3 = [number, number, number];
/** a 4 × 4 matrix, row by row, applied to column vectors */
type M4 = number[];

/** the first 20 bytes of a binary file: "Kaydara FBX Binary" and two spaces */
const BINARY_START = "Kaydara FBX Binary  ";
/** a binary file's header: its 23-byte magic and its u32 version */
const HEADER = 27;
/** the deepest chain of models followed when working out where one sits */
const MAX_DEPTH = 64;
/** the bytes each element of an array type takes */
const ELEMENT_BYTES: Readonly<Record<string, number>> = { f: 4, d: 8, l: 8, i: 4, b: 1, c: 1 };
/** the rotation orders FBX numbers 0 to 5 (6, spherical, is read as XYZ) */
const ORDERS = ["XYZ", "XZY", "YZX", "YXZ", "ZXY", "ZYX"];
const I4: M4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const UTF8 = new TextDecoder();
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
/** infinity and not-a-number as Microsoft's C runtime prints them, which some exporters wrote: NaN here */
const NOT_A_NUMBER = /^[+-]?\d\.#(inf|ind|qnan|snan|nan)0*$/i;
/** an ASCII file starts with a "; FBX" comment, or (some exporters) straight into its header record */
const ASCII_HEAD = /^\s*;[^\n]*FBX|^\s*(;[^\n]*\n\s*)*FBXHeaderExtension\s*:/;
/** the characters that end a bare word in ASCII FBX */
const DELIMITERS = new Set([" ", "\t", "\r", "\n", "{", "}", ":", ",", "*", '"', ";"]);


/** Reads an FBX file, binary or ASCII, into its meshes, with the units and up axis it declares in `frame`. */
export function parseFbx(bytes: Uint8Array): MeshFile {
  return meshesOf(fbxRecords(bytes));
}

/** The records of an FBX file, binary or ASCII, as the tree the file holds: for checks and censuses of what a file has. */
export function fbxRecords(bytes: Uint8Array): Node[] {
  if (BINARY_START.split("").every((c, i) => bytes[i] === c.charCodeAt(0))) return readBinary(bytes);
  const head = new TextDecoder().decode(bytes.subarray(0, 512));
  if (ASCII_HEAD.test(head)) return parseAscii(new TextDecoder().decode(bytes));
  throw new Error("it isn't a binary or ASCII FBX file");
}

// ---- binary -------------------------------------------------------------------------------

/** The top-level records of a binary file: 32-bit offsets before version 7500, 64-bit from it. */
function readBinary(b: Uint8Array): Node[] {
  const need = (at: number, n: number): void => {
    if (at < 0 || at + n > b.length) throw new Error("it ends early");
  };
  need(0, HEADER);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  // byte 22 says the byte order: 1 is big-endian, every number of the file the other way round
  const little = b[22] !== 1;
  const wide = dv.getUint32(23, little) >= 7500;
  // a record's end offset, property count and property list length, each a word (4 or 8 bytes), then its name's length (a byte) and name
  const word = wide ? 8 : 4;
  const meta = 3 * word;
  /** the i-th word of a record's header: its end offset (0), property count (1) or property list length (2) */
  const field = (at: number, i: number): number => (wide ? Number(dv.getBigUint64(at + i * word, little)) : dv.getUint32(at + i * word, little));

  /** One property at `at`: its value and where the next one starts. */
  const prop = (at: number): [Value, number] => {
    need(at, 1);
    const code = String.fromCharCode(b[at]);
    const p = at + 1;
    switch (code) {
      case "Z":
        need(p, 1);
        return [dv.getInt8(p), p + 1];
      case "Y":
        need(p, 2);
        return [dv.getInt16(p, little), p + 2];
      case "C":
      case "B":
        need(p, 1);
        return [b[p] ? 1 : 0, p + 1];
      case "I":
        need(p, 4);
        return [dv.getInt32(p, little), p + 4];
      case "F":
        need(p, 4);
        return [dv.getFloat32(p, little), p + 4];
      case "D":
        need(p, 8);
        return [dv.getFloat64(p, little), p + 8];
      case "L":
        need(p, 8);
        return [dv.getBigInt64(p, little), p + 8];
      case "S":
      case "R": {
        need(p, 4);
        const n = dv.getUint32(p, little);
        need(p + 4, n);
        const bytes = b.subarray(p + 4, p + 4 + n);
        return [code === "S" ? UTF8.decode(bytes) : bytes.slice(), p + 4 + n];
      }
      case "f":
      case "d":
      case "l":
      case "i":
      case "b":
      case "c": {
        need(p, 12);
        const count = dv.getUint32(p, little);
        const encoding = dv.getUint32(p + 4, little);
        const len = dv.getUint32(p + 8, little);
        need(p + 12, len);
        let raw = b.subarray(p + 12, p + 12 + len);
        if (encoding === 1) raw = inflate(raw);
        else if (encoding !== 0) throw new Error("an array is in an unknown encoding");
        if (raw.length < count * ELEMENT_BYTES[code]) throw new Error("an array is cut short");
        return [arrayOf(raw, code, count, little), p + 12 + len];
      }
      default:
        throw new Error(`it has a property of an unknown type ("${code}")`);
    }
  };

  /** The record at `at` and where it ends; a null record (no end offset) gives no node. */
  const record = (at: number, limit: number): { node: Node | null; next: number } => {
    need(at, meta + 1);
    const end = field(at, 0);
    if (end === 0) return { node: null, next: at + meta + 1 };
    if (end > limit || end < at + meta + 1) throw new Error("a record runs past the one that holds it");
    const count = field(at, 1);
    const propsLength = field(at, 2);
    const nameLength = b[at + meta];
    need(at + meta + 1, nameLength);
    const name = UTF8.decode(b.subarray(at + meta + 1, at + meta + 1 + nameLength));
    const propsStart = at + meta + 1 + nameLength;
    let p = propsStart;
    const props: Value[] = [];
    for (let k = 0; k < count; k++) {
      const [v, next] = prop(p);
      props.push(v);
      p = next;
    }
    if (p - propsStart !== propsLength) throw new Error("a record's properties are not the length it says");
    // the records inside, which end at a null record (or where this one ends)
    const children: Node[] = [];
    while (p < end) {
      const r = record(p, end);
      if (!r.node) break;
      children.push(r.node);
      p = r.next;
    }
    return { node: { name, props, children }, next: end };
  };

  // the top level ends at a null record, which comes before the footer; without one the file is cut short
  const top: Node[] = [];
  for (let at = HEADER; ; ) {
    need(at, meta + 1);
    if (field(at, 0) > b.length) throw new Error("it ends early");
    const r = record(at, b.length);
    if (!r.node) break;
    top.push(r.node);
    at = r.next;
  }
  if (!top.length) throw new Error("it has no records");
  return top;
}

/** The values of a binary array: numbers for f, d and i, longs for l, bytes for b and c. */
function arrayOf(raw: Uint8Array, code: string, count: number, little: boolean): Value {
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  if (code === "b" || code === "c") return raw.slice(0, count);
  if (code === "l") {
    const out = new BigInt64Array(count);
    for (let k = 0; k < count; k++) out[k] = dv.getBigInt64(8 * k, little);
    return out;
  }
  const out = new Float64Array(count);
  for (let k = 0; k < count; k++) {
    out[k] = code === "f" ? dv.getFloat32(4 * k, little) : code === "d" ? dv.getFloat64(8 * k, little) : dv.getInt32(4 * k, little);
  }
  return out;
}

// ---- ASCII --------------------------------------------------------------------------------

/** A token of ASCII FBX: a punctuation mark ("{", "}", ":", ",", "*"), a quoted string "s", a number "n" or a bare word "w". */
interface Token {
  /** "{", "}", ":", ",", "*", "s" (a quoted string), "n" (a number) or "w" (a bare word) */
  kind: string;
  /** the text, or the number it reads as */
  value: Value;
}

/** A number as a JS number, or a bigint when it is a whole number too big for one. */
function numberOf(word: string): number | bigint {
  const n = Number(word);
  return /[.eE]/.test(word) || Number.isSafeInteger(n) ? n : BigInt(word);
}

function tokenize(text: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === " " || c === "\t" || c === "\r" || c === "\n") i++;
    else if (c === ";") {
      // a comment runs to the end of its line
      const end = text.indexOf("\n", i);
      i = end < 0 ? text.length : end + 1;
    } else if (c === "{" || c === "}" || c === ":" || c === "," || c === "*") {
      out.push({ kind: c, value: c });
      i++;
    } else if (c === '"') {
      const end = text.indexOf('"', i + 1);
      if (end < 0) throw new Error("a quoted string is not closed");
      out.push({ kind: "s", value: text.slice(i + 1, end) });
      i = end + 1;
    } else {
      let end = i;
      while (end < text.length && !DELIMITERS.has(text[end])) end++;
      const word = text.slice(i, end);
      i = end;
      out.push(NUMBER.test(word) || NOT_A_NUMBER.test(word) ? { kind: "n", value: numberOf(word) } : { kind: "w", value: word });
    }
  }
  return out;
}

/** ASCII FBX text as records: `Name: values { ... }`, with `a:` lines making the array a record holds. */
function parseAscii(text: string): Node[] {
  const toks = tokenize(text);
  let at = 0;
  // a record's name is a word, or a quoted text (MotionBuilder names its tool settings so), with a colon after it
  const named = (i: number): boolean => (toks[i].kind === "w" || toks[i].kind === "s") && toks[i + 1]?.kind === ":";
  const records = (): Node[] => {
    const out: Node[] = [];
    while (at < toks.length && toks[at].kind !== "}") out.push(record());
    return out;
  };
  const record = (): Node => {
    if (at >= toks.length || !named(at)) throw new Error("a line is neither a property nor a block");
    const name = String(toks[at].value);
    at += 2;
    const props: Value[] = [];
    let children: Node[] = [];
    while (at < toks.length) {
      const t = toks[at];
      if (t.kind === "{") {
        at++;
        children = records();
        if (toks[at]?.kind !== "}") throw new Error("a block is not closed");
        at++;
        break;
      }
      if (t.kind === "}" || named(at)) break;
      // an array's count (`*24`) is skipped; commas separate values and are dropped
      if (t.kind === "*") {
        at++;
        if (toks[at]?.kind === "n") at++;
        continue;
      }
      if (t.kind === "s" || t.kind === "n" || t.kind === "w") props.push(t.value);
      at++;
    }
    // the values of `a:` lines inside a block are the array of the record that holds them
    const arrays = children.filter((c) => c.name === "a");
    if (arrays.length) {
      props.push(Float64Array.from(arrays.flatMap((c) => c.props), Number));
      children = children.filter((c) => c.name !== "a");
    }
    return { name, props, children };
  };
  const top = records();
  if (at < toks.length) throw new Error("a block is closed that was never opened");
  return top;
}

// ---- the scene ----------------------------------------------------------------------------

/** The first record of a list with this name. */
function pick(list: readonly Node[], name: string): Node | undefined {
  return list.find((n) => n.name === name);
}

/** A record's id (its first property) as text, for matching connections. */
function idOf(n: Node): string {
  return String(n.props[0]);
}

/** A model's or material's name without its class: "Name\0\1Model" and "Model::Name" both give "Name". */
function nameOf(n: Node): string {
  // from FBX 7 the id comes first and the name second; FBX 6 has no id, so its name comes first
  const raw = typeof n.props[0] === "string" ? n.props[0] : typeof n.props[1] === "string" ? n.props[1] : "";
  const nul = raw.indexOf("\0");
  if (nul >= 0) return raw.slice(0, nul).trim() || "Object";
  const sep = raw.indexOf("::");
  return (sep >= 0 ? raw.slice(sep + 2) : raw).trim() || "Object";
}

function toNumber(v: Value | undefined): number | undefined {
  return typeof v === "number" ? v : typeof v === "bigint" ? Number(v) : undefined;
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

/**
 * A Geometry record's class (Mesh, Line, NurbsCurve, NurbsSurface, …): its third property from FBX 7, where the id
 * comes first, or its second from FBX 6, whose name comes first.
 */
function classOf(g: Node): string {
  return String(typeof g.props[0] === "string" ? g.props[1] : g.props[2]);
}

/** Whether a geometry record is a Line or a NURBS curve: the kinds that come in as lines of the tree. */
function isCurveRecord(g: Node): boolean {
  return g.name === "Geometry" && (classOf(g) === "Line" || classOf(g) === "NurbsCurve");
}

/**
 * A Line's polylines (its Points, x, y, z each, and PointsIndex, whose segments end at a negative index as a
 * polygon's corners do), or a NURBS curve's polyline from its fields. Undefined when the record does not fit or
 * a point is not a finite number, which the reader counts as not read.
 */
function curvesOf(g: Node): Polyline[] | undefined {
  let out: Polyline[];
  if (classOf(g) === "Line") {
    const pts = listOf(g, "Points");
    const idx = listOf(g, "PointsIndex");
    if (!pts || !idx || pts.length % 3 !== 0) return undefined;
    const n = pts.length / 3;
    out = [];
    let run: number[] = [];
    for (const v of idx) {
      const i = v < 0 ? -v - 1 : v;
      if (!Number.isInteger(i) || i >= n) return undefined;
      run.push(pts[3 * i], pts[3 * i + 1], pts[3 * i + 2]);
      if (v < 0) {
        if (run.length >= 6) out.push({ points: run, closed: false });
        run = [];
      }
    }
    if (run.length >= 6) out.push({ points: run, closed: false });
  } else {
    const order = toNumber(pick(g.children, "Order")?.props[0]);
    const form = pick(g.children, "Form")?.props[0];
    const knots = listOf(g, "KnotVector");
    const points = listOf(g, "Points");
    if (order === undefined || typeof form !== "string" || !knots || !points) return undefined;
    try {
      out = [tessellateNurbsCurve({ order, form, knots, points })];
    } catch {
      return undefined;
    }
  }
  return out.every((p) => p.points.every(Number.isFinite)) ? out : undefined;
}

/**
 * The edges of a mesh that is only edges (every polygon two corners, as Blender writes a mesh's loose edges) as
 * polylines, each running on while the next edge starts where it ended. Undefined for a mesh with any other polygon.
 */
function edgesOf(g: Node): Polyline[] | undefined {
  const pvi = listOf(g, "PolygonVertexIndex");
  const verts = listOf(g, "Vertices");
  if (!pvi?.length || pvi.length % 2 !== 0 || !verts) return undefined;
  const n = Math.floor(verts.length / 3);
  const edges: [number, number][] = [];
  for (let k = 0; k < pvi.length; k += 2) {
    const a = pvi[k];
    const b = -pvi[k + 1] - 1;
    if (!(Number.isInteger(a) && Number.isInteger(b) && a >= 0 && a < n && b >= 0 && b < n)) return undefined;
    edges.push([a, b]);
  }
  const out: Polyline[] = [];
  let run: number[] = [];
  const flush = (): void => {
    if (!run.length) return;
    const closed = run.length > 3 && run[0] === run[run.length - 1];
    if (closed) run.pop();
    const points = run.flatMap((i) => [verts[3 * i], verts[3 * i + 1], verts[3 * i + 2]]);
    if (points.every(Number.isFinite)) out.push({ points, closed });
    run = [];
  };
  for (const [a, b] of edges) {
    // a run's first edge may have been written the other way round from how the next one meets it
    const end = run[run.length - 1];
    if (run.length === 2 && end !== a && end !== b && (run[0] === a || run[0] === b)) run.reverse();
    if (run[run.length - 1] === a) run.push(b);
    else if (run[run.length - 1] === b) run.push(a);
    else {
      flush();
      run.push(a, b);
    }
  }
  flush();
  return out;
}

/** A record's Properties70 entries: each P's name to its values (those after its type, label and flags). */
function props70(n: Node | undefined): Map<string, Value[]> {
  const out = new Map<string, Value[]>();
  for (const p of pick(n?.children ?? [], "Properties70")?.children ?? []) {
    if (p.name === "P" && typeof p.props[0] === "string") out.set(p.props[0], p.props.slice(4));
  }
  // FBX 6 keeps the same properties in Properties60, as Property records with no label: values after the type and flags
  for (const p of pick(n?.children ?? [], "Properties60")?.children ?? []) {
    if (p.name === "Property" && typeof p.props[0] === "string" && !out.has(p.props[0])) out.set(p.props[0], p.props.slice(3));
  }
  return out;
}

/** Whether a record holds a mesh: a Geometry of class Mesh, or (FBX 6, which has no Geometry records) a Model with its Vertices in it. */
function holdsMesh(n: Node | undefined): boolean {
  if (!n) return false;
  return n.name === "Geometry" ? classOf(n) === "Mesh" : n.name === "Model" && n.children.some((c) => c.name === "Vertices");
}

/**
 * A NURBS surface's triangles, from its record's fields (NurbsSurfaceOrder, Dimensions, Form, the two knot
 * vectors, Points and Step). Undefined when a field is missing or does not fit, which the reader counts as
 * "surface not read".
 */
function surfaceOf(g: Node): ReturnType<typeof tessellateNurbsSurface> | undefined {
  const pair = (name: string): [number, number] | undefined => {
    const v = pick(g.children, name)?.props;
    const a = v?.map((x) => toNumber(x));
    return a && a.length >= 2 && a[0] !== undefined && a[1] !== undefined ? [a[0], a[1]] : undefined;
  };
  const order = pair("NurbsSurfaceOrder");
  const dimensions = pair("Dimensions");
  const form = pick(g.children, "Form")?.props;
  const knotU = listOf(g, "KnotVectorU");
  const knotV = listOf(g, "KnotVectorV");
  const points = listOf(g, "Points");
  if (!order || !dimensions || !form || form.length < 2 || !knotU || !knotV || !points) return undefined;
  const step = pair("Step");
  try {
    return tessellateNurbsSurface({
      order,
      dimensions,
      form: [String(form[0]), String(form[1])],
      knots: [knotU, knotV],
      points,
      ...(step ? { step } : {}),
    });
  } catch {
    return undefined;
  }
}

function scalar(p: Map<string, Value[]>, name: string, fallback: number): number {
  return toNumber(p.get(name)?.[0]) ?? fallback;
}

function integer(p: Map<string, Value[]>, name: string, fallback: number): number {
  return Math.round(scalar(p, name, fallback));
}

function vec(p: Map<string, Value[]>, name: string, fallback: V3): V3 {
  const v = p.get(name);
  if (!v || v.length < 3) return fallback;
  return [toNumber(v[0]) ?? fallback[0], toNumber(v[1]) ?? fallback[1], toNumber(v[2]) ?? fallback[2]];
}

/** A child list of a record as numbers, for Vertices, PolygonVertexIndex and the like. */
function listOf(n: Node | undefined, name: string): Float64Array | undefined {
  const rec = pick(n?.children ?? [], name);
  const v = rec?.props[0];
  if (v instanceof Float64Array) return v;
  if (v instanceof BigInt64Array) return Float64Array.from(v, Number);
  // FBX 6 writes a list as one property per value (binary) or as bare numbers on the line (ASCII), not as an array
  if (rec && rec.props.length && rec.props.every((x) => typeof x === "number" || typeof x === "bigint")) return Float64Array.from(rec.props as number[], Number);
  return undefined;
}

/**
 * A reader of a LayerElementUV's (u, v) for a polygon corner: `corner` is the corner's place in the polygon list
 * (ByPolygonVertex) and `vertex` the vertex it is at (ByVertice); the layer's UVIndex gives the entry of its
 * UV list unless the reference is Direct. Its lists are read once, here.
 */
export function uvReader(layer: Node): (corner: number, vertex: number) => [number, number] {
  const values = listOf(layer, "UV");
  const map = String(pick(layer.children, "MappingInformationType")?.props[0] ?? "");
  const ref = String(pick(layer.children, "ReferenceInformationType")?.props[0] ?? "");
  const index = listOf(layer, "UVIndex");
  return (corner, vertex) => {
    const k = map === "ByPolygonVertex" ? corner : map === "ByVertice" || map === "ByVertex" ? vertex : -1;
    if (!values || k < 0) return [0, 0];
    const i = ref === "Direct" || !index ? k : (index[k] ?? 0);
    return [values[2 * i] ?? 0, values[2 * i + 1] ?? 0];
  };
}

/** A Texture record's WrapModeU or WrapModeV (0 repeat, 1 clamp), or undefined when the file does not give it. */
function wrapOf(tex: Node, name: string): number | undefined {
  const v = props70(tex).get(name)?.[0];
  return v === undefined ? undefined : Number(v);
}

/** A signed axis as a unit vector in the file's own numbers: axis 0 is x, 1 y, 2 z. */
function axisVector(axis: number, sign: number): V3 {
  const v: V3 = [0, 0, 0];
  v[axis] = sign < 0 ? -1 : 1;
  return v;
}

function cross(a: V3, b: V3): V3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function dot(a: V3, b: V3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function neg(a: V3): V3 {
  return [-a[0], -a[1], -a[2]];
}

/** a · b, both 4 × 4 row by row */
function mul4(a: M4, b: M4): M4 {
  const out = new Array<number>(16).fill(0);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      let v = 0;
      for (let k = 0; k < 4; k++) v += a[4 * r + k] * b[4 * k + c];
      out[4 * r + c] = v;
    }
  }
  return out;
}

/** The product of several matrices, left to right. */
function chain(...ms: M4[]): M4 {
  return ms.reduce((acc, m) => mul4(acc, m), I4);
}

/** The determinant of a matrix's 3 × 3 part. */
function det3(m: M4): number {
  return m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
}

/**
 * The three rows applied to a world matrix, as a 3 × 4 affine map flattened row by row: row r is the
 * r-th output coordinate, a sum over the matrix's rows weighted by `rows[r]`.
 */
function applyRows(rows: readonly V3[], w: M4): number[] {
  const out: number[] = [];
  for (const q of rows) for (let c = 0; c < 4; c++) out.push(q[0] * w[c] + q[1] * w[4 + c] + q[2] * w[8 + c]);
  return out;
}

function translate(v: V3): M4 {
  return [1, 0, 0, v[0], 0, 1, 0, v[1], 0, 0, 1, v[2], 0, 0, 0, 1];
}

function scaleOf(v: V3): M4 {
  return [v[0], 0, 0, 0, 0, v[1], 0, 0, 0, 0, v[2], 0, 0, 0, 0, 1];
}

/** A rotation about one axis by an angle in radians (right-handed). */
function rotAxis(axis: string, a: number): M4 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  if (axis === "X") return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, 0, 0, 0, 1];
  if (axis === "Y") return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 0, 0, 1];
  return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

/** Euler angles in degrees, applied in the order's letters: "XYZ" is Rz · Ry · Rx, so x turns first. */
function euler(deg: V3, order: string): M4 {
  let m = I4;
  for (const axis of order) {
    const i = axis === "X" ? 0 : axis === "Y" ? 1 : 2;
    m = mul4(rotAxis(axis, (deg[i] * Math.PI) / 180), m);
  }
  return m;
}

/** The rotation part of a rotation matrix, transposed: its inverse. */
function transpose3(m: M4): M4 {
  return [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, 0, 0, 0, 1];
}

/**
 * A model's own transform, as FBX composes it: T · Roff · Rp · Rpre · R · Rpost⁻¹ · Rp⁻¹ · Soff · Sp · S · Sp⁻¹,
 * where R is the rotation in its RotationOrder and the pre and post rotations are XYZ. As Blender's importer
 * does, the RotationOrder counts only when RotationActive is set; otherwise the rotation is XYZ. `unscaled` leaves
 * out S (the scale is 1), which is what a child that does not take its parent's scale hangs from.
 */
function localOf(m: Node, unscaled = false): M4 {
  const p = props70(m);
  const zero: V3 = [0, 0, 0];
  const rp = vec(p, "RotationPivot", zero);
  const sp = vec(p, "ScalingPivot", zero);
  const active = integer(p, "RotationActive", 0) !== 0;
  const order = (active && ORDERS[integer(p, "RotationOrder", 0)]) || "XYZ";
  return chain(
    translate(vec(p, "Lcl Translation", zero)),
    translate(vec(p, "RotationOffset", zero)),
    translate(rp),
    euler(vec(p, "PreRotation", zero), "XYZ"),
    euler(vec(p, "Lcl Rotation", zero), order),
    transpose3(euler(vec(p, "PostRotation", zero), "XYZ")),
    translate(neg(rp)),
    translate(vec(p, "ScalingOffset", zero)),
    translate(sp),
    scaleOf(unscaled ? [1, 1, 1] : vec(p, "Lcl Scaling", [1, 1, 1])),
    translate(neg(sp)),
  );
}

/** A matrix's rotation and scale part, with its translation taken out. */
function linearOf(m: M4): M4 {
  return [m[0], m[1], m[2], 0, m[4], m[5], m[6], 0, m[8], m[9], m[10], 0, 0, 0, 0, 1];
}

/** The inverse of an affine matrix, or undefined when its 3 × 3 part is singular (a zero scale). */
function invAffine(m: M4): M4 | undefined {
  const d = det3(m);
  if (!Number.isFinite(d) || Math.abs(d) < 1e-300) return undefined;
  const e = (r: number, c: number): number => m[4 * r + c];
  const b = [
    (e(1, 1) * e(2, 2) - e(1, 2) * e(2, 1)) / d, (e(0, 2) * e(2, 1) - e(0, 1) * e(2, 2)) / d, (e(0, 1) * e(1, 2) - e(0, 2) * e(1, 1)) / d,
    (e(1, 2) * e(2, 0) - e(1, 0) * e(2, 2)) / d, (e(0, 0) * e(2, 2) - e(0, 2) * e(2, 0)) / d, (e(0, 2) * e(1, 0) - e(0, 0) * e(1, 2)) / d,
    (e(1, 0) * e(2, 1) - e(1, 1) * e(2, 0)) / d, (e(0, 1) * e(2, 0) - e(0, 0) * e(2, 1)) / d, (e(0, 0) * e(1, 1) - e(0, 1) * e(1, 0)) / d,
  ];
  const t = [e(0, 3), e(1, 3), e(2, 3)];
  const bt = [0, 1, 2].map((r) => -(b[3 * r] * t[0] + b[3 * r + 1] * t[1] + b[3 * r + 2] * t[2]));
  return [b[0], b[1], b[2], bt[0], b[3], b[4], b[5], bt[1], b[6], b[7], b[8], bt[2], 0, 0, 0, 1];
}

/**
 * A model's frame in the scene: its world transform, its world transform without its own scale (what the models
 * hanging from it are placed by), the scale it passes on (its local scale, or the scale it takes from its parent),
 * and the frame whose scale it takes (FBX's InheritType: a componentwise or ignore-parent-scale model takes the
 * parent's scale, as ufbx reads it).
 */
interface Frame {
  world: M4;
  unscaled: M4;
  inherit: V3;
  scaleFrom?: Frame;
}

/** A model's geometric transform, which places its geometry in the model: T · R · S, applied to the mesh only. */
function geometricOf(m: Node): M4 {
  const p = props70(m);
  const zero: V3 = [0, 0, 0];
  return chain(translate(vec(p, "GeometricTranslation", zero)), euler(vec(p, "GeometricRotation", zero), "XYZ"), scaleOf(vec(p, "GeometricScaling", [1, 1, 1])));
}

/**
 * A video's embedded picture: the raw bytes a binary file holds, or the base64 text an ASCII file holds (in one
 * or more quoted strings). An empty Content, which a file gives for a picture it does not hold, is no picture.
 */
function pictureBytes(content: Node | undefined): Uint8Array | undefined {
  const first = content?.props[0];
  if (first instanceof Uint8Array) return first.length ? first : undefined;
  const text = (content?.props ?? []).filter((v): v is string => typeof v === "string").join("").replace(/\s+/g, "");
  if (!text) return undefined;
  try {
    return Uint8Array.from(atob(text), (ch) => ch.charCodeAt(0));
  } catch {
    return undefined;
  }
}

/** The type of a picture from its first bytes: PNG or JPEG, the two a textured part takes, or nothing. */
function pictureType(b: Uint8Array): MeshTexture["mime"] | undefined {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  return undefined;
}

/** The tag a hidden model's parts come in under, which the importer hides as a class. */
export const HIDDEN_TAG = "Hidden in the file";

/**
 * Whether a model is hidden in the file: its Visibility property is 0 (FBX 7), or its Hidden record says True
 * (FBX 6, which has no Visibility on a model's record of its own). A model's own flag only, not its parents'.
 */
function hiddenModel(m: Node): boolean {
  const visibility = props70(m).get("Visibility")?.[0];
  if (visibility !== undefined) return toNumber(visibility) === 0;
  const hidden = pick(m.children, "Hidden")?.props[0];
  return hidden === "True" || hidden === 1;
}

/** A material's opacity, 0..1: its Opacity, or one minus its TransparencyFactor; undefined when the file gives neither. */
function opacityOf(material: Node | undefined): number | undefined {
  const p = props70(material);
  const o = toNumber(p.get("Opacity")?.[0]);
  if (o !== undefined) return clamp01(o);
  const t = toNumber(p.get("TransparencyFactor")?.[0]);
  return t !== undefined ? clamp01(1 - t) : undefined;
}

/** A part's colour from its material's diffuse colour (or the older "Diffuse"), 0..1 channels. */
function colourOf(material: Node | undefined): { r: number; g: number; b: number } | undefined {
  const p = props70(material);
  const v = p.get("DiffuseColor") ?? p.get("Diffuse");
  if (!v || v.length < 3) return undefined;
  const [r, g, b] = [toNumber(v[0]), toNumber(v[1]), toNumber(v[2])];
  if (r === undefined || g === undefined || b === undefined) return undefined;
  return { r: clamp01(r), g: clamp01(g), b: clamp01(b) };
}

/** The meshes of the objects, placed and split by material. */
/** How FBX's crease, 0 to 1, counts in levels of subdivision (Blender's squares it before writing it): 1 is sharp for good. */
const sharpness = (v: number): number => (v >= 1 ? Infinity : v > 0 ? v * 10 : 0);

/**
 * The smoothing a mesh record asks for, when the file shows it smoothed: Smoothness 2 (cage and smooth) or 3 (smooth)
 * with a preview level, and a boundary rule of 1 (corners stay) or 2 (corners round). ZBrush writes the same with rule
 * 0 on meshes it shows as they are, so those stay their cage.
 */
function smoothingOf(g: Node): { levels: number; keepCorners: boolean } | null {
  const value = (name: string): number => Number(pick(g.children, name)?.props[0] ?? 0);
  const rule = value("BoundaryRule");
  const levels = value("PreviewDivisionLevels");
  return value("Smoothness") >= 2 && levels >= 1 && rule >= 1 ? { levels, keepCorners: rule === 1 } : null;
}

/** A mesh record's creases: its edges' (named by their place in the polygon list) and its points'. */
function sharpOf(g: Node, pvi: ArrayLike<number>): { creases: [number, number, number][]; corners: [number, number][] } {
  const creases: [number, number, number][] = [];
  const corners: [number, number][] = [];
  const edges = listOf(g, "Edges");
  const byEdge = listOf(pick(g.children, "LayerElementEdgeCrease"), "EdgeCrease");
  if (edges && byEdge?.some((v) => v > 0)) {
    // each place's polygon's first place
    const start: number[] = [];
    for (let k = 0, first = 0; k < pvi.length; k++) {
      start.push(first);
      if (pvi[k] < 0) first = k + 1;
    }
    const vertex = (k: number): number => (pvi[k] < 0 ? -pvi[k] - 1 : pvi[k]);
    for (let e = 0; e < edges.length; e++) {
      const k = edges[e];
      const s = sharpness(byEdge[e]);
      if (s && Number.isInteger(k) && k >= 0 && k < pvi.length) creases.push([vertex(k), vertex(pvi[k] < 0 ? start[k] : k + 1), s]);
    }
  }
  const byPoint = listOf(pick(g.children, "LayerElementVertexCrease"), "VertexCrease");
  byPoint?.forEach((v, i) => {
    if (sharpness(v)) corners.push([i, sharpness(v)]);
  });
  return { creases, corners };
}

function meshesOf(records: Node[]): MeshFile {
  const top = legacyScene(records) ?? records;
  const objects = pick(top, "Objects")?.children ?? [];
  const byId = new Map<string, Node>();
  for (const o of objects) if (o.props.length) byId.set(idOf(o), o);

  // who hangs from whom, and each model's geometry and materials, in the order the connections give
  const parents = new Map<string, string>();
  // the Geometry records a Skin deformer hangs from: the meshes a skeleton moves
  const skinned = new Set<string>();
  const geometry = new Map<string, string[]>();
  const materials = new Map<string, string[]>();
  // each mesh's BlendShape deformers, and each of those deformers' channels
  const blends = new Map<string, string[]>();
  const channels = new Map<string, string[]>();
  // each model's node attributes (its lights, cameras and the like)
  const attributes = new Map<string, string[]>();
  const add = (m: Map<string, string[]>, k: string, v: string): void => {
    const list = m.get(k);
    if (list) list.push(v);
    else m.set(k, [v]);
  };
  // a texture's video (the record holding its image), and a material's diffuse texture (an OP link to DiffuseColor)
  const videoOf = new Map<string, string>();
  const diffuseOf = new Map<string, string>();
  for (const c of pick(top, "Connections")?.children ?? []) {
    // FBX 7 writes a connection as C, FBX 6 as Connect; both carry the type, the child and the parent
    if ((c.name !== "C" && c.name !== "Connect") || c.props.length < 3) continue;
    const child = String(c.props[1]);
    const parent = String(c.props[2]);
    if (c.props[0] === "OP") {
      if (c.props[3] === "DiffuseColor" && byId.get(child)?.name === "Texture" && byId.get(parent)?.name === "Material" && !diffuseOf.has(parent)) diffuseOf.set(parent, child);
      continue;
    }
    if (c.props[0] !== "OO") continue;
    const kind = byId.get(child)?.name;
    if (kind === "Geometry") add(geometry, parent, child);
    else if (kind === "Material") add(materials, parent, child);
    else if (kind === "Video" && byId.get(parent)?.name === "Texture" && !videoOf.has(parent)) videoOf.set(parent, child);
    else if (kind === "Model" && byId.get(parent)?.name === "Model" && !parents.has(child)) parents.set(child, parent);
    else if (kind === "NodeAttribute" && byId.get(parent)?.name === "Model") add(attributes, parent, child);
    else if (kind === "Deformer") {
      const deformer = classOf(byId.get(child) as Node);
      if (deformer === "Skin" && byId.get(parent)?.name === "Geometry") skinned.add(parent);
      else if (deformer === "BlendShape" && byId.get(parent)?.name === "Geometry") add(blends, parent, child);
      else if (deformer === "BlendShapeChannel") add(channels, parent, child);
    }
  }
  // the bind pose: each model's world matrix at bind time, from the BindPose record (FBX writes it column by column,
  // with the translation in the last four numbers, so it is turned to the row-major form the reader uses)
  const bindOf = new Map<string, M4>();
  for (const pose of objects) {
    if (pose.name !== "Pose" || String(pick(pose.children, "Type")?.props[0] ?? "") !== "BindPose") continue;
    for (const pn of pose.children) {
      if (pn.name !== "PoseNode") continue;
      const node = String(pick(pn.children, "Node")?.props[0] ?? "");
      const a = listOf(pn, "Matrix");
      if (!node || !a || a.length !== 16 || bindOf.has(node)) continue;
      const m: M4 = [];
      for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) m.push(a[4 * c + r]);
      bindOf.set(node, m);
    }
  }
  // FBX 6 keeps a mesh in its Model: the model is its own geometry
  for (const m of objects) if (m.name === "Model" && holdsMesh(m)) add(geometry, idOf(m), idOf(m));

  // the axes: FBX's up, front and coordinate axes with their signs, as vectors in the file's numbers
  // (FBX 6 writes GlobalSettings inside Objects)
  const settings = props70(pick(top, "GlobalSettings") ?? pick(objects, "GlobalSettings"));
  const axes = [integer(settings, "UpAxis", 1), integer(settings, "FrontAxis", 2), integer(settings, "CoordAxis", 0)];
  const usable = axes.every((a) => a >= 0 && a <= 2) && new Set(axes).size === 3;
  const [up, front, coord] = usable ? axes : [1, 2, 0];
  const sign = (name: string): number => (usable ? scalar(settings, name, 1) : 1);
  const right = axisVector(coord, sign("CoordAxisSign"));
  const upV = axisVector(up, sign("UpAxisSign"));
  const fwd = axisVector(front, sign("FrontAxisSign"));
  // +1 when the frame is right-handed; -1 when the file declares it left-handed
  const handed = dot(right, cross(upV, fwd));
  const yUp = up !== 2;
  // the output's axes, as rows of the file's numbers: right, then up (y or z), then front, turned round
  // when the frame is left-handed; each row set has a determinant of +1, so it turns the numbers, never mirrors them
  const rows: V3[] = yUp ? [right, upV, handed > 0 ? fwd : neg(fwd)] : [right, handed > 0 ? neg(fwd) : fwd, upV];
  const unit = scalar(settings, "UnitScaleFactor", 1);
  const frame = { mm: unit > 0 && Number.isFinite(unit) ? unit * 10 : 10, yUp };

  // whether any part is hidden in the file, which makes the hidden tag's class
  let anyHidden = false;
  // the textures and the hidden class the file's parts need, when it has any
  const extras = (): Pick<MeshFile, "textures" | "hiddenTags" | "lights"> => ({
    ...(textures.length ? { textures } : {}),
    ...(anyHidden ? { hiddenTags: [HIDDEN_TAG] } : {}),
    ...(lights.length ? { lights } : {}),
  });
  // a material's texture, when its diffuse texture carries its picture (Video Content): an index into `textures`
  const textures: MeshTexture[] = [];
  // the lights the models hold, in the frame the parts are (readModel), and the count of those that are not read
  const lights: MeshLight[] = [];
  const textureIndex = new Map<string, number | null>();
  // a Texture record's placement (its Translation, Rotation, Scaling and pivots), then the UV reader moved through it
  const texturePlacementOf = (tex: Node | undefined): TexturePlacement => {
    const p = props70(tex);
    const v3 = (name: string, fallback: TextureV3): TextureV3 => {
      const a = p.get(name);
      return a && a.length >= 3 ? [Number(a[0]), Number(a[1]), Number(a[2])] : fallback;
    };
    return {
      translation: v3("Translation", [0, 0, 0]),
      rotation: v3("Rotation", [0, 0, 0]),
      scaling: v3("Scaling", [1, 1, 1]),
      rotationPivot: v3("TextureRotationPivot", [0, 0, 0]),
      scalingPivot: v3("TextureScalingPivot", [0, 0, 0]),
    };
  };
  const placedUvs = (read: ((corner: number, vertex: number) => [number, number]) | undefined, tex: Node | undefined): ((corner: number, vertex: number) => [number, number]) | undefined => {
    const map = uvToTextureMap(texturePlacementOf(tex));
    if (!read || !map) return read;
    return (corner, vertex) => {
      const [u, v] = read(corner, vertex);
      return map(u, v);
    };
  };
  const textureOf = (materialId: string): number | undefined => {
    const known = textureIndex.get(materialId);
    if (known !== undefined) return known ?? undefined;
    let index: number | null = null;
    const tid = diffuseOf.get(materialId);
    const tex = tid !== undefined ? byId.get(tid) : undefined;
    const video = tid !== undefined ? byId.get(videoOf.get(tid) ?? "") : undefined;
    const bytes = pictureBytes(pick(video?.children ?? [], "Content"));
    if (tex && bytes) {
      const mime = pictureType(bytes);
      if (mime) {
        // Rodeo's textures tile, so a texture the file clamps is drawn repeated: said once, per material
        if (wrapOf(tex, "WrapModeU") === 1 || wrapOf(tex, "WrapModeV") === 1) skip("texture clamped in the file, drawn repeated");
        textures.push({ name: nameOf(tex), image: bytes, mime, size: 1000 / frame.mm });
        index = textures.length - 1;
      } else skip("texture image not in PNG or JPEG");
    } else if (tid !== undefined) skip("texture image not in the file");
    textureIndex.set(materialId, index);
    return index ?? undefined;
  };

  /**
   * Each model's frame, its parents' first. InheritType 1 (Normal) composes the whole transform, as the models did
   * before. Type 0 (RrSs, componentwise) takes the parent's scale component by component, and type 2 (Rrs) takes the
   * scale of the parent's scale source (not the parent's own), with the translation scaled by the parent's scale:
   * the rules ufbx's node transforms follow, checked on the Maya files that carry these types.
   */
  const frames = new Map<string, Frame>();
  const frameOf = (id: string, depth: number): Frame => {
    const known = frames.get(id);
    if (known) return known;
    const parent = parents.get(id);
    const above = parent !== undefined && depth < MAX_DEPTH ? frameOf(parent, depth + 1) : undefined;
    const m = byId.get(id);
    const own = vec(props70(m), "Lcl Scaling", [1, 1, 1]);
    const full = m ? localOf(m) : I4;
    const flat = m ? localOf(m, true) : I4;
    let f: Frame;
    // a mesh a skeleton moves is drawn where it was bound: the stored vertices are its bind shape, so Blender and the
    // FBX SDK place it at its bind pose, not at its current Lcl transform (a posed file's rest shape)
    const bind = (geometry.get(id) ?? []).some((g) => skinned.has(g)) ? bindOf.get(id) : undefined;
    if (bind) {
      f = { world: bind, unscaled: bind, inherit: own };
    } else if (!above) {
      f = { world: full, unscaled: flat, inherit: own };
    } else {
      const mode = integer(props70(m), "InheritType", 1);
      if (mode === 0 || mode === 2) {
        const scaleFrom = mode === 0 ? above : above.scaleFrom;
        const ps = scaleFrom?.inherit ?? [1, 1, 1];
        const s: V3 = [own[0] * ps[0], own[1] * ps[1], own[2] * ps[2]];
        const t: V3 = [flat[3] * above.inherit[0], flat[7] * above.inherit[1], flat[11] * above.inherit[2]];
        const moved = mul4(translate(t), linearOf(flat));
        f = { world: mul4(above.unscaled, mul4(moved, scaleOf(s))), unscaled: mul4(above.unscaled, moved), inherit: s, scaleFrom };
      } else {
        f = { world: mul4(above.world, full), unscaled: mul4(above.world, flat), inherit: own };
      }
    }
    frames.set(id, f);
    return f;
  };
  const worldOf = (id: string, depth: number): M4 => frameOf(id, depth).world;

  const parts: MeshPart[] = [];
  const skipped: Record<string, number> = {};
  const skip = (kind: string): void => {
    skipped[kind] = (skipped[kind] ?? 0) + 1;
  };
  // a Line or NURBS curve that no model holds is counted and not read; one a model holds comes in as lines, read once here
  const held = new Set([...geometry.values()].flat());
  for (const g of objects) {
    if (g.name !== "Geometry") continue;
    const kind = classOf(g);
    if (isCurveRecord(g)) {
      if (!held.has(idOf(g))) skip(kind === "Line" ? "line" : "curve or surface");
    } else if (kind === "Nurbs" || kind === "Patch") skip("curve or surface");
  }
  const curveReads = new Map<string, Polyline[] | undefined>();
  let anyCurve = false;
  for (const gids of geometry.values()) {
    for (const gid of gids) {
      const g = byId.get(gid);
      if (!g || curveReads.has(gid)) continue;
      if (isCurveRecord(g)) {
        const read = curvesOf(g);
        curveReads.set(gid, read);
        if (!read) skip(classOf(g) === "Line" ? "line not read" : "curve not read");
        else if (read.length) anyCurve = true;
      } else if (holdsMesh(g)) {
        // a mesh of edges alone comes in as lines, as a Line does
        const edges = edgesOf(g);
        if (!edges) continue;
        curveReads.set(gid, edges);
        if (edges.length) anyCurve = true;
      }
    }
  }

  // a mesh's vertices with its blend shapes added at the weights the file leaves them at (a channel's DeformPercent,
  // its shapes reaching in full at its FullWeights: between two of them they blend, as ufbx has it)
  const morphed = (gid: string, verts: Float64Array): Float64Array => {
    let out = verts;
    for (const blend of blends.get(gid) ?? []) {
      for (const cid of channels.get(blend) ?? []) {
        const channel = byId.get(cid) as Node;
        const percent = toNumber(pick(channel.children, "DeformPercent")?.props[0] ?? props70(channel).get("DeformPercent")?.[0]);
        if (!percent || !Number.isFinite(percent)) continue;
        // a shape is a Geometry that hangs from the channel
        const shapes = (geometry.get(cid) ?? []).map((x) => byId.get(x) as Node).filter((x) => classOf(x) === "Shape");
        if (!shapes.length) continue;
        const full = listOf(channel, "FullWeights");
        const weight = (i: number): number => full?.[i] ?? 100;
        let upper = 0;
        while (upper < shapes.length - 1 && percent > weight(upper)) upper++;
        const add = (i: number, factor: number): void => {
          const index = listOf(shapes[i], "Indexes");
          const moves = listOf(shapes[i], "Vertices");
          if (!index || !moves || !Number.isFinite(factor)) return;
          if (out === verts) out = Float64Array.from(verts);
          for (let k = 0; k < index.length && 3 * k + 2 < moves.length; k++) {
            const v = index[k];
            if (!Number.isInteger(v) || v < 0 || 3 * v + 2 >= out.length) continue;
            for (let j = 0; j < 3; j++) out[3 * v + j] += factor * moves[3 * k + j];
          }
        };
        if (upper === 0 || percent > weight(upper)) add(upper, percent / weight(upper));
        else {
          const t = (percent - weight(upper - 1)) / (weight(upper) - weight(upper - 1));
          add(upper - 1, 1 - t);
          add(upper, t);
        }
      }
    }
    return out;
  };

  // the faces the file's smoothed meshes may still have
  let room = SMOOTH_MAX_FACES;

  // one model's geometry as parts in `out`, placed by `place` (the file's numbers in), its rows `turn`ing it out
  const readModel = (m: Node, frame: M4, turn: readonly V3[], name: string, out: MeshPart[], lineOut: MeshLine[], lightOut: MeshLight[] | null): void => {
    const id = idOf(m);
    const hidden = hiddenModel(m);
    // the model's lights, placed by its own frame (no geometric offset: that belongs to the mesh)
    const held = (attributes.get(id) ?? []).map((a) => byId.get(a));
    // FBX 6 has no NodeAttribute for a light: its properties are in the Model itself, of class Light
    if (typeof m.props[0] === "string" && m.props[1] === "Light" && !held.length) held.push(m);
    for (const attr of held) {
      if (!attr || (attr !== m && classOf(attr) !== "Light")) continue;
      if (!lightOut) {
        skip("light in a component");
        continue;
      }
      const made = lightOf(attr, frame, turn, name, !hidden);
      if (typeof made === "string") skip(made);
      else {
        if (hidden) anyHidden = true;
        lightOut.push(made);
      }
    }
    const place = mul4(frame, geometricOf(m));
    // a mirrored placement (negative scale) and a left-handed frame each turn the faces round; both together cancel
    const flip = det3(place) * handed < 0;
    const A = applyRows(turn, place);
    for (const gid of geometry.get(id) ?? []) {
      const g = byId.get(gid);
      if (!g) continue;
      // a Line or NURBS curve comes in as lines, placed by the model's transform as its parts are, and hidden with it
      if (isCurveRecord(g) || curveReads.has(gid)) {
        for (const poly of curveReads.get(gid) ?? []) {
          const at: number[] = [];
          for (let k = 0; k < poly.points.length; k += 3) {
            const [x, y, z] = [poly.points[k], poly.points[k + 1], poly.points[k + 2]];
            at.push(A[0] * x + A[1] * y + A[2] * z + A[3], A[4] * x + A[5] * y + A[6] * z + A[7], A[8] * x + A[9] * y + A[10] * z + A[11]);
          }
          if (hidden) anyHidden = true;
          lineOut.push({ points: at, closed: poly.closed, ...(hidden ? { tag: HIDDEN_TAG } : {}) });
        }
        continue;
      }
      // a NURBS surface is tessellated into triangles, which are then read like a mesh's polygons
      const surface = g.name === "Geometry" && classOf(g) === "NurbsSurface";
      let verts: Float64Array | undefined;
      let pvi: Float64Array | number[] | undefined;
      if (surface) {
        const t = surfaceOf(g);
        if (!t) {
          skip("surface not read");
          continue;
        }
        verts = t.verts;
        pvi = t.pvi;
      } else {
        if (!holdsMesh(g)) continue;
        verts = listOf(g, "Vertices");
        pvi = listOf(g, "PolygonVertexIndex");
      }
      if (!verts || !pvi) continue;
      if (!surface) verts = morphed(gid, verts);
      const n = Math.floor(verts.length / 3);
      const pos = new Float64Array(3 * n);
      for (let k = 0; k < n; k++) {
        const x = verts[3 * k];
        const y = verts[3 * k + 1];
        const z = verts[3 * k + 2];
        pos[3 * k] = A[0] * x + A[1] * y + A[2] * z + A[3];
        pos[3 * k + 1] = A[4] * x + A[5] * y + A[6] * z + A[7];
        pos[3 * k + 2] = A[8] * x + A[9] * y + A[10] * z + A[11];
      }
      // a polygon's material is an index into the model's materials: one for all, or one each
      const layer = pick(g.children, "LayerElementMaterial");
      // a surface's triangles do not match its control points, so its per-polygon materials cannot be placed: one material for all
      const mapping = surface ? "AllSame" : String(pick(layer?.children ?? [], "MappingInformationType")?.props[0] ?? "AllSame");
      const indexes = listOf(layer, "Materials");
      const mats = materials.get(id) ?? [];
      const byMaterial = new Map<number, MeshPartDraft>();
      // a textured material's reader of (u, v) per corner, which is set when its part is made
      const uvReadOf = new Map<number, ((corner: number, vertex: number) => [number, number]) | undefined>();
      // the texture coordinates: the layers of the model, and a reader of each one's (u, v) per corner
      const uvLayers = surface ? [] : g.children.filter((c) => c.name === "LayerElementUV");
      const uvAt = new Map<Node, (corner: number, vertex: number) => [number, number]>();
      const uvOf = (set: string): ((corner: number, vertex: number) => [number, number]) | undefined => {
        const l = uvLayers.find((x) => String(pick(x.children, "Name")?.props[0] ?? "") === set) ?? uvLayers[0];
        if (!l) return undefined;
        let read = uvAt.get(l);
        if (!read) {
          read = uvReader(l);
          uvAt.set(l, read);
        }
        return read;
      };
      // the material of a polygon: its entry in the index list, which the mapping says is one for all polygons, one per
      // polygon, one per corner (the first corner's entry), or one per vertex (the first corner's vertex's entry).
      // `at` holds each corner's place in the polygon list, which is also its place in a per-corner UV index
      // (a corner that isn't a number, or is infinite, leaves no face to draw)
      const lost = (idx: number[]): boolean => idx.length < 3 || idx.some((c) => c >= n || !Number.isFinite(pos[3 * c] + pos[3 * c + 1] + pos[3 * c + 2]));
      const partOf = (idx: number[], poly: number, at: number[]): { part: MeshPartDraft; key: number } => {
        const slot = mapping === "AllSame" ? 0 : mapping === "ByPolygonVertex" ? at[0] : mapping === "ByVertice" || mapping === "ByVertex" ? idx[0] : poly;
        const key = !indexes || indexes.length === 0 ? -1 : Math.round(indexes[slot] ?? indexes[0]);
        let part = byMaterial.get(key);
        if (!part) {
          const materialId = mats[key] ?? "";
          const material = byId.get(materialId);
          const colour = colourOf(material);
          const opacity = opacityOf(material);
          const texture = textureOf(materialId);
          if (hidden) anyHidden = true;
          part = {
            name,
            faces: [],
            ...(hidden ? { tag: HIDDEN_TAG } : {}),
            ...(colour ? { color: colour } : {}),
            ...(opacity !== undefined && opacity < 1 ? { opacity } : {}),
            ...(texture !== undefined ? { texture, uvs: [] } : {}),
          };
          byMaterial.set(key, part);
          if (texture !== undefined) {
            // the texture's UV set is its UVSet property (Properties70 in FBX 7, a child record in older files)
            const tex = byId.get(diffuseOf.get(materialId) ?? "");
            const set = String(props70(tex).get("UVSet")?.[0] ?? pick(tex?.children ?? [], "UVSet")?.props[0] ?? "");
            uvReadOf.set(key, placedUvs(uvOf(set), tex));
          }
        }
        return { part, key };
      };
      // a face's texture coordinates, two numbers a corner
      const uvsOf = (key: number, idx: number[], at: number[]): number[] => {
        const read = uvReadOf.get(key);
        const flat: number[] = [];
        for (let k = 0; k < idx.length; k++) {
          const [u, v] = read ? read(at[k], idx[k]) : [0, 0];
          flat.push(u, v);
        }
        return flat;
      };
      // a face into its part: its corners as `points` places them, and their texture coordinates
      const put = (part: MeshPartDraft, corners: readonly (readonly number[])[], uvs: readonly number[] | null): void => {
        // a left-handed placement turns the corners round, and their texture coordinates with them
        const turnAt = (k: number): number => (flip ? corners.length - 1 - k : k);
        const face: number[] = [];
        for (let k = 0; k < corners.length; k++) {
          const c = corners[turnAt(k)];
          face.push(c[0], c[1], c[2]);
        }
        part.faces.push(face);
        if (part.uvs) {
          const flat: number[] = [];
          for (let k = 0; k < corners.length; k++) flat.push(uvs![2 * turnAt(k)], uvs![2 * turnAt(k) + 1]);
          part.uvs.push(flat);
        }
      };
      const pointAt = (c: number): number[] => [pos[3 * c], pos[3 * c + 1], pos[3 * c + 2]];
      const emit = (idx: number[], poly: number, at: number[]): void => {
        if (lost(idx)) return skip("bad face");
        const { part, key } = partOf(idx, poly, at);
        put(part, idx.map(pointAt), part.uvs ? uvsOf(key, idx, at) : null);
      };
      // a mesh the file shows smoothed is read whole first, then subdivided (@rodeo.build/geom/subdivide)
      const smoothing = surface ? null : smoothingOf(g);
      const cage: { idx: number[]; at: number[]; part: MeshPartDraft; key: number }[] = [];
      const take = smoothing
        ? (idx: number[], poly: number, at: number[]): void => {
            if (lost(idx)) return skip("bad face");
            cage.push({ idx, at, ...partOf(idx, poly, at) });
          }
        : emit;
      // polygons end at a negative index, which holds the last corner's index as ~i
      let corners: number[] = [];
      let places: number[] = [];
      let poly = 0;
      for (let k = 0; k < pvi.length; k++) {
        const v = pvi[k];
        places.push(k);
        if (v >= 0) {
          corners.push(v);
          continue;
        }
        corners.push(-v - 1);
        take(corners, poly++, places);
        corners = [];
        places = [];
      }
      if (corners.length) skip("bad face");
      if (smoothing && cage.length) {
        const sides = cage.reduce((sum, f) => sum + f.idx.length, 0);
        const levels = smoothLevels(sides, smoothing.levels, room);
        if (!levels) {
          skip("smooth mesh kept as its cage");
          for (const f of cage) put(f.part, f.idx.map(pointAt), f.part.uvs ? uvsOf(f.key, f.idx, f.at) : null);
        } else {
          room -= sides * 4 ** (levels - 1);
          const points: number[][] = [];
          for (let c = 0; c < n; c++) points.push(pointAt(c));
          const fine = subdivideMesh(
            {
              points,
              faces: cage.map((f) => f.idx),
              ...sharpOf(g, pvi),
              keepCorners: smoothing.keepCorners,
              uvs: cage.some((f) => f.part.uvs) ? cage.map((f) => (f.part.uvs ? uvsOf(f.key, f.idx, f.at) : f.idx.flatMap(() => [0, 0]))) : null,
            },
            levels,
          );
          fine.faces.forEach((f, k) => put(cage[fine.from[k]].part, f.map((c) => fine.points[c]), fine.uvs ? fine.uvs[k] : null));
        }
      }
      for (const p of byMaterial.values()) out.push(flatPart(p));
    }
  };

  // the models under each model, and those under none, in the order the file gives them
  const models = objects.filter((o) => o.name === "Model");
  const under = new Map<string, Node[]>();
  for (const m of models) {
    const p = parents.get(idOf(m)) ?? "";
    const list = under.get(p);
    if (list) list.push(m);
    else under.set(p, [m]);
  }
  // what a model is, wherever it stands: its geometries, materials and geometric offset, and the models under it, each where it stands in it
  const sigs = new Map<string, string>();
  const sigOf = (m: Node, depth: number): string => {
    const id = idOf(m);
    let sig = sigs.get(id);
    if (sig === undefined) {
      const kids = depth < MAX_DEPTH ? (under.get(id) ?? []) : [];
      const meshes = (geometry.get(id) ?? []).filter((g) => holdsMesh(byId.get(g)));
      const inner = kids.map((k) => `${key(localOf(k))}=${sigOf(k, depth + 1)}`);
      // one with no mesh in it or under it is nothing to repeat
      sig = meshes.length || inner.some((x) => !x.endsWith("=")) ? `${meshes.join(",")};${(materials.get(id) ?? []).join(",")};${key(geometricOf(m))};[${inner.join("|")}]` : "";
      sigs.set(id, sig);
    }
    return sig;
  };
  const repeats = new Map<string, number>();
  for (const m of models) {
    const sig = sigOf(m, 0);
    if (sig) repeats.set(sig, (repeats.get(sig) ?? 0) + 1);
  }
  // a file with repeated models, or with curves, comes back as a tree (z up, the curves as its top's lines)
  const tree = anyCurve || [...repeats.values()].some((n) => n >= 2);

  if (!tree) {
    for (const m of models) readModel(m, worldOf(idOf(m), 0), rows, nameOf(m), parts, [], lights);
    return { parts, skipped, frame, ...extras() };
  }

  // a tree is z up: the rows that turn the file's numbers to x, y and z with z up
  const zRows: V3[] = yUp ? [rows[0], neg(rows[2]), rows[1]] : rows;
  const Z: M4 = [...zRows[0], 0, ...zRows[1], 0, ...zRows[2], 0, 0, 0, 0, 1];
  const Zt = transpose3(Z);
  const symbols: MeshTree["symbols"] = [];
  const made = new Map<string, number>();
  const instances: MeshTreeInstance[] = [];
  const repeated = (sig: string): boolean => sig !== "" && (repeats.get(sig) ?? 0) >= 2;
  // the lines of the top level, and of the symbol being made, which the parts of the same models go with
  const topLines: MeshLine[] = [];
  // the first geometry's name in a model or under it, which names its symbol
  const geometryName = (m: Node, depth: number): string | undefined => {
    const g = (geometry.get(idOf(m)) ?? []).map((x) => byId.get(x)).find((x) => holdsMesh(x));
    if (g) return nameOf(g);
    if (depth >= MAX_DEPTH) return undefined;
    for (const k of under.get(idOf(m)) ?? []) {
      const name = geometryName(k, depth + 1);
      if (name) return name;
    }
    return undefined;
  };
  // an instance of symbol `k` placed by `at` (the file's numbers), named after its model unless that only repeats the symbol's name
  const instanceOf = (m: Node, k: number, at: M4): MeshTreeInstance => {
    const own = nameOf(m);
    return { symbol: k, matrix: placementOf(chain(Z, at, Zt)), ...(own && own !== symbols[k].name ? { name: own } : {}) };
  };
  // a repeated model as a symbol, in its own frame: its geometry and the models under it, those that
  // repeat more often than it does (not only as often, being in it) placing symbols of their own
  const symbolFor = (m: Node, sig: string): number => {
    const known = made.get(sig);
    if (known !== undefined) return known;
    const content: MeshTreeNode = { parts: [], groups: [], instances: [] };
    const name = geometryName(m, 0) || nameOf(m) || "Model";
    const lines: MeshLine[] = [];
    // a model in the symbol, relative to the repeated model's own world (the placement the instance gives it)
    const base = worldOf(idOf(m), 0);
    const baseInverse = invAffine(base);
    const fill = (n: Node, frame: M4, ownName: string, depth: number): void => {
      readModel(n, frame, zRows, ownName, content.parts, lines, null);
      if (depth >= MAX_DEPTH) return;
      for (const c of under.get(idOf(n)) ?? []) {
        const at = baseInverse ? mul4(baseInverse, worldOf(idOf(c), 0)) : mul4(frame, localOf(c));
        const inner = sigOf(c, 0);
        if (repeated(inner) && (repeats.get(inner) ?? 0) > (repeats.get(sig) ?? 0)) content.instances.push(instanceOf(c, symbolFor(c, inner), at));
        else fill(c, at, nameOf(c), depth + 1);
      }
    };
    // its own geometry stays unnamed: named as the symbol, the drawing would make it "name 2"
    fill(m, I4, "", 0);
    symbols.push({ name, content: { ...content, parts: content.parts.filter((p) => faceCount(p) > 0), ...(lines.length ? { lines } : {}) } });
    made.set(sig, symbols.length - 1);
    return symbols.length - 1;
  };
  // the topmost model of each repeat places its symbol; the rest of the models are parts where they stand
  const visit = (m: Node, depth: number): void => {
    const sig = sigOf(m, 0);
    if (repeated(sig)) {
      instances.push(instanceOf(m, symbolFor(m, sig), worldOf(idOf(m), 0)));
      return;
    }
    readModel(m, worldOf(idOf(m), 0), zRows, nameOf(m), parts, topLines, lights);
    if (depth < MAX_DEPTH) for (const k of under.get(idOf(m)) ?? []) visit(k, depth + 1);
  };
  for (const m of under.get("") ?? []) visit(m, 0);
  const topNode: MeshTreeNode = { ...treeTop(parts.filter((p) => faceCount(p) > 0), instances), ...(topLines.length ? { lines: topLines } : {}) };
  return { parts: [], skipped, frame: { mm: frame.mm, yUp: false }, tree: { symbols, top: topNode }, ...extras() };
}

/**
 * A Light node attribute as a light in the frame its model is placed in (`frame`, the file's numbers) and turned by
 * `turn` into the output frame. LightType 0 is a point, 1 a directional and 2 a spot; 3 (area) and other types are
 * not read, and their reason is returned. The light's position is its model's origin. It shines along its model's
 * local -Y, which is where ufbx (and the FBX lights of Maya and MotionBuilder) aim a light, turned by the model's
 * rotation and not its scale. Intensity is a percentage (100 is 1). A spot's cone comes from HotSpot or InnerAngle
 * (the inner cone) and from Cone angle, ConeAngle or OuterAngle (the outer one), in degrees, each full: `beam` and
 * `spread`. CastLight 0 switches the light off. A light in a hidden model is hidden with its model.
 */
function lightOf(attr: Node, frame: M4, turn: readonly V3[], name: string, visible: boolean): MeshLight | string {
  const p = props70(attr);
  const type = integer(p, "LightType", 0);
  const kind = type === 0 ? "point" : type === 1 ? "directional" : type === 2 ? "spot" : null;
  if (!kind) return type === 3 ? "area light" : "light of unknown type";
  const c = vec(p, "Color", [1, 1, 1]);
  const col = [frame[1], frame[5], frame[9]];
  const len = Math.hypot(col[0], col[1], col[2]);
  // local -Y in the file's numbers, unscaled, then turned by the rows
  const down: V3 = len > 0 ? [-col[0] / len, -col[1] / len, -col[2] / len] : [0, -1, 0];
  const dir = (turn as V3[]).map((r) => dot(r, down)) as V3;
  const at = applyRows(turn, frame);
  const intensity = Math.max(0, scalar(p, "Intensity", 100) / 100);
  const degrees = (v: number): number => (Number.isFinite(v) && v > 0 ? (v * Math.PI) / 180 : 0);
  const inner = degrees(scalar(p, "InnerAngle", scalar(p, "HotSpot", 0)));
  const outer = degrees(scalar(p, "OuterAngle", scalar(p, "ConeAngle", scalar(p, "Cone angle", 0))));
  const cast = integer(p, "CastLight", 1) !== 0;
  return {
    kind,
    name,
    on: cast && visible,
    brightness: intensity,
    at: [at[3], at[7], at[11]],
    ...(kind !== "point" && len > 0 ? { direction: dir } : {}),
    color: { r: clamp01(c[0]), g: clamp01(c[1]), b: clamp01(c[2]) },
    ...(kind === "spot" && outer > 0 ? { spread: outer, beam: Math.min(inner, outer) } : {}),
    ...(!visible ? { tag: HIDDEN_TAG } : {}),
  };
}

/** A matrix as text that tells the same placements apart, to a part in a billion. */
function key(m: M4): string {
  return m.map((v) => (Math.abs(v) < 1e-12 ? "0" : String(Number(v.toPrecision(9))))).join(" ");
}


