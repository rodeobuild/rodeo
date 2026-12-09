// FBX export, the writing side (no DOM): a binary FBX file that Blender, 3ds Max, Maya, Revit,
// SketchUp, Unity and Unreal read, in version 7.2, 7.3, 7.4 (the default), 7.5 or 7.7. The versions
// differ only in the record layout: from 7.5 the record counts are 64-bit and the null record that
// ends a list is 25 bytes, not 13. The node tree (Geometry 124, Model 232, Material 102 and so on) is
// the same in all of them, as the FBX 2013 and 2020 samples that Autodesk and ufbx wrote show.
// It is y up in centimetres (UnitScaleFactor 1), so the drawing's
// millimetres, z up, become x, z, -y over 10. Each design layer is a Null model; under it, a Mesh model
// per object, whose triangles are one Geometry with its vertices shared by position and its polygons
// given a material each. A symbol's objects are Geometries made once, named after the symbol: each
// instance is a model placed by its translation, rotation and scale that shares them, a Mesh model
// when the symbol is one object, else a Null holding a Mesh model for each object and the instances
// in it. An instance its scale can't say (one sheared) has its faces written as an object's are. A
// Phong material (diffuse colour, opacity) is made for each distinct colour and
// opacity and connected to every model that uses it. Textures, normals, UVs, edges and animation are not
// written. The records and the footer follow Blender's own binary writer, with arrays stored raw, the
// times in UTC, and the file id derived from the time, so the same drawing at the same time gives the
// same bytes.
//
// Writing is two steps. gatherFbx reads the drawing (its layers, objects, symbols, placements and
// the bakes of the instances a scale can't place) into plain data, an FbxScene. fbxBytes makes the file
// from that data alone, and fbx.wasm (../rust, operation 1) does the same from the same data to the bit:
// exportFbx gives the module's bytes when it is in use, else fbxBytes' (the TypeScript is the reference).

import { NO_WASM } from "@rodeo.build/format";
import { bakeSymbol, type Model3D, type ModelObject, type ModelPiece } from "@rodeo.build/vwx/scene3d";
import { wasm } from "./wasm.ts";

/** A property of a record, typed for the binary writer. */
type Prop =
  | { t: "I"; v: number }
  | { t: "L"; v: bigint }
  | { t: "D"; v: number }
  | { t: "C"; v: boolean }
  | { t: "S" | "R"; v: Uint8Array }
  | { t: "d"; v: Float64Array }
  | { t: "i"; v: Int32Array };

/** A record: its name, its properties and the records inside it; `size` and `plen` are set by `layout`. */
interface Rec {
  /** the name, as bytes */
  name: Uint8Array;
  /** its properties, in order */
  props: Prop[];
  /** the records inside it, in order */
  children: Rec[];
  /** its whole length in bytes, from its end offset back to its start, including the null records that follow it */
  size: number;
  /** the length of its properties in bytes */
  plen: number;
}

/** A mesh as the writer takes it, in centimetres and y up. */
interface Mesh {
  /** the vertices' x, y, z, shared by position */
  verts: Float64Array;
  /** each triangle's corner indices, the last of each as ~i */
  polys: Int32Array;
  /** each triangle's material, an index into `materials` */
  matOf: Int32Array;
  /** the object's materials, in the order `matOf` indexes them */
  materials: Material[];
}

/** A colour and opacity as a material. */
interface Material {
  /** the key that tells the same colour and opacity apart: "rrggbb/opacity" */
  key: string;
  /** "#rrggbb" in lower case */
  colour: string;
  /** 0..1 */
  opacity: number;
}

/** The FBX versions exportFbx writes, oldest first: 7.2 (FBX 2012) to 7.7 (FBX 2020). */
export const FBX_VERSIONS = ["7.2", "7.3", "7.4", "7.5", "7.7"] as const;
export type FbxVersion = (typeof FBX_VERSIONS)[number];
/** The version written when none is asked for. */
export const FBX_DEFAULT: FbxVersion = "7.4";
/** The file version each id writes, the u32 after the magic. */
const FILE_VERSIONS: Record<FbxVersion, number> = { "7.2": 7200, "7.3": 7300, "7.4": 7400, "7.5": 7500, "7.7": 7700 };
const enc = new TextEncoder();
const MAGIC = [...enc.encode("Kaydara FBX Binary"), 0x20, 0x20, 0x00, 0x1a, 0x00];
const FOOTER_ID = [0xfa, 0xbc, 0xab, 0x09, 0xd0, 0xc8, 0xd4, 0x66, 0xb1, 0x76, 0xfb, 0x83, 0x1c, 0xf7, 0x26, 0x7e];
const FOOTER_MAGIC = [0xf8, 0x5a, 0x8c, 0x6a, 0xde, 0xf5, 0xd9, 0x7e, 0xec, 0xe9, 0x0c, 0xe3, 0x75, 0x8f, 0x29, 0x0b];
/** The suffixes that tell a record's name from its class, as bytes. */
const SUFFIX_MODEL = enc.encode("\u0000\u0001Model");
const SUFFIX_GEOMETRY = enc.encode("\u0000\u0001Geometry");
const SUFFIX_MATERIAL = enc.encode("\u0000\u0001Material");

/**
 * The drawing as the writer's pure step takes it: plain data, no drawing in it. Names are bytes (cleaned, UTF-8),
 * colours are 24-bit numbers, and an object is a node in `objects`, referred to by its index wherever a layer or a
 * symbol lists it. fbx.wasm reads the same fields, so the file is the same from either.
 */
export interface FbxScene {
  /** the time the file is stamped with, as Date.getTime gives it */
  now: number;
  /** the file version, 7200 to 7700 */
  fileVersion: number;
  /** every object the layers and the symbols placed, each once */
  objects: FbxNode[];
  /** the symbols placed, by their index in the model (null where none is placed) */
  symbols: (FbxSymbol | null)[];
  /** the design layers, in the drawing's order */
  layers: FbxLayer[];
}

/** An object: how it is placed, and its own pieces (or those of its bake). */
export interface FbxNode {
  /** its cleaned name, as bytes ("Object" when none) */
  name: Uint8Array;
  /** the groups it is in, the top-level one first; `key` tells the groups' ids apart (the same key, the same group) */
  groups: { key: number; name: Uint8Array }[];
  /** whether the object is a symbol instance (its own triangles are then not its geometry) */
  inst: boolean;
  /** 0: its own pieces are its geometry; 1: a symbol placed by `trs`; 2: a symbol baked into `pieces` */
  kind: 0 | 1 | 2;
  /** kind 1: the symbol placed (an index into `symbols`) */
  symbol: number;
  /** kind 1: the translation (cm), the XYZ Euler angles (degrees) and the scale, nine numbers */
  trs: Float64Array | null;
  /** kind 0 and 2: the pieces the object's geometry is made of */
  pieces: FbxPiece[];
}

/** One piece of an object: its colour and opacity (clamped to 0..1) and its triangles (mm, z up, nine floats each). */
export interface FbxPiece {
  /** the colour as a 24-bit number (0xrrggbb) */
  rgb: number;
  /** 0..1 */
  opacity: number;
  /** nine floats per triangle, three corners of x, y, z */
  tris: Float32Array;
}

/** A symbol: its cleaned name and its objects, by index in `FbxScene.objects` (an object may be listed twice). */
export interface FbxSymbol {
  name: Uint8Array;
  objects: number[];
}

/** A design layer: its cleaned name and its objects, by index in `FbxScene.objects`. */
export interface FbxLayer {
  name: Uint8Array;
  objects: number[];
}

/** A property of a record, typed for the binary writer. */
const int = (v: number): Prop => ({ t: "I", v });
const long = (v: number | bigint): Prop => ({ t: "L", v: BigInt(v) });
const dbl = (v: number): Prop => ({ t: "D", v });
const flag = (v: boolean): Prop => ({ t: "C", v });
const str = (v: string | Uint8Array): Prop => ({ t: "S", v: typeof v === "string" ? enc.encode(v) : v });
const raw = (v: Uint8Array): Prop => ({ t: "R", v });
const dbls = (v: Float64Array): Prop => ({ t: "d", v });
const ints = (v: Int32Array): Prop => ({ t: "i", v });

function rec(name: string, props: Prop[] = [], children: Rec[] = []): Rec {
  return { name: enc.encode(name), props, children, size: 0, plen: 0 };
}

/** A Properties70 entry: its name, type, label and flags, then its values. */
function entry(name: string, type: string, label: string, flags: string, values: Prop[]): Rec {
  return rec("P", [str(name), str(type), str(label), str(flags), ...values]);
}

/** The bytes a property takes, its type code included. */
function propSize(p: Prop): number {
  switch (p.t) {
    case "I":
      return 5;
    case "L":
    case "D":
      return 9;
    case "C":
      return 2;
    case "S":
    case "R":
      return 5 + p.v.length;
    case "d":
      return 13 + 8 * p.v.length;
    case "i":
      return 13 + 4 * p.v.length;
  }
}

/** Writes a property at `at`, returning where the next one starts. */
function writeProp(dv: DataView, out: Uint8Array, at: number, p: Prop): number {
  out[at] = p.t.charCodeAt(0);
  const q = at + 1;
  switch (p.t) {
    case "I":
      dv.setInt32(q, p.v, true);
      return q + 4;
    case "L":
      dv.setBigInt64(q, p.v, true);
      return q + 8;
    case "D":
      dv.setFloat64(q, p.v, true);
      return q + 8;
    case "C":
      out[q] = p.v ? 1 : 0;
      return q + 1;
    case "S":
    case "R":
      dv.setUint32(q, p.v.length, true);
      out.set(p.v, q + 4);
      return q + 4 + p.v.length;
    case "d":
    case "i": {
      // an array: its length, its encoding (0, raw), the bytes that follow, then them
      const n = p.v.length;
      const bytes = p.t === "d" ? 8 * n : 4 * n;
      dv.setUint32(q, n, true);
      dv.setUint32(q + 4, 0, true);
      dv.setUint32(q + 8, bytes, true);
      for (let k = 0; k < n; k++) {
        if (p.t === "d") dv.setFloat64(q + 12 + 8 * k, p.v[k], true);
        else dv.setInt32(q + 12 + 4 * k, p.v[k], true);
      }
      return q + 12 + bytes;
    }
  }
}

/**
 * The bytes of a record's header before its name: its end offset, property count and property list
 * length, each a 32-bit word before 7.5 and a 64-bit one from it (the name's length is a byte after).
 */
const headerOf = (wide: boolean): number => (wide ? 24 : 12);

/** The bytes of a null record, which ends a list of records: a header of zeros and a name length of 0. */
const nullOf = (wide: boolean): number => headerOf(wide) + 1;

/** Writes a record's count, a 32-bit or a 64-bit word at `at`. */
function putWord(dv: DataView, at: number, v: number, wide: boolean): void {
  if (wide) dv.setBigUint64(at, BigInt(v), true);
  else dv.setUint32(at, v, true);
}

/**
 * Sizes a record and those inside it, as Blender's writer lays them out: a record with children is
 * followed by a null record; one with no properties and no children is too, unless it is the last
 * of its list. The size is the record's whole length, so the next sibling starts after it.
 */
function layout(r: Rec, last: boolean, wide: boolean): number {
  let plen = 0;
  for (const p of r.props) plen += propSize(p);
  let size = nullOf(wide) + r.name.length + plen;
  r.plen = plen;
  if (r.children.length) {
    for (let i = 0; i < r.children.length; i++) size += layout(r.children[i], i === r.children.length - 1, wide);
    size += nullOf(wide);
  } else if (r.props.length === 0 && !last) size += nullOf(wide);
  r.size = size;
  return size;
}

function writeRec(dv: DataView, out: Uint8Array, at: number, r: Rec, wide: boolean): void {
  const word = wide ? 8 : 4;
  putWord(dv, at, at + r.size, wide);
  putWord(dv, at + word, r.props.length, wide);
  putWord(dv, at + 2 * word, r.plen, wide);
  const head = headerOf(wide);
  out[at + head] = r.name.length;
  out.set(r.name, at + head + 1);
  let p = at + head + 1 + r.name.length;
  for (const pr of r.props) p = writeProp(dv, out, p, pr);
  // the children follow; the null record after them is zeros already
  let q = p;
  for (const c of r.children) {
    writeRec(dv, out, q, c, wide);
    q += c.size;
  }
}

/** "#rrggbb" as three 0..1 channels. */
function rgbOf(colour: string): [number, number, number] {
  const n = parseInt(colour.replace("#", "").slice(0, 6), 16);
  if (!Number.isFinite(n)) return [0.8, 0.8, 0.8];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** A piece's colour and opacity as a material, the colour as "#rrggbb" in lower case. */
function materialOf(rgb: number, opacity: number): Material {
  const hex = rgb.toString(16).padStart(6, "0");
  return { key: `${hex}/${opacity}`, colour: `#${hex}`, opacity };
}

/** Clamps an opacity to 0..1, and reads one that is not a number as opaque. */
function opacityOf(opacity: number): number {
  return Number.isFinite(opacity) ? Math.min(1, Math.max(0, opacity)) : 1;
}

/** A name readers accept: no control characters (a NUL separates the name from its class), else the fallback. */
function cleanName(s: string, fallback: string): string {
  return s.replace(/[\u0000-\u001f]/g, " ").trim() || fallback;
}

/**
 * An object's triangles as one mesh: vertices shared by position (in centimetres, y up), each
 * triangle's corners as ~i for its last. Degenerate triangles are dropped; null when none is left.
 */
function meshOf(pieces: readonly FbxPiece[]): Mesh | null {
  const verts: number[] = [];
  const index = new Map<string, number>();
  const polys: number[] = [];
  const matOf: number[] = [];
  const materials: Material[] = [];
  const local = new Map<string, number>();
  for (const piece of pieces) {
    const t = piece.tris;
    if (t.length < 9) continue;
    const m = materialOf(piece.rgb, piece.opacity);
    let at = local.get(m.key);
    if (at === undefined) {
      at = materials.length;
      materials.push(m);
      local.set(m.key, at);
    }
    for (let i = 0; i + 8 < t.length; i += 9) {
      const corner = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        const o = i + 3 * k;
        // z up, mm to y up, cm: (x, y, z) becomes (x, z, -y) / 10
        // (0 - v) rather than -v, so a zero is written as +0
        const x = t[o] / 10;
        const y = t[o + 2] / 10;
        const z = (0 - t[o + 1]) / 10;
        const key = `${x},${y},${z}`;
        let v = index.get(key);
        if (v === undefined) {
          v = index.size;
          index.set(key, v);
          verts.push(x, y, z);
        }
        corner[k] = v;
      }
      if (corner[0] === corner[1] || corner[1] === corner[2] || corner[0] === corner[2]) continue;
      polys.push(corner[0], corner[1], ~corner[2]);
      matOf.push(at);
    }
  }
  if (!polys.length) return null;
  return { verts: Float64Array.from(verts), polys: Int32Array.from(polys), matOf: Int32Array.from(matOf), materials };
}

/** Where a model sits in its parent: a translation (cm), XYZ Euler angles (degrees) and a scale. */
interface Trs {
  t: [number, number, number];
  r: [number, number, number];
  s: [number, number, number];
}

const NO_MOVE: Trs = { t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1] };

/**
 * A placement's 12 numbers (the images of the drawing's axes, then where the origin goes, mm, z up)
 * as FBX's T · R · S in its y-up centimetres, R turning x, then y, then z; null when it shears or
 * squashes an axis flat, which no scale says.
 */
function trsOf(m: readonly number[]): Trs | null {
  // z up to y up turns (x, y, z) into (x, z, -y): the axes' images and the offset turned so, as columns
  const turn = (v: readonly number[]): [number, number, number] => [v[0], v[2], 0 - v[1]];
  const ex = turn(m.slice(0, 3));
  const ey = turn(m.slice(3, 6));
  const ez = turn(m.slice(6, 9));
  // in y-up numbers the drawing's x, y and z axes are FBX's x, -z and y: its own axes' images
  const cols = [ex, ez, [0 - ey[0], 0 - ey[1], 0 - ey[2]]];
  const len = cols.map((c) => Math.hypot(c[0], c[1], c[2]));
  if (len.some((l) => !(l > 1e-12))) return null;
  const unit = cols.map((c, i) => c.map((v) => v / len[i]));
  const dot = (a: number[], b: number[]): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  if (Math.abs(dot(unit[0], unit[1])) > 1e-6 || Math.abs(dot(unit[0], unit[2])) > 1e-6 || Math.abs(dot(unit[1], unit[2])) > 1e-6) return null;
  // a mirror is a negative scale on z, which leaves a rotation
  const [a, b, c] = unit;
  const det = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  if (det < 0) {
    len[2] = -len[2];
    unit[2] = unit[2].map((v) => 0 - v);
  }
  // R = Rz · Ry · Rx, its columns the unit images; R[row][col] = unit[col][row]
  const R = (row: number, col: number): number => unit[col][row];
  const deg = 180 / Math.PI;
  const sy = Math.max(-1, Math.min(1, -R(2, 0)));
  const y = Math.asin(sy);
  let x: number;
  let z: number;
  if (Math.abs(sy) < 1 - 1e-9) {
    x = Math.atan2(R(2, 1), R(2, 2));
    z = Math.atan2(R(1, 0), R(0, 0));
  } else {
    // straight up or down: the turns about x and z are one, all given to x
    x = Math.atan2(-R(1, 2), R(1, 1));
    z = 0;
  }
  const t = turn(m.slice(9, 12));
  return { t: [t[0] / 10, t[1] / 10, t[2] / 10], r: [x * deg, y * deg, z * deg], s: [len[0], len[1], len[2]] };
}

/** A Model: a Null for a layer, a group or a symbol's instance, a Mesh for an object; placed by `at` in its parent. */
function modelRec(id: bigint, name: Uint8Array, kind: "Null" | "Mesh", at: Trs = NO_MOVE): Rec {
  return rec("Model", [long(id), str(joined(name, SUFFIX_MODEL)), str(kind)], [
    rec("Version", [int(232)]),
    rec("Properties70", [], [
      entry("Lcl Translation", "Lcl Translation", "", "A", at.t.map(dbl)),
      entry("Lcl Rotation", "Lcl Rotation", "", "A", at.r.map(dbl)),
      entry("Lcl Scaling", "Lcl Scaling", "", "A", at.s.map(dbl)),
      entry("Visibility", "Visibility", "", "A", [dbl(1)]),
      entry("InheritType", "enum", "", "", [int(1)]),
    ]),
    rec("MultiLayer", [int(0)]),
    rec("MultiTake", [int(0)]),
    rec("Shading", [flag(true)]),
    rec("Culling", [str("CullingOff")]),
  ]);
}

/** A Geometry: its vertices and polygons, and a material index for each polygon. */
function geometryRec(id: bigint, name: Uint8Array, mesh: Mesh): Rec {
  return rec("Geometry", [long(id), str(joined(name, SUFFIX_GEOMETRY)), str("Mesh")], [
    rec("GeometryVersion", [int(124)]),
    rec("Vertices", [dbls(mesh.verts)]),
    rec("PolygonVertexIndex", [ints(mesh.polys)]),
    rec("LayerElementMaterial", [int(0)], [
      rec("Version", [int(101)]),
      rec("Name", [str("")]),
      rec("MappingInformationType", [str("ByPolygon")]),
      rec("ReferenceInformationType", [str("IndexToDirect")]),
      rec("Materials", [ints(mesh.matOf)]),
    ]),
    rec("Layer", [int(0)], [
      rec("Version", [int(100)]),
      rec("LayerElement", [], [rec("Type", [str("LayerElementMaterial")]), rec("TypedIndex", [int(0)])]),
    ]),
  ]);
}

/** A Phong material: its diffuse colour, its opacity and the transparency that is left. */
function materialRec(id: bigint, name: string, m: Material): Rec {
  const [r, g, b] = rgbOf(m.colour);
  return rec("Material", [long(id), str(joined(enc.encode(name), SUFFIX_MATERIAL)), str("")], [
    rec("Version", [int(102)]),
    rec("ShadingModel", [str("phong")]),
    rec("MultiLayer", [int(0)]),
    rec("Properties70", [], [
      entry("DiffuseColor", "Color", "", "A", [dbl(r), dbl(g), dbl(b)]),
      entry("Opacity", "double", "Number", "", [dbl(m.opacity)]),
      entry("TransparencyFactor", "double", "Number", "", [dbl(1 - m.opacity)]),
    ]),
  ]);
}

/** A connection: the child is connected to the parent (0 is the scene). */
function connect(child: bigint, parent: bigint): Rec {
  return rec("C", [str("OO"), long(child), long(parent)]);
}

/** Sixteen bytes of a file id, from the time it is written (a linear congruential generator). */
function fileIdOf(ms: number): Uint8Array {
  const out = new Uint8Array(16);
  let seed = (ms >>> 0) ^ 0x2545f491;
  for (let i = 0; i < 16; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    out[i] = seed >>> 24;
  }
  return out;
}

/** Two byte strings made one. */
function joined(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

/** A "#rrggbb" colour's 24-bit number; black when it is not one. */
function rgbIntOf(colour: string): number {
  const hex = /^#?([0-9a-f]{6})/i.exec(colour)?.[1];
  return hex ? parseInt(hex, 16) : 0xcccccc;
}

/**
 * The drawing's 3D as the writer's pure step takes it (see FbxScene): its layers and objects, each object's
 * placement and pieces, and the symbols the layers place, with each instance a scale can't place baked. Only the
 * symbols that are placed are gathered.
 */
export function gatherFbx(model: Model3D, now: number, fileVersion: number): FbxScene {
  const index = new Map<ModelObject, number>();
  const objects: FbxNode[] = [];
  const keys = new Map<string, number>();
  const symbols: (FbxSymbol | null)[] = (model.symbols ?? []).map(() => null);
  const piecesOf = (pieces: readonly ModelPiece[]): FbxPiece[] =>
    pieces.map((p) => ({ rgb: rgbIntOf(p.color), opacity: opacityOf(p.opacity), tris: p.triangles }));
  // a symbol's objects, gathered the first time one of its instances is placed (a symbol that places itself is cut off here)
  const ensureSymbol = (k: number): void => {
    if (symbols[k]) return;
    const sym = model.symbols![k]!;
    const entry: FbxSymbol = { name: enc.encode(cleanName(sym.name, "Symbol")), objects: [] };
    symbols[k] = entry;
    for (const o of sym.objects) entry.objects.push(nodeOf(o));
  };
  const nodeOf = (obj: ModelObject): number => {
    const known = index.get(obj);
    if (known !== undefined) return known;
    const i = objects.length;
    index.set(obj, i);
    const groups = (obj.groups ?? []).map((g) => {
      let key = keys.get(g.id);
      if (key === undefined) {
        key = keys.size;
        keys.set(g.id, key);
      }
      return { key, name: enc.encode(cleanName(g.name, "Group")) };
    });
    const node: FbxNode = { name: enc.encode(cleanName(obj.name, "Object")), groups, inst: !!obj.instance, kind: 0, symbol: -1, trs: null, pieces: [] };
    objects.push(node);
    const k = obj.instance?.symbol;
    const symbol = k === undefined ? undefined : model.symbols?.[k];
    const at = symbol ? trsOf(obj.instance!.matrix) : null;
    if (k !== undefined && symbol && at) {
      node.kind = 1;
      node.symbol = k;
      node.trs = Float64Array.from([...at.t, ...at.r, ...at.s]);
      ensureSymbol(k);
    } else if (k !== undefined && symbol) {
      node.kind = 2;
      node.pieces = piecesOf(bakeSymbol(model, k, obj.instance!.matrix));
    } else {
      node.kind = 0;
      node.pieces = piecesOf(obj.pieces);
    }
    return i;
  };
  const layers = model.layers.map((layer) => ({ name: enc.encode(cleanName(layer.name, "Layer")), objects: layer.objects.map((o) => nodeOf(o)) }));
  return { now, fileVersion, objects, symbols, layers };
}

/**
 * The FBX file of a gathered scene: the pure step, which fbx.wasm does the same from. It writes the same bytes
 * for the same scene whatever the engine.
 */
export function fbxBytes(scene: FbxScene): Uint8Array {
  const fileVersion = scene.fileVersion;
  const wide = fileVersion >= 7500;
  let last = 1000n;
  const id = (): bigint => {
    last += 1n;
    return last;
  };
  const objects: Rec[] = [];
  const conns: Rec[] = [];
  const materials = new Map<string, { id: bigint; m: Material }>();
  let nModels = 0;
  let nGeoms = 0;
  // a model's materials, connected in the order its material indexes count them
  const connectMaterials = (mesh: Mesh, modelId: bigint): void => {
    for (const m of mesh.materials) {
      let mat = materials.get(m.key);
      if (!mat) {
        mat = { id: id(), m };
        materials.set(m.key, mat);
      }
      conns.push(connect(mat.id, modelId));
    }
  };
  // a Mesh model under `parent` showing a Geometry
  const meshModel = (name: Uint8Array, parent: bigint, geomId: bigint, mesh: Mesh, at?: Trs): void => {
    const modelId = id();
    objects.push(modelRec(modelId, name, "Mesh", at));
    nModels++;
    conns.push(connect(modelId, parent), connect(geomId, modelId));
    connectMaterials(mesh, modelId);
  };
  // the objects in groups under a null for each group, made the first time, under `root`
  const grouper = (root: bigint): ((obj: FbxNode) => bigint) => {
    const groups = new Map<number, bigint>();
    return (obj) => {
      let parent = root;
      for (const g of obj.groups) {
        let groupId = groups.get(g.key);
        if (groupId === undefined) {
          groupId = id();
          groups.set(g.key, groupId);
          objects.push(modelRec(groupId, g.name, "Null"));
          nModels++;
          conns.push(connect(groupId, parent));
        }
        parent = groupId;
      }
      return parent;
    };
  };
  // each symbol's objects as Geometries, named after it, made the first time an instance places it
  const shared = new Map<number, Map<number, { geomId: bigint; mesh: Mesh }>>();
  const geometriesOf = (k: number): Map<number, { geomId: bigint; mesh: Mesh }> => {
    let made = shared.get(k);
    if (!made) {
      made = new Map();
      const symbol = scene.symbols[k]!;
      for (const oi of symbol.objects) {
        const obj = scene.objects[oi]!;
        const mesh = obj.inst ? null : meshOf(obj.pieces);
        if (!mesh) continue;
        const geomId = id();
        objects.push(geometryRec(geomId, symbol.name, mesh));
        nGeoms++;
        made.set(oi, { geomId, mesh });
      }
      shared.set(k, made);
    }
    return made;
  };
  // an object under `parent`: its own Geometry, or the symbol it places sharing the symbol's
  const place = (oi: number, parent: bigint): void => {
    const obj = scene.objects[oi]!;
    const name = obj.name;
    if (obj.kind === 1) {
      const k = obj.symbol;
      const symbol = scene.symbols[k]!;
      const geometries = geometriesOf(k);
      const only = symbol.objects.length === 1 ? geometries.get(symbol.objects[0]!) : undefined;
      const at = trsFrom(obj.trs!);
      if (only) return meshModel(name, parent, only.geomId, only.mesh, at);
      const nullId = id();
      objects.push(modelRec(nullId, name, "Null", at));
      nModels++;
      conns.push(connect(nullId, parent));
      const parentOf = grouper(nullId);
      for (const o of symbol.objects) {
        const g = geometries.get(o);
        const member = scene.objects[o]!;
        if (g) meshModel(member.name, parentOf(member), g.geomId, g.mesh);
        else if (member.inst) place(o, parentOf(member));
      }
      return;
    }
    // an object's own faces, or an instance's that no translation, rotation and scale place
    const mesh = meshOf(obj.pieces);
    if (!mesh) return;
    const geomId = id();
    objects.push(geometryRec(geomId, name, mesh));
    nGeoms++;
    meshModel(name, parent, geomId, mesh);
  };
  for (const layer of scene.layers) {
    const layerId = id();
    objects.push(modelRec(layerId, layer.name, "Null"));
    nModels++;
    conns.push(connect(layerId, 0n));
    const parentOf = grouper(layerId);
    for (const oi of layer.objects) place(oi, parentOf(scene.objects[oi]!));
  }
  for (const { id: matId, m } of materials.values()) {
    const pct = m.opacity < 1 ? ` ${Math.round(m.opacity * 100)}%` : "";
    objects.push(materialRec(matId, `${m.colour}${pct}`, m));
  }
  const docId = id();
  const nMats = materials.size;
  const now = new Date(scene.now);
  const stamp = {
    y: now.getUTCFullYear(),
    mo: now.getUTCMonth() + 1,
    d: now.getUTCDate(),
    h: now.getUTCHours(),
    mi: now.getUTCMinutes(),
    s: now.getUTCSeconds(),
    ms: now.getUTCMilliseconds(),
  };
  const p2 = (n: number): string => String(n).padStart(2, "0");
  const timeText = `${stamp.y}-${p2(stamp.mo)}-${p2(stamp.d)} ${p2(stamp.h)}:${p2(stamp.mi)}:${p2(stamp.s)}:${String(stamp.ms).padStart(3, "0")}`;

  const definitions: Rec[] = [rec("ObjectType", [str("GlobalSettings")], [rec("Count", [int(1)])])];
  if (nModels) {
    definitions.push(
      rec("ObjectType", [str("Model")], [
        rec("Count", [int(nModels)]),
        rec("PropertyTemplate", [str("FbxNode")], [
          rec("Properties70", [], [
            entry("Lcl Translation", "Lcl Translation", "", "A", [dbl(0), dbl(0), dbl(0)]),
            entry("Lcl Rotation", "Lcl Rotation", "", "A", [dbl(0), dbl(0), dbl(0)]),
            entry("Lcl Scaling", "Lcl Scaling", "", "A", [dbl(1), dbl(1), dbl(1)]),
          ]),
        ]),
      ]),
    );
  }
  if (nGeoms) {
    definitions.push(
      rec("ObjectType", [str("Geometry")], [
        rec("Count", [int(nGeoms)]),
        rec("PropertyTemplate", [str("FbxMesh")], [rec("Properties70", [], [entry("Color", "ColorRGB", "Color", "", [dbl(0.8), dbl(0.8), dbl(0.8)])])]),
      ]),
    );
  }
  if (nMats) {
    definitions.push(
      rec("ObjectType", [str("Material")], [
        rec("Count", [int(nMats)]),
        rec("PropertyTemplate", [str("FbxSurfacePhong")], [
          rec("Properties70", [], [
            entry("DiffuseColor", "Color", "", "A", [dbl(0.8), dbl(0.8), dbl(0.8)]),
            entry("Opacity", "double", "Number", "", [dbl(1)]),
            entry("TransparencyFactor", "double", "Number", "", [dbl(0)]),
          ]),
        ]),
      ]),
    );
  }

  const top: Rec[] = [
    rec("FBXHeaderExtension", [], [
      rec("FBXHeaderVersion", [int(1003)]),
      rec("FBXVersion", [int(fileVersion)]),
      rec("CreationTimeStamp", [], [
        rec("Version", [int(1000)]),
        rec("Year", [int(stamp.y)]),
        rec("Month", [int(stamp.mo)]),
        rec("Day", [int(stamp.d)]),
        rec("Hour", [int(stamp.h)]),
        rec("Minute", [int(stamp.mi)]),
        rec("Second", [int(stamp.s)]),
        rec("Millisecond", [int(stamp.ms)]),
      ]),
      rec("Creator", [str("Rodeo")]),
    ]),
    rec("FileId", [raw(fileIdOf(scene.now))]),
    rec("CreationTime", [str(timeText)]),
    rec("Creator", [str("Rodeo")]),
    rec("GlobalSettings", [], [
      rec("Version", [int(1000)]),
      rec("Properties70", [], [
        entry("UpAxis", "int", "Integer", "", [int(1)]),
        entry("UpAxisSign", "int", "Integer", "", [int(1)]),
        entry("FrontAxis", "int", "Integer", "", [int(2)]),
        entry("FrontAxisSign", "int", "Integer", "", [int(1)]),
        entry("CoordAxis", "int", "Integer", "", [int(0)]),
        entry("CoordAxisSign", "int", "Integer", "", [int(1)]),
        entry("OriginalUpAxis", "int", "Integer", "", [int(2)]),
        entry("OriginalUpAxisSign", "int", "Integer", "", [int(1)]),
        entry("UnitScaleFactor", "double", "Number", "", [dbl(1)]),
        entry("OriginalUnitScaleFactor", "double", "Number", "", [dbl(1)]),
        entry("AmbientColor", "ColorRGB", "Color", "", [dbl(0), dbl(0), dbl(0)]),
        entry("TimeMode", "enum", "", "", [int(11)]),
        entry("TimeSpanStart", "KTime", "Time", "", [long(0)]),
        entry("TimeSpanStop", "KTime", "Time", "", [long(0)]),
        entry("CustomFrameRate", "double", "Number", "", [dbl(24)]),
      ]),
    ]),
    rec("Documents", [], [rec("Count", [int(1)]), rec("Document", [long(docId), str("Scene"), str("Scene")], [rec("RootNode", [long(0)])])]),
    rec("References"),
    rec("Definitions", [], [rec("Version", [int(100)]), rec("Count", [int(1 + nModels + nGeoms + nMats)]), ...definitions]),
    rec("Objects", [], objects),
    rec("Connections", [], conns),
    rec("Takes", [], [rec("Current", [str("")])]),
  ];

  // size the whole file first: the header, the top level and its null record, then the footer
  let body = 27;
  for (let i = 0; i < top.length; i++) body += layout(top[i], i === top.length - 1, wide);
  const footId = body + nullOf(wide);
  const ofs = footId + FOOTER_ID.length + 4;
  let pad = ((ofs + 15) & ~15) - ofs;
  if (pad === 0) pad = 16;
  const versionAt = ofs + pad;
  const total = versionAt + 4 + 120 + FOOTER_MAGIC.length;

  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  out.set(MAGIC, 0);
  dv.setUint32(23, fileVersion, true);
  let at = 27;
  for (const r of top) {
    writeRec(dv, out, at, r, wide);
    at += r.size;
  }
  out.set(FOOTER_ID, footId);
  dv.setUint32(versionAt, fileVersion, true);
  out.set(FOOTER_MAGIC, versionAt + 4 + 120);
  return out;
}

/** A gathered placement's nine numbers as Trs (translation in cm, angles in degrees, scale). */
function trsFrom(a: Float64Array): Trs {
  return { t: [a[0], a[1], a[2]], r: [a[3], a[4], a[5]], s: [a[6], a[7], a[8]] };
}

/**
 * The FBX file of a drawing's 3D model, stamped with `now` (UTC), in the FBX version asked for (7.4 by
 * default, which is the file Rodeo has always written). fbx.wasm writes it when the program has loaded it.
 */
export function exportFbx(model: Model3D, now = new Date(), version: FbxVersion = FBX_DEFAULT): Uint8Array {
  if (!(FBX_VERSIONS as readonly string[]).includes(version)) {
    throw new Error(`Rodeo doesn't write FBX ${version} (it writes ${FBX_VERSIONS.join(", ")})`);
  }
  const scene = gatherFbx(model, now.getTime(), FILE_VERSIONS[version]);
  const file = wasm.call(1, scene);
  return file === NO_WASM ? fbxBytes(scene) : (file as Uint8Array);
}
