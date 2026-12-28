// Blender .blend files, the reading side (no DOM). parseBlend reads a file Blender saves, uncompressed,
// zstd-compressed (Blender 3.0 on) or gzip-compressed (older). Every field is looked up by name in the
// file's own struct table (its DNA), so no offset is written here. Files saved by Blender 2.80, 2.82,
// 2.83, 2.91, 3.2, 4.3 and 4.4 have been read against what Blender finds in them, so the paths for 2.8
// to 3.x (the MVert, MPoly and MLoop arrays, and the matrix each object keeps) are tried. Files from 2.4x to 2.7x
// are read through their MFace records and base lists. 5.0's longer header and block headers are read by their
// 64-bit old addresses, and where several blocks share one address the one of the right size is taken. The scene's
// collections are walked, and each mesh object comes in as its base mesh, placed by its world transform:
// the matrix the file keeps (2.8 to 3.x), else one worked out from its location, rotation, scale, deltas
// and object parent. A part is made for each material its faces use, named after the object and coloured
// by that material's Principled BSDF base colour (its viewport colour without such a node). A material whose
// Base Color comes through an Image Texture node with a packed PNG or JPEG is a textured part: its UVMap is its
// `uvs`, its image is its `texture`. Its Alpha input (when not linked) is the part's see-through share.
// Shape keys come in at their current values (a relative key set). Bezier, poly and NURBS curves come in as lines
// through their evaluated points, in the tree's top level (a NURBS spline is evaluated as Blender's makeCurve does,
// knots from its endpoint and Bezier flags, weights from its points). Modifiers and constraints are not applied: an object with
// either comes in as its base mesh and is counted as an unapplied modifier or constraint. A surface object's NURBS
// surfaces come in as quads over the grid Blender's makeFaces evaluates (see nurbSurfacePoints). Left out and counted:
// solid curves, surfaces with a row of one point, text and metaballs, grease pencil, point clouds, volumes, collection
// instances, linked objects, pictures not packed in the file and absolute shape key sets.
// Lights, cameras, empties and armatures hold no geometry and are not counted. Geometry nodes, roughness and
// metallic, and bone or vertex parents (ignored, so the object is placed by its own transform) are not read.
// Colours are converted from Blender's linear values to sRGB, the palette a drawing's colours are picked from.
// The scene's unit scale sets the millimetres per unit.

import { SMOOTH_MAX_FACES, smoothLevels, subdivideMesh } from "@rodeo.build/geom/subdivide";
import { decompress } from "fzstd";
import { inflate } from "@rodeo.build/codecs";
import { treeTop, type MeshFile } from "@rodeo.build/vwx/meshFile";
import { FacesBuilder, type MeshLight, type MeshLine, type MeshPart, type MeshPartDraft, type MeshTexture, type MeshView } from "@rodeo.build/format";
import type { Property, PropertySets } from "@rodeo.build/vwx/building";
import { bevelReversed, curveProfileSegments, fillFaces, PROF_SAMPLE_EVEN_LENGTHS, PROF_SAMPLE_STRAIGHT_EDGES, solidSweep, type BevelFill, type ProfilePoint } from "./blendBevel.ts";

/** A texture's places as the reader goes: each face's (u, v) pairs one after another, with where each face starts. */
class UvsBuilder {
  private vals: number[] = [];
  private starts: number[] = [0];

  /** Adds a face's places, (u, v) pairs one after another. */
  add(pairs: readonly number[]): void {
    for (const v of pairs) this.vals.push(v);
    this.starts.push(this.vals.length);
  }

  /**
   * The places flat (flatUvs's form): `uvStarts` only where a face's places do not follow its corners, which are at
   * `faceStarts` (counted in numbers, multiples of 3).
   */
  done(faceStarts: Uint32Array): { uvs: Float64Array; uvStarts?: Uint32Array } {
    const uvs = Float64Array.from(this.vals);
    const starts = Uint32Array.from(this.starts);
    let follows = starts.length === faceStarts.length;
    for (let i = 0; follows && i < starts.length; i++) follows = starts[i] === (faceStarts[i]! / 3) * 2;
    return follows ? { uvs } : { uvs, uvStarts: starts };
  }
}

/** A part as the reader builds it: its faces and places as builders, its other keys as they are set. */
type PartDraft = Omit<MeshPartDraft, "faces" | "uvs"> & { faces: FacesBuilder; uvs?: UvsBuilder };

/** The reader's part made flat: faces (xyz, starts) and places (uvs, uvStarts) where the draft has them, keys in its order. */
function finishPart(p: PartDraft): MeshPart {
  const f = p.faces.done();
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(p)) {
    if (k === "faces") {
      out.xyz = f.xyz;
      out.starts = f.starts;
    } else if (k === "uvs") {
      if (p.uvs) {
        const u = p.uvs.done(f.starts);
        out.uvs = u.uvs;
        if (u.uvStarts) out.uvStarts = u.uvStarts;
      }
    } else out[k] = (p as unknown as Record<string, unknown>)[k];
  }
  return out as unknown as MeshPart;
}

const UTF8 = new TextDecoder();
const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd];
const CODE_OB = "OB\0\0";
const CODE_MA = "MA\0\0";
const CODE_SC = "SC\0\0";

/** Blender's object types (DNA_object_types.h) that matter here. */
const OB_EMPTY = 0;
const OB_MESH = 1;
/** object types left out, with the kind they are counted as */
const LEFT_OUT: ReadonlyMap<number, string> = new Map([
  [2, "curve or surface"],
  [26, "grease pencil"],
  [30, "grease pencil"],
  [28, "point cloud"],
  [29, "volume"],
]);
/** transflag bit on an empty that instances a collection */
const OB_DUPLICOLLECTION = 1 << 8;
/** partype: the parent is an object (the low bits; the rest are flags) */
const PAROBJECT = 0;
const PARTYPE_MASK = 0x0f;
/** rotmode: 1 to 6 are Euler orders, -1 an axis and angle, 0 a quaternion */
const ROT_AXIS_ANGLE = -1;
/** the axes of each Euler order (XYZ, XZY, YXZ, YZX, ZXY, ZYX), in the order they turn */
const EULER_ORDER: ReadonlyArray<readonly [number, number, number]> = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];
const PRINCIPLED = "ShaderNodeBsdfPrincipled";
/** ModifierData.type of a Subdivision Surface */
const MODIFIER_SUBSURF = 1;
const TEX_IMAGE = "ShaderNodeTexImage";
/** object type of a legacy curve (a Bezier, poly or NURBS spline set) */
const OB_CURVE = 2;
/** object type of a surface: a set of NURBS surfaces, each a grid of points with more than one row */
const OB_SURFACE = 3;
/** object types of a text (FONT, 4) and a metaball (MBALL, 5); a text is counted, a metaball counted by its elements */
const OB_FONT = 4;
const OB_MBALL = 5;
/** object type of a lamp: its data is a Lamp (Blender's Light, under its DNA name), whose type is one of the LA_ values below */
const OB_LAMP = 10;
/** a hair object: its Curves data (geometry with a position layer and curve offsets) */
const OB_CURVES = 27;
const LA_LOCAL = 0;
const LA_SUN = 1;
const LA_SPOT = 2;
/** Nurb.type: a polyline, a Bezier spline, a NURBS spline */
const CU_POLY = 0;
const CU_BEZIER = 1;
const CU_NURBS = 4;
/** Curve.flag's bit for a 3D curve; a curve without it is flat, its points' z ignored */
const CU_3D = 1;
/** Curve.flag's fill bits: the front and the back of a bevel's fill (neither is FULL); the fill caps of an open spline */
const CU_FRONT = 2;
const CU_BACK = 4;
const CU_FILL_CAPS = 1 << 14;
/** Curve.bevel_mode: a round bevel, a bevel by object (not made here) and a profile bevel (CU_BEV_MODE_CURVE_PROFILE) */
const BEVEL_ROUND = 0;
const BEVEL_PROFILE = 2;
const BEVEL_OBJECT = 1;
/** a Nurb's flagu bits: it is closed (cyclic), its knots run through its end points, or it has Bezier knots */
const CU_NURB_CYCLIC = 1;
const CU_NURB_ENDPOINT = 2;
const CU_NURB_BEZIER = 4;
/** a BezTriple's handle type for a vector handle: a segment whose two ends are both vector is a straight line, one point */
const HD_VECT = 2;
/** Key.type: 1 for relative shape keys, each offset from the key it is relative to; 0 for absolute keys, which are not evaluated */
const KEY_RELATIVE = 1;
/** CustomData's layer type for a vertex's group weights (MDeformVert), Blender's CD_MDEFORMVERT */
const CD_MDEFORMVERT = 2;
/** CustomData's layer types for a pre-3.x edge (MEdge) and loop (MLoop), as Blender 2.9x numbers them */
const CD_MEDGE = 3;
const CD_MLOOP = 26;
/** object types of a camera (read as a saved view), a speaker, a light probe, a lattice and an armature (counted by kind) */
const OB_CAMERA = 11;
const OB_SPEAKER = 12;
const OB_LIGHTPROBE = 13;
const OB_LATTICE = 22;
const OB_ARMATURE = 25;
/** Object.restrictflag's bit for a hidden viewport (the monitor icon, hide_viewport) */
const OB_RESTRICT_VIEWPORT = 1;
/** a base's flag bit that is set while its object shows in the view layer: not hidden, not in an excluded or hidden collection */
const BASE_VISIBLE = 0x10;
/** the class that objects hidden in Blender come in on, black, as a Rhino file's hidden objects come in on theirs */
const HIDDEN_TAG = "Hidden in Blender";
/** Camera.type: a perspective or an orthographic camera (a panoramic one is counted) */
const CAM_PERSP = 0;
const CAM_ORTHO = 1;
/** Camera.sensor_fit: the sensor's size on the render's longer side, its width, or its height */
const SENSOR_FIT_AUTO = 0;
const SENSOR_FIT_HORIZONTAL = 1;
const SENSOR_FIT_VERTICAL = 2;
/** CustomData layer types of a byte colour (sRGB, 4 bytes a value) and a float colour (linear, 4 floats), as Blender 4.4 numbers them */
const CD_PROP_BYTE_COLOR = 17;
const CD_PROP_COLOR = 47;
/** the most distinct colours one mesh may have before its colour attribute is left out */
const MAX_COLOURS = 64;
/** ID property types (IDP_*): a string, an int, a float, an array, a group, a double and a boolean */
const IDP_STRING = 0;
const IDP_INT = 1;
const IDP_FLOAT = 2;
const IDP_ARRAY = 5;
const IDP_GROUP = 6;
const IDP_DOUBLE = 8;
const IDP_BOOLEAN = 10;
/** object types counted and not drawn, beyond LEFT_OUT */
const KINDS_LEFT_OUT: ReadonlyMap<number, string> = new Map([
  [OB_SPEAKER, "speaker"],
  [OB_LIGHTPROBE, "light probe"],
  [OB_LATTICE, "lattice"],
  [OB_ARMATURE, "armature"],
]);
/** the texture of a material's picture: the image its Base Color is linked to, with the parts it textures */
interface Surface {
  color?: RGB;
  /** the address of the Image its Base Color comes through an Image Texture node from */
  image?: bigint;
  /** 0..1, the Alpha input when it is not linked */
  opacity?: number;
  /** the material's blend mode (Material.blend_method): an opaque material is never see-through */
  blend?: BlendMode;
  /** the alpha cutoff of a clip material (Material.alpha_threshold); null in a file without the field */
  cutoff?: number | null;
  /** the render method of Blender 4.2 on: dithered or blended (Material.surface_render_method), null before it */
  render?: "dithered" | "blended" | null;
  /** the Principled roughness and metallic, when not linked (read, not drawn: a part has no finish) */
  roughness?: number;
  metallic?: number;
}

/** Material.blend_method's values: MA_BM_SOLID (opaque), MA_BM_CLIP, MA_BM_HASHED, MA_BM_BLEND */
const BLEND_METHODS: Record<number, BlendMode> = { 0: "opaque", 3: "clip", 4: "hashed", 5: "blend" };
type BlendMode = "opaque" | "clip" | "hashed" | "blend" | "other";

/** A material as the file keeps it: its name, its blend mode and cutoff, its render method and its Principled values. */
export interface BlendMaterial {
  name: string;
  blend: BlendMode;
  /** the alpha cutoff, or null where the file has none */
  cutoff: number | null;
  render: "dithered" | "blended" | null;
  /** the Principled Alpha, Roughness and Metallic when not linked, else null */
  alpha: number | null;
  roughness: number | null;
  metallic: number | null;
}
/** deepest object parent chain followed */
const MAX_DEPTH = 64;

interface Header {
  ptrSize: number;
  le: boolean;
  headerLen: number;
  /** Blender 5.0's 64-bit block headers */
  long: boolean;
  /** the version the header names, as 280 for 2.80 (0 where it has no digits) */
  version: number;
}

interface Field {
  type: string;
  offset: number;
  size: number;
}

interface Struct {
  name: string;
  size: number;
  fields: Map<string, Field>;
}

/** a struct in the file, and where its bytes start in the file */
interface Ref {
  s: Struct;
  at: number;
}

/** a block of the file: its code, its struct index (not used for DATA), its old address and its data */
interface Block {
  code: string;
  nr: number;
  addr: bigint;
  start: number;
  len: number;
}

/** a run of a block's data: where it starts in the file and how many bytes are left */
interface Raw {
  at: number;
  len: number;
}

interface RGB {
  r: number;
  g: number;
  b: number;
}

/** a 4x4 matrix, row by row (m[row * 4 + col]) */
type Mat = number[];

interface MeshData {
  nv: number;
  faces: number;
  /** x, y, z per vertex, in the object's own space */
  verts: Float64Array;
  /** first corner of each face, and one past its last (faces + 1 entries) */
  offsets: Int32Array;
  /** the vertex each corner is at */
  corners: Int32Array;
  /** each face's material slot, when the mesh has more than one */
  mats: Int32Array | null;
}

/** A colour layer a mesh keeps: per point, corner or face, byte (sRGB) or float (linear) (see Reader.colourLayers). */
interface ColourLayer {
  name: string;
  domain: "point" | "corner" | "face";
  byte: boolean;
  raw: Raw | null;
}

interface Item {
  holder: string;
  parts: PartDraft[];
}

/** Reads a .blend file into mesh parts; throws a short clause for what it can't read. */
/**
 * The materials a file keeps, each with its blend mode, alpha cutoff, render method and the Principled values
 * (Alpha, Roughness, Metallic). Read for the ledger and the checks; the parts take only the see-through share.
 */
export function blendMaterials(bytes: Uint8Array): BlendMaterial[] {
  try {
    return new Reader(unpack(bytes)).materials();
  } catch (e) {
    if (e instanceof RangeError) throw new Error("it ends early");
    throw e;
  }
}

export function parseBlend(bytes: Uint8Array): MeshFile {
  try {
    return new Reader(unpack(bytes)).read();
  } catch (e) {
    if (e instanceof RangeError) throw new Error("it ends early");
    throw e;
  }
}

/**
 * Each mesh object's first UV map summed: its corner count and the sums of u and v, as the reader reads them. For the
 * check to compare with Blender's own UV data; an object with no UV map is not in the result.
 */
export function blendUvSums(bytes: Uint8Array): Record<string, number[]> {
  return new Reader(unpack(bytes)).uvSums();
}

/** The file's bytes, decompressed when zstd (Blender 3.0 on) or gzip (older) packed. */
function unpack(b: Uint8Array): Uint8Array {
  if (b.length >= 4 && ZSTD_MAGIC.every((v, i) => b[i] === v)) {
    try {
      return decompress(b);
    } catch {
      throw new Error("its compressed data is damaged");
    }
  }
  if (b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b) {
    try {
      return gunzip(b);
    } catch {
      throw new Error("its compressed data is damaged");
    }
  }
  return b;
}

/** A spline's points in reverse order: the same points, each point with its x, y, z. */
function reverseRing(pts: number[]): number[] {
  const out: number[] = [];
  for (let i = pts.length - 3; i >= 0; i -= 3) out.push(pts[i], pts[i + 1], pts[i + 2]);
  return out;
}

/** A gzip file's deflate data, inflated: its header is skipped and the zlib wrapper inflate needs put back. */
function gunzip(b: Uint8Array): Uint8Array {
  const flg = b[3];
  let p = 10;
  if (flg & 4) p += 2 + (b[p] | (b[p + 1] << 8));
  // a file name and a comment, each ended by a zero byte
  for (const bit of [8, 16]) {
    if (flg & bit) {
      while (p < b.length && b[p] !== 0) p++;
      p++;
    }
  }
  if (flg & 2) p += 2;
  const z = new Uint8Array(b.length - p + 2);
  z[0] = 0x78;
  z[1] = 0x9c;
  z.set(b.subarray(p), 2);
  return inflate(z);
}

/** n bytes from a position, as text (zero bytes and all). */
function ascii(b: Uint8Array, at: number, n: number): string {
  let s = "";
  for (let i = at; i < Math.min(b.length, at + n); i++) s += String.fromCharCode(b[i]);
  return s;
}

/** The header: "BLENDER" then the pointer size and endianness, or Blender 5.0's longer one. */
function readHeader(b: Uint8Array): Header {
  if (ascii(b, 0, 7) !== "BLENDER") throw new Error("it isn't a Blender file");
  if (b.length < 12) throw new Error("it ends early");
  // Blender 5.0 writes "BLENDER17-01v0500": header length, pointer size, format version, endianness, version
  if (/^\d\d$/.test(ascii(b, 7, 2))) {
    if (ascii(b, 10, 2) !== "01") throw new Error("it is a Blender file format this reader doesn't know");
    return { ptrSize: pointerSize(b[9]), le: endian(b[12]), headerLen: Number(ascii(b, 7, 2)), long: true, version: Number(ascii(b, 13, 4)) || 0 };
  }
  // "BLENDER-v404": a '-' for 8-byte pointers, '_' for 4, then 'v' (little endian) or 'V'
  return { ptrSize: pointerSize(b[7]), le: endian(b[8]), headerLen: 12, long: false, version: Number(ascii(b, 9, 3)) || 0 };
}

/** The pointer size a header byte names: '-' for 8 bytes, '_' for 4. */
function pointerSize(c: number): number {
  if (c === 0x2d) return 8;
  if (c === 0x5f) return 4;
  throw new Error("its header is damaged");
}

/** The endianness a header byte names: true for little endian ('v'). */
function endian(c: number): boolean {
  if (c === 0x76) return true;
  if (c === 0x56) return false;
  throw new Error("its header is damaged");
}


const damaged = (what: string): Error => new Error(`its ${what} is damaged`);

/** A reader over one decompressed file: its blocks, its structs, and the objects in its scene. */
class Reader {
  private readonly dv: DataView;
  private readonly le: boolean;
  private readonly ptrSize: number;
  private readonly structs = new Map<string, Struct>();
  private readonly blocks: Block[] = [];
  /** blocks with data, by old address */
  private readonly byAddr: Block[];
  /** blocks with data, by their exact old address; several blocks can share one address in 5.0 files, longest first */
  private readonly exact = new Map<bigint, Block[]>();
  private readonly skipped: Record<string, number> = {};
  private readonly surfaces = new Map<bigint, Surface>();
  private readonly worlds = new Map<number, Mat>();
  /** the textures read so far, and the index of each image's texture (-1 when it is not read) */
  private readonly textures: MeshTexture[] = [];
  private readonly textureAt = new Map<bigint, number>();
  /** the lines of the curves read, each through its points in the file's units */
  private readonly lines: MeshLine[] = [];
  /** the lamps read: point, sun and spot lights, placed by their object's world matrix */
  private readonly lights: MeshLight[] = [];
  /** the cameras, each as a saved view with its object's address (the scene's active camera is put first when saved) */
  private readonly cameras: { view: MeshView; at: number }[] = [];
  /** the objects with a visible base in the first view layer, or null where the file has no view layer (see hiddenIn) */
  private viewBases?: Set<number> | null;
  /** the version the file names (280 for 2.80): before 2.90 a base's flag bits are not the ones Blender reads, so they are not used */
  private readonly version: number;
  /** how many objects come in hidden, on the class Hidden in Blender */
  private hiddenCount = 0;
  /** the faces the file's smoothed meshes may still have */
  private room = SMOOTH_MAX_FACES;

  constructor(private readonly bytes: Uint8Array) {
    this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const h = readHeader(bytes);
    this.le = h.le;
    this.ptrSize = h.ptrSize;
    this.version = h.version;
    this.readBlocks(h);
    const dna = this.blocks.find((b) => b.code === "DNA1");
    if (!dna) throw new Error("it has no struct table");
    this.readSdna(dna.start, dna.len);
    this.byAddr = this.blocks.filter((b) => b.len > 0 && b.addr !== 0n).sort((a, b) => (a.addr < b.addr ? -1 : a.addr > b.addr ? 1 : 0));
    for (const b of this.byAddr) {
      const same = this.exact.get(b.addr);
      if (same) same.push(b);
      else this.exact.set(b.addr, [b]);
    }
    for (const list of this.exact.values()) list.sort((a, b) => b.len - a.len);
  }

  /** The parts of the scene's mesh objects, and what was left out of it. */
  read(): MeshFile {
    const items: Item[] = [];
    for (const { ob, holder } of this.objects()) this.object(ob, holder, items);
    // objects in two or more collections are grouped by the collection that holds them
    const holders = new Set(items.map((it) => it.holder));
    const parts: MeshPart[] = [];
    for (const it of items) {
      for (const p of it.parts) {
        if (holders.size > 1 && it.holder) p.group = it.holder;
        parts.push(finishPart(p));
      }
    }
    const frame = { mm: this.mmPerUnit(), yUp: false };
    const textures = this.textures.length ? { textures: this.textures } : {};
    // curves come in as lines, which a file's parts can't hold: they go in the tree's top level, as an OBJ's do
    const lights = this.lights.length ? { lights: this.lights } : {};
    const views = this.savedViews();
    // the objects hidden in Blender come in on their own class, as a Rhino file's hidden objects do
    const hidden = this.hiddenCount
      ? {
          tags: [{ name: HIDDEN_TAG, color: { r: 0, g: 0, b: 0 } }],
          warnings: [`${this.hiddenCount.toLocaleString("en")} hidden ${this.hiddenCount === 1 ? "object comes" : "objects come"} in on the class "${HIDDEN_TAG}"`],
        }
      : {};
    const extra = { ...textures, ...lights, ...(views.length ? { views: { named: views, model: [] } } : {}), ...hidden };
    if (this.lines.length) return { parts: [], skipped: this.skipped, frame, tree: { symbols: [], top: { ...treeTop(parts, []), lines: this.lines } }, ...extra };
    return { parts, skipped: this.skipped, frame, ...extra };
  }

  // ---- blocks and structs ----------------------------------------------------------------------

  /** Every block up to ENDB: the block header is 16 bytes and a pointer (or 32 bytes in Blender 5.0). */
  private readBlocks(h: Header): void {
    const { dv, le, ptrSize } = this;
    let p = h.headerLen;
    for (;;) {
      if (p + 4 > this.bytes.length) throw new Error("it ends early");
      if (ascii(this.bytes, p, 4) === "ENDB") break;
      let len: number;
      let addr: bigint;
      let nr: number;
      let start: number;
      if (h.long) {
        len = Number(dv.getBigInt64(p + 16, le));
        addr = dv.getBigUint64(p + 8, le);
        nr = Number(dv.getBigInt64(p + 24, le));
        start = p + 32;
      } else {
        len = dv.getInt32(p + 4, le);
        addr = this.readPtr(p + 8);
        nr = dv.getInt32(p + 12 + ptrSize, le);
        start = p + 16 + ptrSize;
      }
      if (len < 0 || start + len > this.bytes.length) throw new Error("it ends early");
      this.blocks.push({ code: ascii(this.bytes, p, 4), nr, addr, start, len });
      p = start + len;
    }
  }

  /** The struct table: names, types, their lengths, then each struct's fields with offsets worked out from the sizes. */
  private readSdna(start: number, len: number): void {
    const { dv, le } = this;
    const end = start + len;
    let q = start;
    const word = (w: string): void => {
      if (ascii(this.bytes, q, 4) !== w) throw damaged("struct table");
      q += 4;
    };
    const align = (): void => {
      q = start + ((q - start + 3) & ~3);
    };
    const count = (): number => {
      const n = dv.getInt32(q, le);
      q += 4;
      if (n < 0 || n > len) throw damaged("struct table");
      return n;
    };
    const strings = (n: number): string[] => {
      const out: string[] = [];
      for (let i = 0; i < n; i++) {
        const at = q;
        while (q < end && this.bytes[q] !== 0) q++;
        if (q >= end) throw damaged("struct table");
        out.push(UTF8.decode(this.bytes.subarray(at, q)));
        q++;
      }
      return out;
    };
    word("SDNA");
    word("NAME");
    const names = strings(count());
    align();
    word("TYPE");
    const types = strings(count());
    align();
    word("TLEN");
    const tlen = types.map((_, i) => dv.getUint16(q + 2 * i, le));
    q += 2 * types.length;
    align();
    word("STRC");
    const ns = count();
    for (let i = 0; i < ns; i++) {
      const t = dv.getUint16(q, le);
      const nf = dv.getUint16(q + 2, le);
      q += 4;
      const fields = new Map<string, Field>();
      let offset = 0;
      for (let k = 0; k < nf; k++) {
        const ft = dv.getUint16(q, le);
        const fn = dv.getUint16(q + 2, le);
        q += 4;
        const raw = names[fn];
        // "*next" and "(*update)()" are pointers; "mat[4][4]" is 16 of its type
        const name = raw.split("[")[0].replace(/[*()\s]/g, "");
        let n = 1;
        for (const d of raw.matchAll(/\[(\d+)\]/g)) n *= Number(d[1]);
        const size = (raw.includes("*") ? this.ptrSize : tlen[ft]) * n;
        fields.set(name, { type: types[ft], offset, size });
        offset += size;
      }
      this.structs.set(types[t], { name: types[t], size: tlen[t], fields });
    }
  }

  private struct(name: string): Struct {
    const s = this.structs.get(name);
    if (!s) throw new Error(`its layout has no ${name} struct`);
    return s;
  }

  private field(r: Ref, names: string[]): Field {
    for (const n of names) {
      const f = r.s.fields.get(n);
      if (f) return f;
    }
    throw new Error(`its layout has no ${r.s.name}.${names[0]}`);
  }

  private has(r: Ref, names: string[]): boolean {
    return names.some((n) => r.s.fields.has(n));
  }

  /** A field's number, read as its type says. */
  private num(r: Ref, names: string[]): number {
    const f = this.field(r, names);
    const at = r.at + f.offset;
    const dv = this.dv;
    const le = this.le;
    switch (f.type) {
      case "float":
        return dv.getFloat32(at, le);
      case "double":
        return dv.getFloat64(at, le);
      case "char":
      case "int8_t":
        return dv.getInt8(at);
      case "uchar":
        return dv.getUint8(at);
      case "short":
        return dv.getInt16(at, le);
      case "ushort":
        return dv.getUint16(at, le);
      case "int":
        return dv.getInt32(at, le);
      case "uint":
        return dv.getUint32(at, le);
      case "int64_t":
        return Number(dv.getBigInt64(at, le));
      case "uint64_t":
        return Number(dv.getBigUint64(at, le));
      default:
        throw new Error(`its layout has a ${f.type} field, ${names[0]}, that isn't read`);
    }
  }

  /** A field that holds a pointer: the address it points to. */
  private ptr(r: Ref, names: string[]): bigint {
    return this.readPtr(r.at + this.field(r, names).offset);
  }

  /** A pointer field, or zero when this version of the file has no such field. */
  private optPtr(r: Ref, names: string[]): bigint {
    return this.has(r, names) ? this.ptr(r, names) : 0n;
  }

  /** A pointer's address. Blender 5.0 writes full 64-bit addresses, past what a JS number holds exactly, so they stay BigInt. */
  private readPtr(at: number): bigint {
    return this.ptrSize === 8 ? this.dv.getBigUint64(at, this.le) : BigInt(this.dv.getUint32(at, this.le));
  }

  /** A field's text, up to its first zero byte. */
  private str(r: Ref, names: string[]): string {
    const f = this.field(r, names);
    const at = r.at + f.offset;
    const lim = at + f.size;
    let end = at;
    while (end < lim && this.bytes[end] !== 0) end++;
    return UTF8.decode(this.bytes.subarray(at, end));
  }

  /** A field that is itself a struct, in place. */
  private sub(r: Ref, names: string[]): Ref {
    const f = this.field(r, names);
    return { s: this.struct(f.type), at: r.at + f.offset };
  }

  /** A field's numbers, n of them, as floats. */
  private floats(r: Ref, names: string[], n: number): number[] {
    const f = this.field(r, names);
    if (f.size < 4 * n) throw new Error(`its layout has a ${names[0]} that is too short`);
    const out = new Array<number>(n);
    for (let i = 0; i < n; i++) out[i] = this.dv.getFloat32(r.at + f.offset + 4 * i, this.le);
    return out;
  }

  /** The block that holds an old address, if any. */
  private blockAt(addr: bigint): Block | null {
    if (addr === 0n) return null;
    // a block at exactly this address first: Blender 5.0's old addresses can overlap, so a range search can pick the wrong block
    const own = this.exact.get(addr);
    if (own) return own[0];
    const arr = this.byAddr;
    let lo = 0;
    let hi = arr.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid].addr <= addr) {
        best = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    if (best < 0) return null;
    const b = arr[best];
    return addr < b.addr + BigInt(b.len) ? b : null;
  }

  /** The struct at an old address, of the named type, if the file has it. */
  private refOf(addr: bigint, name: string): Ref | null {
    const b = this.blockAt(addr);
    if (!b) return null;
    const s = this.struct(name);
    const off = Number(addr - b.addr);
    if (off + s.size > b.len) return null;
    return { s, at: b.start + off };
  }

  /**
   * The struct of the named type at an old address. Blender 5.0 can give several blocks one address; then the one
   * whose size field is the wanted count is taken (a mesh's position array has as many entries as the mesh has vertices).
   */
  private structAt(addr: bigint, name: string, count?: number): Ref | null {
    if (addr === 0n) return null;
    const list = this.exact.get(addr);
    if (!list) return this.refOf(addr, name);
    const s = this.struct(name);
    const fits = list.filter((b) => s.size <= b.len);
    const want = count === undefined ? undefined : fits.find((b) => this.num({ s, at: b.start }, ["size"]) === count);
    const b = want ?? fits[0];
    return b ? { s, at: b.start } : null;
  }

  /** The n-th struct of an array at an old address, or null when the array's block is too short for it. */
  private arrayAt(addr: bigint, name: string, i: number): Ref | null {
    const s = this.struct(name);
    // the first block at this address that holds the whole array; a shorter block at the same address is another array
    const list = addr === 0n ? undefined : this.exact.get(addr);
    const b = list?.find((x) => (i + 1) * s.size <= x.len);
    if (!b) return null;
    return { s, at: b.start + i * s.size };
  }

  /** The n-th struct of an array at an old address: the array's own block is found by its address, then the struct is counted into it. */
  private elem(addr: bigint, name: string, i: number): Ref {
    const r = this.arrayAt(addr, name, i);
    if (!r) throw damaged(`${name} array`);
    return r;
  }

  /** The data at an old address: where it starts in the file, and its length. */
  private raw(addr: bigint): Raw | null {
    const b = this.blockAt(addr);
    if (!b) return null;
    const off = Number(addr - b.addr);
    return { at: b.start + off, len: b.len - off };
  }

  /** Each mesh object's first UV map summed (see blendUvSums). */
  uvSums(): Record<string, number[]> {
    const out: Record<string, number[]> = {};
    for (const { ob } of this.objects()) {
      if (this.num(ob, ["type"]) !== OB_MESH) continue;
      const me = this.refOf(this.ptr(ob, ["data"]), "Mesh");
      if (!me) continue;
      const m = this.meshData(me);
      const nl = m.corners.length;
      const uv = this.uvs(me, nl);
      if (!uv) continue;
      let su = 0;
      let sv = 0;
      for (let c = 0; c < nl; c++) {
        su += uv[2 * c];
        sv += uv[2 * c + 1];
      }
      out[this.nameOf(ob)] = [nl, su, sv];
    }
    return out;
  }

  /** A ListBase's items, each of the named struct type, in order. */
  private list(r: Ref, names: string[], item: string): Ref[] {
    const out: Ref[] = [];
    const seen = new Set<number>();
    let addr = this.ptr(this.sub(r, names), ["first"]);
    for (;;) {
      const it = this.refOf(addr, item);
      if (!it || seen.has(it.at)) break;
      seen.add(it.at);
      out.push(it);
      addr = this.ptr(it, ["next"]);
    }
    return out;
  }

  /** Millimetres in one Blender unit: the scene's unit scale, which is 1 metre by default. */
  private mmPerUnit(): number {
    const scene = this.sceneRef();
    // a file before 2.5 has no unit settings, so its unit is the metre
    const scale = scene && this.has(scene, ["unit"]) ? this.num(this.sub(scene, ["unit"]), ["scale_length"]) : 1;
    // toPrecision drops the float32 noise (0.001 is not exact in float32)
    return Number((1000 * (scale > 0 ? scale : 1)).toPrecision(7));
  }

  /** The scene to read: the one the file was saved with, else its first. */
  private sceneRef(): Ref | null {
    const glob = this.blocks.find((b) => b.code === "GLOB");
    if (glob) {
      const g: Ref = { s: this.struct("FileGlobal"), at: glob.start };
      const cur = this.refOf(this.ptr(g, ["curscene"]), "Scene");
      if (cur) return cur;
    }
    const first = this.blocks.find((b) => b.code === CODE_SC);
    return first ? this.refOf(first.addr, "Scene") : null;
  }

  // ---- objects ---------------------------------------------------------------------------------

  /** The scene's objects, each with the collection that holds it (blank for the scene collection). */
  private objects(): { ob: Ref; holder: string }[] {
    const out: { ob: Ref; holder: string }[] = [];
    const scene = this.sceneRef();
    const master = scene && this.has(scene, ["master_collection"]) ? this.refOf(this.ptr(scene, ["master_collection"]), "Collection") : null;
    if (master) {
      const seenObj = new Set<number>();
      const seenLinked = new Set<bigint>();
      const seenColl = new Set<number>();
      const visit = (coll: Ref, holder: string, depth: number): void => {
        if (seenColl.has(coll.at) || depth > MAX_DEPTH) return;
        seenColl.add(coll.at);
        for (const co of this.list(coll, ["gobject"], "CollectionObject")) {
          const addr = this.ptr(co, ["ob"]);
          const ob = this.refOf(addr, "Object");
          if (!ob) {
            // Blender writes a library's object only as a pointer, so one with no block here is linked
            if (addr && !seenLinked.has(addr)) {
              seenLinked.add(addr);
              this.leave("linked object");
            }
          } else if (!seenObj.has(ob.at)) {
            seenObj.add(ob.at);
            out.push({ ob, holder });
          }
        }
        for (const ch of this.list(coll, ["children"], "CollectionChild")) {
          const child = this.refOf(this.ptr(ch, ["collection"]), "Collection");
          if (child) visit(child, this.nameOf(child), depth + 1);
        }
      };
      visit(master, "", 0);
      return out;
    }
    // before 2.80 a scene keeps its objects in a list of bases, one per object, with no collections
    if (scene && this.has(scene, ["base"])) {
      const seenBase = new Set<number>();
      for (const base of this.list(scene, ["base"], "Base")) {
        const ob = this.refOf(this.ptr(base, ["object"]), "Object");
        if (ob && !seenBase.has(ob.at)) {
          seenBase.add(ob.at);
          out.push({ ob, holder: "" });
        }
      }
      return out;
    }
    // no scene to walk: every mesh object that is in use
    for (const b of this.blocks) {
      if (b.code !== CODE_OB) continue;
      const ob: Ref = { s: this.struct("Object"), at: b.start };
      if (this.num(ob, ["type"]) === OB_MESH && this.num(this.sub(ob, ["id"]), ["us"]) > 0) out.push({ ob, holder: "" });
    }
    return out;
  }

  /** An ID's name without its two-letter type code. */
  private nameOf(r: Ref): string {
    return this.str(this.sub(r, ["id"]), ["name"]).slice(2);
  }

  /** Counts one thing left out, by its kind. */
  private leave(kind: string): void {
    this.skipped[kind] = (this.skipped[kind] ?? 0) + 1;
  }

  /** Reads one scene object: a mesh's parts, or what is left out of them. */
  /**
   * A lamp: a point light, a sun (directional, shining down the object's -Z) or a spot, placed by its world matrix.
   * An area light is counted, not read. Brightness is the file's energy where it is 10 or less, else 1.
   */
  private lamp(ob: Ref): void {
    const la = this.refOf(this.ptr(ob, ["data"]), "Lamp");
    if (!la) return;
    // a constraint moves the lamp in ways that are not run here, so the lamp is counted, not placed
    if (this.list(ob, ["constraints"], "bConstraint").length) return this.leave("unapplied constraint");
    const type = this.num(la, ["type"]);
    if (type !== LA_LOCAL && type !== LA_SUN && type !== LA_SPOT) return this.leave("area light");
    const world = this.world(ob, 0);
    const energy = this.num(la, ["energy"]);
    const at: [number, number, number] = [world[3], world[7], world[11]];
    // Blender keeps a lamp's colour in scene-linear values; a light's colour is sRGB, as a picker shows it
    const color = { r: toSrgb(this.num(la, ["r"])), g: toSrgb(this.num(la, ["g"])), b: toSrgb(this.num(la, ["b"])) };
    const base = { name: this.nameOf(ob), on: true, brightness: energy <= 10 ? energy : 1, at, color };
    if (type === LA_LOCAL) {
      this.lights.push({ kind: "point", ...base });
      return;
    }
    // the object's own -Z axis (the third column of its world matrix, negated)
    const len = Math.hypot(world[2], world[6], world[10]) || 1;
    const direction: [number, number, number] = [-world[2] / len, -world[6] / len, -world[10] / len];
    if (type === LA_SUN) {
      this.lights.push({ kind: "directional", ...base, direction });
      return;
    }
    // a spot's size is its full cone angle; its beam is that cone less the blend's soft edge
    const spread = this.num(la, ["spotsize"]);
    const beam = spread * (1 - this.num(la, ["spotblend"]));
    this.lights.push({ kind: "spot", ...base, direction, spread, beam });
  }

  private object(ob: Ref, holder: string, out: Item[]): void {
    const id = this.sub(ob, ["id"]);
    if (this.ptr(id, ["lib"])) return this.leave("linked object");
    const type = this.num(ob, ["type"]);
    if (type === OB_EMPTY) {
      if (this.num(ob, ["transflag"]) & OB_DUPLICOLLECTION && this.optPtr(ob, ["dup_group", "instance_collection"])) this.leave("collection instance");
      else if (this.forceField(ob)) this.leave("force field");
      return;
    }
    const hidden = this.hiddenIn(ob);
    if (type === OB_CURVE) {
      const n = this.lines.length;
      this.curve(ob, holder, out, hidden);
      if (hidden && this.lines.length > n) {
        this.hiddenCount++;
        for (let i = n; i < this.lines.length; i++) this.lines[i] = { ...this.lines[i], tag: HIDDEN_TAG };
      }
      return;
    }
    if (type === OB_CURVES) {
      const n = this.lines.length;
      this.hair(ob, hidden);
      if (hidden && this.lines.length > n) {
        this.hiddenCount++;
        for (let i = n; i < this.lines.length; i++) this.lines[i] = { ...this.lines[i], tag: HIDDEN_TAG };
      }
      return;
    }
    if (type === OB_CAMERA) return this.camera(ob);
    if (type === OB_LAMP) {
      const n = this.lights.length;
      this.lamp(ob);
      // a lamp hidden in Blender comes in switched off, and is counted
      if (hidden && this.lights.length > n) {
        this.hiddenCount++;
        for (let i = n; i < this.lights.length; i++) this.lights[i] = { ...this.lights[i], on: false };
      }
      return;
    }
    // a text's evaluated outline is not stored in the file, so it is counted, not drawn
    if (type === OB_FONT) return this.leave("text");
    if (type === OB_SURFACE) return this.surfaceObject(ob, holder, out, hidden);
    if (type === OB_MBALL) {
      // a metaball's surface is made from its elements, which are not drawn: each element is counted
      const mb = this.refOf(this.ptr(ob, ["data"]), "MetaBall");
      const n = mb ? this.list(mb, ["elems"], "MetaElem").length : 0;
      if (n) this.skipped["metaball element"] = (this.skipped["metaball element"] ?? 0) + n;
      else this.leave("metaball");
      return;
    }
    const kind = LEFT_OUT.get(type) ?? KINDS_LEFT_OUT.get(type);
    if (kind) return this.leave(kind);
    if (type !== OB_MESH) return this.leave("other object");
    const me = this.refOf(this.ptr(ob, ["data"]), "Mesh");
    if (!me) return;
    const smooth = this.subsurf(ob);
    // a Subdivision Surface that is applied here is not one left out; any other modifier still is
    if (this.ptr(this.sub(ob, ["modifiers"]), ["first"]) && !(smooth && smooth.alone)) this.leave("unapplied modifier");
    if (this.ptr(this.sub(ob, ["constraints"]), ["first"])) this.leave("unapplied constraint");

    const m = this.meshData(me);
    const world = this.world(ob, 0);
    const wv = new Float64Array(3 * m.nv);
    for (let v = 0; v < m.nv; v++) {
      const [x, y, z] = [m.verts[3 * v], m.verts[3 * v + 1], m.verts[3 * v + 2]];
      for (let r = 0; r < 3; r++) wv[3 * v + r] = world[r * 4] * x + world[r * 4 + 1] * y + world[r * 4 + 2] * z + world[r * 4 + 3];
    }
    // edges no face uses come in as lines, chained where they share vertices
    const chains = this.looseChains(me, m);
    if (chains === null) this.leave("loose edges not read");
    else
      for (const chain of chains) {
        const points: number[] = [];
        for (const v of chain) points.push(wv[3 * v], wv[3 * v + 1], wv[3 * v + 2]);
        this.lines.push({ points, closed: false, ...(hidden ? { tag: HIDDEN_TAG } : {}) });
      }

    const slots = this.slots(ob, me);
    const name = this.nameOf(ob);
    const byKey = new Map<string, PartDraft>();
    // the mesh's UV map is read once, and only when a slot's picture needs it
    let uv: Float64Array | null | undefined;
    const uvMap = (): Float64Array | null => {
      if (uv === undefined) uv = this.uvs(me, m.corners.length);
      return uv;
    };
    const picture = new Map<bigint, boolean>();
    const textured = (key: bigint): boolean => {
      let known = picture.get(key);
      if (known === undefined) {
        known = this.textured(key, uvMap);
        picture.set(key, known);
      }
      return known;
    };
    // a colour attribute colours each face, except a face whose material shows a picture
    const colours = this.faceColours(me, m);
    // a face into the part of its material and colour; `pairs` gives its (u, v) at each corner, in the corners' order
    const put = (f: number, corners: number[], pairs: (map: Float64Array) => ArrayLike<number>): void => {
      const key = keyOf(f);
      const own = colours && !textured(key) ? faceColour(colours, f) : null;
      const pk = `${key}|${own ? `${own.r},${own.g},${own.b}` : ""}`;
      let part = byKey.get(pk);
      if (!part) {
        part = this.partOf(name, key, uvMap, own);
        byKey.set(pk, part);
      }
      part.faces.add(corners);
      // a textured part's (u, v) at each corner, in the face's corner order
      if (part.uvs) {
        const map = uvMap();
        part.uvs.add(map ? Array.from(pairs(map)) : []);
      }
    };
    // a face's slot is clamped to the object's slots, as Blender clamps it on load
    const keyOf = (f: number): bigint => (slots.length ? slots[m.mats ? Math.min(slots.length - 1, Math.max(0, m.mats[f])) : 0] : 0n);
    const pairsOf = (f: number, map: Float64Array): number[] => {
      const pairs: number[] = [];
      for (let c = m.offsets[f]; c < m.offsets[f + 1]; c++) pairs.push(map[2 * c], map[2 * c + 1]);
      return pairs;
    };
    // a face's corners as vertex numbers, or null for one that isn't whole
    const ringOf = (f: number): number[] | null => {
      const a = m.offsets[f];
      const z = m.offsets[f + 1];
      if (z - a < 3) return null;
      const ring: number[] = [];
      for (let c = a; c < z; c++) {
        const v = c >= 0 && c < m.corners.length ? m.corners[c] : -1;
        if (v < 0 || v >= m.nv) return null;
        ring.push(v);
      }
      return ring;
    };
    let levels = 0;
    const of: number[] = [];
    const rings: number[][] = [];
    if (smooth) {
      for (let f = 0; f < m.faces; f++) {
        const ring = ringOf(f);
        if (!ring) continue;
        of.push(f);
        rings.push(ring);
      }
      const sides = rings.reduce((n, r) => n + r.length, 0);
      levels = smoothLevels(sides, smooth.levels, this.room);
      if (levels) this.room -= sides * 4 ** (levels - 1);
      else if (sides) this.leave("smooth mesh kept as its cage");
    }
    if (levels) {
      const points: number[][] = [];
      for (let v = 0; v < m.nv; v++) points.push([wv[3 * v], wv[3 * v + 1], wv[3 * v + 2]]);
      const map = of.some((f) => textured(keyOf(f))) ? uvMap() : null;
      const fine = subdivideMesh({ points, faces: rings, ...this.creasesOf(me, m.nv), keepCorners: smooth!.keepCorners, uvs: map ? of.map((f) => pairsOf(f, map)) : null }, levels);
      fine.faces.forEach((ring, k) => put(of[fine.from[k]], ring.flatMap((v) => [fine.points[v][0], fine.points[v][1], fine.points[v][2]]), () => fine.uvs![k]));
    } else {
      for (let f = 0; f < m.faces; f++) {
        const ring = ringOf(f);
        if (ring) put(f, ring.flatMap((v) => [wv[3 * v], wv[3 * v + 1], wv[3 * v + 2]]), (map) => pairsOf(f, map));
      }
    }
    // an object hidden in Blender is counted once, whether it comes in as parts, lines or both
    if (hidden && (byKey.size || chains?.length)) this.hiddenCount++;
    if (!byKey.size) return;
    const sets = this.setsOf(ob, me);
    for (const part of byKey.values()) {
      if (hidden) part.tag = HIDDEN_TAG;
      if (sets) part.extras = sets;
    }
    out.push({ holder, parts: [...byKey.values()] });
  }

  /**
   * The Catmull-Clark Subdivision Surface an object is shown with: the first modifier that is on in the viewport, so
   * that nothing left out changes the mesh before it. `alone` when the object has no other modifier.
   */
  private subsurf(ob: Ref): { levels: number; keepCorners: boolean; alone: boolean } | null {
    let addr = this.ptr(this.sub(ob, ["modifiers"]), ["first"]);
    const first = addr;
    for (let i = 0; i < 64 && addr; i++) {
      const md = this.refOf(addr, "ModifierData");
      if (!md) return null;
      const next = this.ptr(md, ["next"]);
      // mode 1 is "on in the viewport"
      if (this.num(md, ["mode"]) & 1) {
        const sub = this.num(md, ["type"]) === MODIFIER_SUBSURF ? this.refOf(addr, "SubsurfModifierData") : null;
        // subdivType 1 is "simple", which splits faces without smoothing them
        if (!sub || this.num(sub, ["subdivType"]) !== 0) return null;
        const levels = this.num(sub, ["levels"]);
        // boundarySmooth 1 is "keep corners"
        return levels >= 1 ? { levels, keepCorners: this.has(sub, ["boundarySmooth"]) && this.num(sub, ["boundarySmooth"]) === 1, alone: addr === first && !next } : null;
      }
      addr = next;
    }
    return null;
  }

  /**
   * A mesh's creases, 0 to 1, as levels of sharpness (Blender's square times 10): the "crease_edge" and "crease_vert"
   * layers, else the MEdge records' own crease byte.
   */
  private creasesOf(me: Ref, nv: number): { creases: [number, number, number][]; corners: [number, number][] } {
    const sharp = (c: number): number => (c >= 1 ? Infinity : c > 0 ? c * c * 10 : 0);
    const creases: [number, number, number][] = [];
    const corners: [number, number][] = [];
    const floats = (name: string, count: number, data: string[]): Float32Array | null => {
      const raw = this.attribute(me, name, count) ?? this.layer(me, data, name);
      return raw && raw.len >= 4 * count ? Float32Array.from({ length: count }, (_, i) => this.dv.getFloat32(raw.at + 4 * i, this.le)) : null;
    };
    floats("crease_vert", nv, ["vdata", "vert_data"])?.forEach((c, v) => {
      if (sharp(c)) corners.push([v, sharp(c)]);
    });
    const ne = this.has(me, ["totedge", "edges_num"]) ? this.num(me, ["totedge", "edges_num"]) : 0;
    if (ne <= 0) return { creases, corners };
    const byEdge = floats("crease_edge", ne, ["edge_data", "edata"]);
    const ev = this.attribute(me, ".edge_verts", ne) ?? this.layer(me, ["edge_data", "edata"], ".edge_verts");
    if (byEdge && ev && ev.len >= 8 * ne) {
      const ends = this.ints(ev, 2 * ne);
      byEdge.forEach((c, e) => {
        if (sharp(c)) creases.push([ends[2 * e], ends[2 * e + 1], sharp(c)]);
      });
      return { creases, corners };
    }
    const medge = this.optPtr(me, ["medge"]) || this.layerPtrOfType(me, ["edge_data", "edata"], CD_MEDGE) || 0n;
    if (!medge) return { creases, corners };
    for (let e = 0; e < ne; e++) {
      const rec = this.elem(medge, "MEdge", e);
      const c = byEdge ? byEdge[e] : this.has(rec, ["crease"]) ? (this.num(rec, ["crease"]) & 255) / 255 : 0;
      if (sharp(c)) creases.push([this.num(rec, ["v1"]), this.num(rec, ["v2"]), sharp(c)]);
    }
    return { creases, corners };
  }

  /** An object's material slots, each the address of its material (zero for none), in slot order. */
  private slots(ob: Ref, me: Ref): bigint[] {
    const n = this.num(ob, ["totcol"]);
    const obMats = this.optPtr(ob, ["mat"]);
    const meMats = this.optPtr(me, ["mat"]);
    const meCount = this.num(me, ["totcol"]);
    const bits = this.raw(this.optPtr(ob, ["matbits"]));
    const out: bigint[] = [];
    for (let i = 0; i < n; i++) {
      // a slot linked to the object keeps its material in the object, not the mesh
      const linked = bits !== null && i < bits.len && this.bytes[bits.at + i] !== 0;
      const list = linked ? obMats : meMats;
      const count = linked ? n : meCount;
      const arr = this.raw(list);
      out.push(list && i < count && arr && arr.len >= (i + 1) * this.ptrSize ? this.readPtr(arr.at + i * this.ptrSize) : 0n);
    }
    return out;
  }

  /**
   * A material's surface: the Principled BSDF's Base Color (a colour, or the Image Texture node's image it comes
   * through), its Alpha as the see-through share when it is not linked, else the viewport colour as the colour.
   */
  private surfaceOf(addr: bigint): Surface {
    if (!addr) return {};
    const known = this.surfaces.get(addr);
    if (known) return known;
    const mat = this.refOf(addr, "Material");
    const out = mat ? this.surface(mat) : {};
    this.surfaces.set(addr, out);
    return out;
  }

  private surface(mat: Ref): Surface {
    const mode = this.modeOf(mat);
    // a file before the node editor (2.41, say) has no node tree: its material is its viewport colour
    const tree = this.refOf(this.optPtr(mat, ["nodetree"]), "bNodeTree");
    if (tree) {
      const links = this.list(tree, ["links"], "bNodeLink");
      for (const node of this.list(tree, ["nodes"], "bNode")) {
        if (this.str(node, ["idname"]) !== PRINCIPLED) continue;
        const socks = this.list(node, ["inputs"], "bNodeSocket");
        const sock = (id: string): Ref | undefined => socks.find((x) => this.str(x, ["identifier"]) === id);
        const out: Surface = {};
        const base = sock("Base Color");
        const from = base ? this.linkedFrom(links, base) : null;
        if (from && this.str(from, ["idname"]) === TEX_IMAGE) {
          const image = this.optPtr(from, ["id"]);
          if (image) out.image = image;
        }
        const v = base ? this.refOf(this.ptr(base, ["default_value"]), "bNodeSocketValueRGBA") : null;
        if (v) {
          const [r, g, b] = this.floats(v, ["value"], 3);
          out.color = { r: toSrgb(r), g: toSrgb(g), b: toSrgb(b) };
        }
        const alpha = sock("Alpha");
        const av = alpha && !this.linkedFrom(links, alpha) ? this.refOf(this.ptr(alpha, ["default_value"]), "bNodeSocketValueFloat") : null;
        if (av) out.opacity = clamp01(this.num(av, ["value"]));
        const scalar = (id: string): number | undefined => {
          const sk = sock(id);
          const fv = sk && !this.linkedFrom(links, sk) ? this.refOf(this.ptr(sk, ["default_value"]), "bNodeSocketValueFloat") : null;
          return fv ? this.num(fv, ["value"]) : undefined;
        };
        out.roughness = scalar("Roughness");
        out.metallic = scalar("Metallic");
        return { ...out, ...mode };
      }
    }
    return {
      color: { r: toSrgb(this.num(mat, ["r"])), g: toSrgb(this.num(mat, ["g"])), b: toSrgb(this.num(mat, ["b"])) },
      ...mode,
    };
  }

  /**
   * A material's blend mode, its alpha cutoff and its render method. From Blender 4.2 the render method (dithered or
   * blended) is kept in surface_render_method, and Blender's blend_method is worked out from it (dithered is hashed,
   * blended is blend, as rna_material.cc has it), so the stored blend_method is read only in files without the render
   * method. A file before 4.2 has no opaque-or-see-through choice beyond its stored blend_method, which is what decides.
   */
  private modeOf(mat: Ref): Pick<Surface, "blend" | "cutoff" | "render"> {
    const render = this.has(mat, ["surface_render_method"]) ? (this.num(mat, ["surface_render_method"]) === 1 ? "blended" : "dithered") : null;
    // a file that has no blend_method field reads as opaque; the cutoff is null where the file has no alpha_threshold
    const stored = this.has(mat, ["blend_method"]) ? this.num(mat, ["blend_method"]) : 0;
    const blend: BlendMode = render === "blended" ? "blend" : render === "dithered" ? "hashed" : (BLEND_METHODS[stored] ?? "other");
    const cutoff = this.has(mat, ["alpha_threshold"]) ? this.num(mat, ["alpha_threshold"]) : null;
    return { blend, cutoff, render };
  }

  /** Every material in the file, with the values its surface gives (read, not drawn, apart from the Alpha share). */
  materials(): BlendMaterial[] {
    const out: BlendMaterial[] = [];
    for (const b of this.blocks) {
      if (b.code !== CODE_MA || b.addr === 0n) continue;
      const mat = this.refOf(b.addr, "Material");
      if (!mat) continue;
      const surf = this.surface(mat);
      out.push({
        name: this.nameOf(mat),
        blend: surf.blend ?? "other",
        cutoff: surf.cutoff ?? null,
        render: surf.render ?? null,
        alpha: surf.opacity ?? null,
        roughness: surf.roughness ?? null,
        metallic: surf.metallic ?? null,
      });
    }
    return out;
  }

  /** The node a socket's link comes from, when a link in the tree ends at this socket. */
  private linkedFrom(links: Ref[], sock: Ref): Ref | null {
    for (const l of links) {
      const to = this.refOf(this.ptr(l, ["tosock"]), "bNodeSocket");
      if (to?.at !== sock.at) continue;
      return this.refOf(this.ptr(l, ["fromnode"]), "bNode");
    }
    return null;
  }

  /**
   * The part a material's faces make: textured when its picture is read and the mesh has a UV map, else
   * coloured by the material's base colour (or by the face colour `colour` a colour attribute gives), with its
   * see-through share when the file gives one.
   */
  private partOf(name: string, key: bigint, uvMap: () => Float64Array | null, colour?: RGB | null): PartDraft {
    const surf = this.surfaceOf(key);
    const texture = surf.image !== undefined ? this.textureOf(surf.image) : -1;
    const textured = texture >= 0 && uvMap() !== null;
    if (texture >= 0 && !textured) this.leave("texture with no UV map");
    // an opaque material is drawn solid whatever its Alpha says; the others keep their see-through share
    const seeThrough = surf.opacity !== undefined && surf.opacity < 1 && surf.blend !== "opaque";
    const opacity = seeThrough ? { opacity: surf.opacity } : {};
    if (textured) return { name, faces: new FacesBuilder(), texture, uvs: new UvsBuilder(), ...opacity };
    const own = colour ?? surf.color;
    return { name, faces: new FacesBuilder(), ...(own ? { color: own } : {}), ...opacity };
  }

  /** Whether a material's faces take its picture: it has one that is read, and the mesh has a UV map to place it. */
  private textured(key: bigint, uvMap: () => Float64Array | null): boolean {
    const surf = this.surfaceOf(key);
    return surf.image !== undefined && this.textureOf(surf.image) >= 0 && uvMap() !== null;
  }

  /** The index of an image's texture, read once: its packed bytes, as PNG or JPEG, else -1 (counted as left out). */
  private textureOf(image: bigint): number {
    const known = this.textureAt.get(image);
    if (known !== undefined) return known;
    let index = -1;
    const img = this.refOf(image, "Image");
    const pf = img && this.optPtr(img, ["packedfile"]) ? this.refOf(this.ptr(img, ["packedfile"]), "PackedFile") : null;
    const data = pf ? this.raw(this.ptr(pf, ["data"])) : null;
    if (img && pf && data) {
      const size = this.num(pf, ["size"]);
      const bytes = this.bytes.subarray(data.at, data.at + Math.min(size, data.len));
      const mime = mimeOf(bytes);
      if (!mime) this.leave("texture image not in PNG or JPEG");
      else {
        // a Blender UV map runs 0 to 1 across the face, so the picture's width in the model is the Collada convention: one metre
        this.textures.push({ name: this.nameOf(img), image: Uint8Array.from(bytes), mime, size: 1000 / this.mmPerUnit() });
        index = this.textures.length - 1;
      }
    } else if (img) {
      this.leave("texture image not saved in the file");
    }
    this.textureAt.set(image, index);
    return index;
  }

  /**
   * A mesh's first UV map: a float2 per corner (8 bytes), or an MLoopUV (12 bytes: its uv, then a flag), in Blender
   * 3.5 and before; Blender 5.0 keeps it in its attribute storage. Null when the mesh has no UVMap layer.
   */
  private uvs(me: Ref, nl: number): Float64Array | null {
    // a mesh with no corners has no UV data block to find, and nothing to read
    if (nl === 0) return new Float64Array(0);
    const raw = this.attribute(me, "UVMap", nl) ?? this.layer(me, ["corner_data", "ldata"], "UVMap");
    if (!raw) return null;
    const stride = raw.len === 8 * nl ? 8 : raw.len === 12 * nl ? 12 : 0;
    // a layer of another size is not a UV map this reader knows: its textures are left out, not the file
    if (!stride) {
      this.leave("UV map of an unknown size");
      return null;
    }
    const out = new Float64Array(2 * nl);
    for (let c = 0; c < nl; c++) {
      out[2 * c] = this.dv.getFloat32(raw.at + stride * c, this.le);
      out[2 * c + 1] = this.dv.getFloat32(raw.at + stride * c + 4, this.le);
    }
    return out;
  }

  /**
   * A legacy curve's Bezier, poly and NURBS splines, through their evaluated points (each Bezier segment sampled at its
   * resolution, a NURBS spline at its resolution as Blender's makeCurve samples it), in the object's world space, as lines.
   * A NURBS surface (more than one row of points) is counted, not drawn.
   */
  private curve(ob: Ref, holder: string, out: Item[], hidden: boolean): void {
    const cu = this.refOf(this.ptr(ob, ["data"]), "Curve");
    if (!cu) return;
    // a bevel object or taper object shapes the curve from another object: the curve comes in as its line, and is counted
    const shaped = this.optPtr(cu, ["bevobj"]) !== 0n || this.optPtr(cu, ["taperobj"]) !== 0n;
    const ext1 = this.num(cu, ["ext1"]);
    const ext2 = this.num(cu, ["ext2"]);
    if (!shaped && (ext1 > 0 || ext2 > 0)) {
      const solid = this.solidOf(ob, cu, holder, ext1, ext2, hidden);
      if (solid) out.push(solid);
      else this.leave("curve or surface");
      return;
    }
    // a bevel object (bevel_mode OBJECT, no taper object) makes the curve's solid, its profile being the bevel object's own points
    const objectSolid = this.optPtr(cu, ["bevobj"]) !== 0n && this.optPtr(cu, ["taperobj"]) === 0n ? this.objectSolid(ob, cu, holder, hidden) : null;
    if (objectSolid) out.push(objectSolid);
    else if (this.optPtr(cu, ["bevobj"]) !== 0n) this.leave("bevel object");
    if (this.optPtr(cu, ["taperobj"]) !== 0n) this.leave("taper object");
    const world = this.world(ob, 0);
    // a curve that is not 3D (Blender's CU_3D flag clear) has no height: its points' z is taken as zero
    const flat = (this.num(cu, ["flag"]) & CU_3D) === 0;
    let unread = false;
    // a flat curve's fill (its FRONT or BACK bit): the region inside its closed splines, when every spline is closed
    const fill = flat && (this.num(cu, ["flag"]) & (CU_FRONT | CU_BACK)) !== 0;
    const rings: number[][] = [];
    let allClosed = true;
    for (const nu of this.list(cu, ["nurb"], "Nurb")) {
      const type = this.num(nu, ["type"]);
      const closed = (this.num(nu, ["flagu"]) & CU_NURB_CYCLIC) !== 0;
      const pts = type === CU_BEZIER ? this.bezierPoints(nu, closed) : type === CU_POLY ? this.polyPoints(nu) : type === CU_NURBS ? this.nurbPoints(nu) : null;
      if (!pts || pts.length === 0) {
        unread = true;
        continue;
      }
      if (closed) rings.push(pts.map((v, i) => (i % 3 === 2 && flat ? 0 : v)));
      else allClosed = false;
      const placed: number[] = [];
      for (let i = 0; i < pts.length; i += 3) {
        const [x, y, z] = [pts[i], pts[i + 1], flat ? 0 : pts[i + 2]];
        for (let r = 0; r < 3; r++) placed.push(world[r * 4] * x + world[r * 4 + 1] * y + world[r * 4 + 2] * z + world[r * 4 + 3]);
      }
      this.lines.push({ points: placed, closed, ...(hidden ? { tag: HIDDEN_TAG } : {}) });
    }
    if (fill && allClosed && rings.length > 0) {
      const tris = fillFaces(rings);
      if (tris && tris.length > 0) {
        const part = this.partOf(this.nameOf(ob), this.surfaceKey(ob, cu), () => null, null);
        for (const f of tris) {
          const placed: number[] = [];
          for (let i = 0; i < f.length; i += 3) {
            const [x, y, z] = [f[i], f[i + 1], f[i + 2]];
            for (let r = 0; r < 3; r++) placed.push(world[r * 4] * x + world[r * 4 + 1] * y + world[r * 4 + 2] * z + world[r * 4 + 3]);
          }
          part.faces.add(placed);
        }
        if (hidden) part.tag = HIDDEN_TAG;
        out.push({ holder, parts: [part] });
      } else this.leave("curve or surface");
    }
    if (unread) this.leave("curve or surface");
  }

  /**
   * A hair object's curves (Blender's Curves): each curve with two or more points comes in as a 3D polyline through its
   * points, in the object's world space. The points are the geometry's position layer, each curve's run is curve_offsets
   * (curve_size + 1 ints); a curve with one point is counted, as a line with one point is nothing to draw.
   */
  private hair(ob: Ref, hidden: boolean): void {
    const hc = this.refOf(this.ptr(ob, ["data"]), "Curves");
    if (!hc) return this.leave("hair curves");
    const geo = this.sub(hc, ["geometry"]);
    const points = this.num(geo, ["point_size"]);
    const curves = this.num(geo, ["curve_size"]);
    const pos = this.layer(geo, ["point_data"], "position");
    const offs = this.raw(this.ptr(geo, ["curve_offsets"]));
    if (!pos || !offs || curves < 1) return this.leave("hair curves");
    const off = this.ints(offs, curves + 1);
    if (off[curves] !== points) return this.leave("hair curves");
    const world = this.world(ob, 0);
    for (let c = 0; c < curves; c++) {
      const a = off[c];
      const b = off[c + 1];
      if (b - a < 2) {
        this.leave("hair curve with one point");
        continue;
      }
      const placed: number[] = [];
      for (let p = a; p < b; p++) {
        const x = this.dv.getFloat32(pos.at + 12 * p, this.le);
        const y = this.dv.getFloat32(pos.at + 12 * p + 4, this.le);
        const z = this.dv.getFloat32(pos.at + 12 * p + 8, this.le);
        for (let r = 0; r < 3; r++) placed.push(world[r * 4] * x + world[r * 4 + 1] * y + world[r * 4 + 2] * z + world[r * 4 + 3]);
      }
      this.lines.push({ points: placed, closed: false, ...(hidden ? { tag: HIDDEN_TAG } : {}) });
    }
  }

  /**
   * A curve's solid as Blender makes it: a round bevel (Curve.ext2 is its depth, bevresol its resolution, and the caps
   * bit fills an open spline's ends) with or without an extrusion (Curve.ext1, which splits the profile apart), on a
   * round bevel_mode, with the fill bits (Curve.flag's front and back) choosing the whole loop, a half or a quarter of
   * it. Each spline is swept from its own points (blendBevel.ts), in the object's world space, as one part in the
   * curve's first material. A flat (2D) curve's fill bits also fill its closed splines at the bevel's top and bottom,
   * with the fill as its own faces (Blender's bevels_to_filledpoly). Null where the solid is not one of these, so the
   * caller counts it and draws nothing.
   */
  private solidOf(ob: Ref, cu: Ref, holder: string, ext1: number, ext2: number, hidden: boolean): Item | null {
    const flag = this.num(cu, ["flag"]);
    // a file from before the profile bevel (2.90) has no bevel_mode: its bevel is round
    const bevelMode = this.has(cu, ["bevel_mode"]) ? this.num(cu, ["bevel_mode"]) : BEVEL_ROUND;
    // a bevel by object is not made here (its shape is another object's curve)
    if (bevelMode !== BEVEL_ROUND && bevelMode !== BEVEL_PROFILE) return null;
    const is3D = (flag & CU_3D) !== 0;
    const caps = (flag & CU_FILL_CAPS) !== 0;
    const fill: BevelFill = (flag & CU_FRONT) !== 0 && (flag & CU_BACK) !== 0 ? "half" : (flag & CU_FRONT) !== 0 ? "front" : (flag & CU_BACK) !== 0 ? "back" : "full";
    const resolution = this.num(cu, ["bevresol"]);
    // a profile bevel's quarter: its sampled points, which take the round's place (null where the profile is not read)
    let profile: [number, number][] | undefined;
    if (bevelMode === BEVEL_PROFILE) {
      const quarter = this.profileQuarter(cu, resolution);
      if (!quarter) return null;
      profile = quarter;
    }
    const world = this.world(ob, 0);
    const faces: number[][] = [];
    // a flat curve's closed splines, as the rings their bevel's back and front fills are made of
    const backRings: number[][] = [];
    const frontRings: number[][] = [];
    // each spline's points and whether it is closed, read first: a flat curve's closed splines decide which are reversed
    const splines: { pts: number[]; tangents: number[] | null; closed: boolean }[] = [];
    for (const nu of this.list(cu, ["nurb"], "Nurb")) {
      const type = this.num(nu, ["type"]);
      const closed = (this.num(nu, ["flagu"]) & CU_NURB_CYCLIC) !== 0;
      const raw = type === CU_BEZIER ? this.bezierPoints(nu, closed) : type === CU_POLY ? this.polyPoints(nu) : type === CU_NURBS ? this.nurbPoints(nu) : null;
      if (!raw || raw.length < 6) return null;
      // a point's radius or tilt changes its profile or its frame (Blender interpolates them along the spline); not made here
      if (this.pointsScaledOrTilted(nu, type)) return null;
      // a curve that is not 3D has no height: its points' z is taken as zero, as the line of curve() takes it
      const pts = is3D ? raw : raw.map((v, i) => (i % 3 === 2 ? 0 : v));
      const tangents = type === CU_BEZIER ? this.bezierEndTangents(nu, closed, pts.length / 3) : null;
      splines.push({ pts, tangents, closed });
    }
    // Blender's bevel list of a closed flat spline is reversed in some cases (blendBevel.ts's bevelReversed)
    const reversed = is3D ? [] : bevelReversed(splines.filter((s) => s.closed).map((s) => s.pts));
    let k = 0;
    for (const sp of splines) {
      let pts = sp.pts;
      if (!is3D && sp.closed && reversed[k++]) pts = reverseRing(pts);
      const sweep = solidSweep(pts, { closed: sp.closed, is3D, radius: ext2, resolution, caps, extrude: ext1, fill, tangents: sp.tangents ?? undefined, profile });
      if (!sweep) return null;
      for (const f of sweep.faces) faces.push(f);
      if (sp.closed) {
        backRings.push(sweep.first);
        frontRings.push(sweep.last);
      }
    }
    // a flat curve's fill: the closed splines' region at the bottom (BACK) and top (FRONT) of the bevel
    if (!is3D) {
      const planes: number[][][] = [];
      if ((flag & CU_BACK) !== 0 && backRings.length) planes.push(backRings);
      if ((flag & CU_FRONT) !== 0 && frontRings.length) planes.push(frontRings);
      for (const rings of planes) {
        const tris = fillFaces(rings);
        if (!tris) return null;
        for (const f of tris) faces.push(f);
      }
    }
    if (faces.length === 0) return null;
    const part = this.partOf(this.nameOf(ob), this.surfaceKey(ob, cu), () => null, null);
    for (const f of faces) {
      const placed: number[] = [];
      for (let i = 0; i < f.length; i += 3) {
        const [x, y, z] = [f[i], f[i + 1], f[i + 2]];
        for (let r = 0; r < 3; r++) placed.push(world[r * 4] * x + world[r * 4 + 1] * y + world[r * 4 + 2] * z + world[r * 4 + 3]);
      }
      part.faces.add(placed);
    }
    if (hidden) {
      part.tag = HIDDEN_TAG;
      this.hiddenCount++;
    }
    return { holder, parts: [part] };
  }

  /**
   * A bevel object's solid (Curve.bevel_mode OBJECT, Curve.bevobj): each spline of the bevel object (a curve with no bevel
   * or extrusion of its own) is the profile, as curve_bevel.cc's curve_bevel_make_from_object gives it: its evaluated points
   * in the object's own space, the horizontal is -x times the object's scale x and the vertical is y times its scale y (the
   * object's place and turn are not used), an open or cyclic profile as its spline is. Each curve spline is swept along each
   * profile (blendBevel.ts). Null where the bevel object is not one of these or the solid is not made here.
   */
  private objectSolid(ob: Ref, cu: Ref, holder: string, hidden: boolean): Item | null {
    // a file from before the bevel mode (2.90) has none: a curve with a bevel object is bevelled by it then
    const mode = this.has(cu, ["bevel_mode"]) ? this.num(cu, ["bevel_mode"]) : BEVEL_OBJECT;
    if (mode !== BEVEL_OBJECT) return null;
    const bo = this.refOf(this.ptr(cu, ["bevobj"]), "Object");
    const bcu = bo ? this.refOf(this.ptr(bo, ["data"]), "Curve") : null;
    if (!bo || !bcu) return null;
    // a bevel object with its own bevel or extrusion is not used by Blender, so the curve has no solid here
    if (this.num(bcu, ["ext1"]) !== 0 || this.num(bcu, ["ext2"]) !== 0) return null;
    const [facx, facy] = this.floats(bo, ["size"], 3);
    const flag = this.num(cu, ["flag"]);
    const is3D = (flag & CU_3D) !== 0;
    const caps = (flag & CU_FILL_CAPS) !== 0;
    // the profiles: one for each of the bevel object's splines, in its own space (the horizontal is -x * facx, the vertical y * facy)
    const profiles: { pts: [number, number][]; closed: boolean }[] = [];
    for (const nu of this.list(bcu, ["nurb"], "Nurb")) {
      const type = this.num(nu, ["type"]);
      const closed = (this.num(nu, ["flagu"]) & CU_NURB_CYCLIC) !== 0;
      const raw = type === CU_BEZIER ? this.bezierPoints(nu, closed) : type === CU_POLY ? this.polyPoints(nu) : type === CU_NURBS ? this.nurbPoints(nu) : null;
      if (!raw || raw.length < 6 || this.pointsScaledOrTilted(nu, type)) return null;
      const pts: [number, number][] = [];
      for (let i = 0; i < raw.length; i += 3) pts.push([-raw[i] * facx, raw[i + 1] * facy]);
      profiles.push({ pts, closed });
    }
    if (profiles.length === 0) return null;
    const world = this.world(ob, 0);
    const faces: number[][] = [];
    for (const nu of this.list(cu, ["nurb"], "Nurb")) {
      const type = this.num(nu, ["type"]);
      const closed = (this.num(nu, ["flagu"]) & CU_NURB_CYCLIC) !== 0;
      const raw = type === CU_BEZIER ? this.bezierPoints(nu, closed) : type === CU_POLY ? this.polyPoints(nu) : type === CU_NURBS ? this.nurbPoints(nu) : null;
      if (!raw || raw.length < 6 || this.pointsScaledOrTilted(nu, type)) return null;
      const pts = is3D ? raw : raw.map((v, i) => (i % 3 === 2 ? 0 : v));
      const tangents = type === CU_BEZIER ? this.bezierEndTangents(nu, closed, pts.length / 3) : null;
      for (const section of profiles) {
        const sweep = solidSweep(pts, { closed, is3D, radius: 0, resolution: 0, caps, extrude: 0, fill: "full", tangents: tangents ?? undefined, section });
        if (!sweep) return null;
        for (const f of sweep.faces) faces.push(f);
      }
    }
    if (faces.length === 0) return null;
    const part = this.partOf(this.nameOf(ob), this.surfaceKey(ob, cu), () => null, null);
    for (const f of faces) {
      const placed: number[] = [];
      for (let i = 0; i < f.length; i += 3) {
        const [x, y, z] = [f[i], f[i + 1], f[i + 2]];
        for (let r = 0; r < 3; r++) placed.push(world[r * 4] * x + world[r * 4 + 1] * y + world[r * 4 + 2] * z + world[r * 4 + 3]);
      }
      part.faces.add(placed);
    }
    if (hidden) {
      part.tag = HIDDEN_TAG;
      this.hiddenCount++;
    }
    return { holder, parts: [part] };
  }

  /**
   * A profile bevel's quarter (Curve.bevel_profile, curve_bevel.cc's bevel_quarter_fill): the profile's sampled points, one
   * for each step of the bevel resolution, at unit size, with the first one (1, 0) as Blender sets it. The sampling is
   * blendBevel.ts's curveProfileSegments, from the control points and flags of the file's CurveProfile. Null where the
   * profile is not there or its segment count is not the resolution's (Blender's bevel asserts that they agree).
   */
  private profileQuarter(cu: Ref, resolution: number): [number, number][] | null {
    if (!this.has(cu, ["bevel_profile"])) return null;
    const cp = this.refOf(this.ptr(cu, ["bevel_profile"]), "CurveProfile");
    if (!cp) return null;
    const n = this.num(cp, ["path_len"]);
    if (n < 2 || this.num(cp, ["segments_len"]) !== resolution + 1) return null;
    const path = this.ptr(cp, ["path"]);
    const points: ProfilePoint[] = [];
    for (let i = 0; i < n; i++) {
      const r = this.arrayAt(path, "CurveProfilePoint", i);
      if (!r) return null;
      const h1 = this.floats(r, ["h1_loc"], 2);
      const h2 = this.floats(r, ["h2_loc"], 2);
      points.push({ x: this.num(r, ["x"]), y: this.num(r, ["y"]), h1: this.num(r, ["h1"]), h2: this.num(r, ["h2"]), h1Loc: [h1[0], h1[1]], h2Loc: [h2[0], h2[1]] });
    }
    const flag = this.num(cp, ["flag"]);
    const segs = curveProfileSegments({
      points,
      straightEdges: (flag & PROF_SAMPLE_STRAIGHT_EDGES) !== 0,
      evenLengths: (flag & PROF_SAMPLE_EVEN_LENGTHS) !== 0,
      segments: resolution + 1,
    });
    if (!segs) return null;
    return segs.map((s, i): [number, number] => (i === 0 ? [1, 0] : [s.x, s.y]));
  }

  /**
   * Whether any of a spline's points has a radius other than 1 or a tilt other than 0 (Blender's BezTriple and BPoint
   * radius and tilt, the defaults). The bevel's profile is scaled and turned by them along the spline, which is not made
   * here, so such a spline's solid is not drawn. A point the reader cannot find counts as one that has them.
   */
  private pointsScaledOrTilted(nu: Ref, type: number): boolean {
    const n = this.num(nu, ["pntsu"]);
    const bezier = type === CU_BEZIER;
    const arr = this.ptr(nu, [bezier ? "bezt" : "bp"]);
    for (let i = 0; i < n; i++) {
      const r = this.arrayAt(arr, bezier ? "BezTriple" : "BPoint", i);
      if (!r) return true;
      const radius = this.num(r, ["radius"]);
      const tilt = this.has(r, ["tilt"]) ? this.num(r, ["tilt"]) : this.has(r, ["alfa"]) ? this.num(r, ["alfa"]) : 0;
      if (radius !== 1 || tilt !== 0) return true;
    }
    return false;
  }

  /**
   * The tangents Blender's bevel takes at a Bezier spline's points (flat x, y, z), where they are not the chords':
   * an open spline's first and last points take their handles' directions (the right handle of the first point less
   * the key, the key less the left handle of the last), and the others are NaN (the chords' average, as before). One
   * entry per point bezierPoints gives (points of them).
   */
  private bezierEndTangents(nu: Ref, closed: boolean, points: number): number[] | null {
    const n = this.num(nu, ["pntsu"]);
    const bz = this.ptr(nu, ["bezt"]);
    if (n < 2 || !bz) return null;
    const out: number[] = new Array(3 * points).fill(NaN);
    if (closed) return out;
    const first = this.arrayAt(bz, "BezTriple", 0);
    const last = this.arrayAt(bz, "BezTriple", n - 1);
    if (!first || !last) return null;
    const fv = this.floats(first, ["vec"], 9);
    const lv = this.floats(last, ["vec"], 9);
    for (let k = 0; k < 3; k++) {
      out[k] = fv[6 + k] - fv[3 + k];
      out[3 * (points - 1) + k] = lv[3 + k] - lv[k];
    }
    return out;
  }

  /**
   * A Bezier spline's points: each curved segment at its resolution (t = 0 up to 1 in steps), a straight one (both its
   * ends vector handles) as its start only, then the last key when open. Blender's evaluated curve gives the same points.
   */
  private bezierPoints(nu: Ref, closed: boolean): number[] | null {
    const n = this.num(nu, ["pntsu"]);
    const res = Math.max(1, this.num(nu, ["resolu"]));
    const bz = this.ptr(nu, ["bezt"]);
    if (n < 2 || !bz) return null;
    const at = (i: number): Ref | null => this.arrayAt(bz, "BezTriple", i);
    const out: number[] = [];
    const segs = closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const a = at(i);
      const b = at((i + 1) % n);
      if (!a || !b) return null;
      // a BezTriple's vec[3][3]: the left handle, the key, the right handle
      const av = this.floats(a, ["vec"], 9);
      const bv = this.floats(b, ["vec"], 9);
      const p0 = av.slice(3, 6);
      const p1 = av.slice(6, 9);
      const p2 = bv.slice(0, 3);
      const p3 = bv.slice(3, 6);
      const straight = this.num(a, ["h2"]) === HD_VECT && this.num(b, ["h1"]) === HD_VECT;
      const steps = straight ? 1 : res;
      for (let j = 0; j < steps; j++) {
        const t = j / steps;
        const u = 1 - t;
        for (let k = 0; k < 3; k++) {
          out.push(u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k]);
        }
      }
    }
    if (!closed) {
      const last = at(n - 1);
      if (!last) return null;
      out.push(...this.floats(last, ["vec"], 9).slice(3, 6));
    }
    return out;
  }

  /**
   * A NURBS spline's points, through the evaluation in nurbCurvePoints. Each BPoint holds x, y, z and its weight.
   * A spline with more than one row of points is a surface, which is not drawn (null).
   */
  private nurbPoints(nu: Ref): number[] | null {
    if (this.num(nu, ["pntsv"]) > 1) return null;
    const n = this.num(nu, ["pntsu"]);
    const bp = this.ptr(nu, ["bp"]);
    if (n < 2 || !bp) return null;
    const flat: number[] = [];
    for (let i = 0; i < n; i++) {
      const r = this.arrayAt(bp, "BPoint", i);
      if (!r) return null;
      flat.push(...this.floats(r, ["vec"], 4));
    }
    return nurbCurvePoints(flat, this.num(nu, ["orderu"]), this.num(nu, ["flagu"]), Math.max(1, this.num(nu, ["resolu"])));
  }

  /** A poly spline's points: each BPoint's x, y and z (its w is not a position). */
  private polyPoints(nu: Ref): number[] | null {
    const n = this.num(nu, ["pntsu"]);
    const bp = this.ptr(nu, ["bp"]);
    if (n < 2 || !bp) return null;
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      const r = this.arrayAt(bp, "BPoint", i);
      if (!r) return null;
      out.push(...this.floats(r, ["vec"], 3));
    }
    return out;
  }

  /**
   * A surface object's NURBS surfaces, each evaluated to its grid of points (nurbSurfacePoints) and drawn as quads in the
   * object's world space, as one part in the object's material. A surface with a row of one point is Blender's line, not
   * a surface: an object with any such spline, or with a spline that is not NURBS, is counted "curve or surface" and nothing
   * of it is drawn.
   */
  private surfaceObject(ob: Ref, holder: string, out: Item[], hidden: boolean): void {
    const cu = this.refOf(this.ptr(ob, ["data"]), "Curve");
    if (!cu) return;
    const grids: { cols: number; rows: number; xyz: number[]; wrapU: boolean; wrapV: boolean }[] = [];
    for (const nu of this.list(cu, ["nurb"], "Nurb")) {
      // a direction with Bezier knots and no endpoint evaluates to no points in Blender (checked: every such surface is empty)
      const flagu = this.num(nu, ["flagu"]);
      const flagv = this.num(nu, ["flagv"]);
      const bezierOpen = ((flagu & CU_NURB_BEZIER) !== 0 && (flagu & CU_NURB_ENDPOINT) === 0) || ((flagv & CU_NURB_BEZIER) !== 0 && (flagv & CU_NURB_ENDPOINT) === 0);
      if (bezierOpen) return this.leave("empty surface");
      const grid = this.num(nu, ["type"]) === CU_NURBS ? this.surfaceGrid(nu) : null;
      if (!grid) return this.leave("curve or surface");
      grids.push(grid);
    }
    if (grids.length === 0) return;
    const world = this.world(ob, 0);
    const part = this.partOf(this.nameOf(ob), this.surfaceKey(ob, cu), () => null, null);
    for (const g of grids) {
      // a grid point's index: U is the outer run, V the inner one (nurbSurfacePoints' order); a wrapped direction closes
      // its last row or column of quads on the first
      const at = (a: number, b: number): number => (a * g.rows + b) * 3;
      const na = g.wrapU ? g.cols : g.cols - 1;
      const nb = g.wrapV ? g.rows : g.rows - 1;
      for (let a = 0; a < na; a++) {
        const a1 = (a + 1) % g.cols;
        for (let b = 0; b < nb; b++) {
          const b1 = (b + 1) % g.rows;
          const corners: number[] = [];
          for (const [i, j] of [[a, b], [a1, b], [a1, b1], [a, b1]]) {
            const p = at(i, j);
            const [x, y, z] = [g.xyz[p], g.xyz[p + 1], g.xyz[p + 2]];
            for (let r = 0; r < 3; r++) corners.push(world[r * 4] * x + world[r * 4 + 1] * y + world[r * 4 + 2] * z + world[r * 4 + 3]);
          }
          part.faces.add(corners);
        }
      }
    }
    if (part.faces.faces === 0) return;
    if (hidden) {
      part.tag = HIDDEN_TAG;
      this.hiddenCount++;
    }
    out.push({ holder, parts: [part] });
  }

  /** One NURBS surface's grid (nurbSurfacePoints) from its control net, or null when the net can't be read. */
  private surfaceGrid(nu: Ref): { cols: number; rows: number; xyz: number[]; wrapU: boolean; wrapV: boolean } | null {
    const pu = this.num(nu, ["pntsu"]);
    const pv = this.num(nu, ["pntsv"]);
    const bp = this.ptr(nu, ["bp"]);
    if (pv < 2 || pu < 2 || !bp) return null;
    const flat: number[] = [];
    for (let i = 0; i < pu * pv; i++) {
      const r = this.arrayAt(bp, "BPoint", i);
      if (!r) return null;
      flat.push(...this.floats(r, ["vec"], 4));
    }
    const resolu = Math.max(1, this.num(nu, ["resolu"]));
    const resolv = Math.max(1, this.num(nu, ["resolv"]));
    const flagu = this.num(nu, ["flagu"]);
    const flagv = this.num(nu, ["flagv"]);
    // Blender's grid runs its first direction over the V fields (pntsv, orderv, flagv, resolv), and the net's points
    // vary U fastest. This is what Blender 4.4's to_mesh gives on the check's surfaces (square and rectangular nets,
    // endpoint, cyclic and weighted), so the evaluation is called with the V fields first.
    const xyz = nurbSurfacePoints(flat, pv, pu, this.num(nu, ["orderv"]), this.num(nu, ["orderu"]), flagv, flagu, resolv, resolu);
    if (!xyz) return null;
    return { cols: resolv * pv, rows: resolu * pu, xyz, wrapU: (flagv & CU_NURB_CYCLIC) !== 0, wrapV: (flagu & CU_NURB_CYCLIC) !== 0 };
  }

  /** A surface object's material: its first slot, from the object when its matbits link the slot there, else from the curve. */
  private surfaceKey(ob: Ref, cu: Ref): bigint {
    const bits = this.raw(this.optPtr(ob, ["matbits"]));
    const linked = bits !== null && bits.len > 0 && this.bytes[bits.at] !== 0;
    const owner = linked ? ob : cu;
    if (this.num(owner, ["totcol"]) < 1) return 0n;
    const list = this.raw(this.optPtr(owner, ["mat"]));
    return list && list.len >= this.ptrSize ? this.readPtr(list.at) : 0n;
  }

  // ---- transforms ------------------------------------------------------------------------------

  /** An object's world matrix: the file's own where it keeps one, else its parent's times its parent inverse times its own. */
  private world(ob: Ref, depth: number): Mat {
    const known = this.worlds.get(ob.at);
    if (known) return known;
    let m: Mat;
    if (this.has(ob, ["obmat", "object_to_world"])) {
      m = fromColumns(this.floats(ob, ["obmat", "object_to_world"], 16));
    } else {
      m = this.local(ob);
      const parent = this.refOf(this.optPtr(ob, ["parent"]), "Object");
      if (parent && depth < MAX_DEPTH && (this.num(ob, ["partype"]) & PARTYPE_MASK) === PAROBJECT) {
        m = mul(mul(this.world(parent, depth + 1), fromColumns(this.floats(ob, ["parentinv"], 16))), m);
      }
    }
    this.worlds.set(ob.at, m);
    return m;
  }

  /** An object's own transform: its location and deltas, then rotation, then scale and delta scale. */
  private local(ob: Ref): Mat {
    const loc = this.floats(ob, ["loc"], 3);
    const dloc = this.floats(ob, ["dloc"], 3);
    const size = this.floats(ob, ["size"], 3);
    const dscale = this.floats(ob, ["dscale"], 3);
    const mode = this.num(ob, ["rotmode"]);
    let rot: Mat;
    if (mode > 0) {
      rot = mul(eulerMat(this.floats(ob, ["drot"], 3), mode), eulerMat(this.floats(ob, ["rot"], 3), mode));
    } else if (mode === ROT_AXIS_ANGLE) {
      const ax = this.floats(ob, ["rotAxis"], 3);
      const dax = this.floats(ob, ["drotAxis"], 3);
      rot = mul(axisAngleMat(dax, this.num(ob, ["drotAngle"])), axisAngleMat(ax, this.num(ob, ["rotAngle"])));
    } else {
      const q = this.floats(ob, ["quat"], 4);
      const dq = this.floats(ob, ["dquat"], 4);
      rot = mul(quatMat(dq), quatMat(q));
    }
    const m = rot.slice();
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) m[r * 4 + c] *= size[c] * dscale[c];
    m[3] = loc[0] + dloc[0];
    m[7] = loc[1] + dloc[1];
    m[11] = loc[2] + dloc[2];
    return m;
  }

  // ---- mesh data -------------------------------------------------------------------------------

  /** A mesh's positions, faces and corners, and its face material indices, in the layout of each version. */
  private meshData(me: Ref): MeshData {
    const nv = this.num(me, ["totvert", "verts_num"]);
    const verts = this.positions(me, nv);
    this.shapes(me, nv, verts);
    // before 2.8 a mesh keeps its faces as MFace records, not polygons and loops; a 2.62 file has its
    // polygon count at zero and its faces only as MFace records
    const polyCount = this.has(me, ["totpoly", "faces_num"]) ? this.num(me, ["totpoly", "faces_num"]) : 0;
    if (polyCount === 0 && this.has(me, ["totface"]) && this.num(me, ["totface"]) > 0) return this.mfaceData(me, nv, verts);
    const faces = polyCount;
    const nl = this.num(me, ["totloop", "corners_num"]);

    // faces: where each one's corners start, from 3.6 on (a file without them is a legacy one, MPoly and MLoop)
    const offsets = new Int32Array(faces + 1);
    const polyName = ["poly_offset_indices", "face_offset_indices"].find((n) => me.s.fields.has(n));
    const polys = polyName ? this.ptr(me, [polyName]) : 0n;
    const legacy = polys === 0n;
    const mpoly = legacy ? this.optPtr(me, ["mpoly"]) : 0n;
    if (!legacy) {
      offsets.set(this.ints(this.raw(polys), faces + 1));
    } else {
      for (let f = 0; f < faces; f++) offsets[f] = this.num(this.elem(mpoly, "MPoly", f), ["loopstart"]);
      offsets[faces] = nl;
    }

    // corners: the vertex each one is at, from the ".corner_vert" layer, else MLoop.v
    const cv = this.attribute(me, ".corner_vert", nl) ?? this.layer(me, ["corner_data", "ldata"], ".corner_vert");
    let corners: Int32Array;
    if (cv) {
      corners = this.ints(cv, nl);
    } else {
      corners = new Int32Array(nl);
      const ml = legacy ? this.optPtr(me, ["mloop"]) : 0n;
      for (let c = 0; c < nl; c++) corners[c] = this.num(this.elem(ml, "MLoop", c), ["v"]);
    }

    // material slots per face: the "material_index" layer, else MPoly.mat_nr
    const mi = this.attribute(me, "material_index", faces) ?? this.layer(me, ["face_data", "pdata"], "material_index");
    let mats: Int32Array | null = null;
    if (mi) {
      mats = this.ints(mi, faces);
    } else if (legacy && mpoly) {
      mats = new Int32Array(faces);
      for (let f = 0; f < faces; f++) mats[f] = this.num(this.elem(mpoly, "MPoly", f), ["mat_nr"]);
    }
    return { nv, faces, verts, offsets, corners, mats };
  }

  /** A mesh's positions: a float3 layer from 3.5 on, else each MVert's co. */
  private positions(me: Ref, nv: number): Float64Array {
    const verts = new Float64Array(3 * nv);
    const pos = this.attribute(me, "position", nv) ?? this.layer(me, ["vdata", "vert_data"], "position");
    if (pos) {
      if (pos.len < 12 * nv) throw damaged("vertex list");
      for (let i = 0; i < 3 * nv; i++) verts[i] = this.dv.getFloat32(pos.at + 4 * i, this.le);
    } else {
      const mv = this.optPtr(me, ["mvert"]);
      for (let v = 0; v < nv; v++) verts.set(this.floats(this.elem(mv, "MVert", v), ["co"], 3), 3 * v);
    }
    return verts;
  }

  /**
   * Shape keys at their current values, as Blender evaluates a relative key set: the reference key's positions,
   * plus each key's value times its offset from the key it is relative to. The positions are changed in place.
   * A key with a vertex group is weighted per vertex, which is not read, so it is left out and counted.
   */
  private shapes(me: Ref, nv: number, verts: Float64Array): void {
    const addr = this.optPtr(me, ["key"]);
    const key = addr ? this.refOf(addr, "Key") : null;
    if (!key) return;
    if (this.num(key, ["type"]) !== KEY_RELATIVE) return this.leave("absolute shape key set");
    const blocks = this.list(key, ["block", "key_blocks"], "KeyBlock");
    const ref = this.optPtr(key, ["refkey"]);
    const refAt = ref ? this.refOf(ref, "KeyBlock")?.at : undefined;
    const refIndex = blocks.findIndex((b) => b.at === refAt);
    const base = refIndex >= 0 ? blocks[refIndex] : blocks[0];
    if (!base) return;
    const data = (b: Ref): Float64Array | null => {
      const raw = this.raw(this.ptr(b, ["data"]));
      if (!raw || this.num(b, ["totelem"]) !== nv || raw.len < 12 * nv) return null;
      const out = new Float64Array(3 * nv);
      for (let i = 0; i < 3 * nv; i++) out[i] = this.dv.getFloat32(raw.at + 4 * i, this.le);
      return out;
    };
    const basis = data(base);
    if (basis) verts.set(basis);
    for (const b of blocks) {
      if (b === base || b.at === base.at) continue;
      const value = this.num(b, ["curval"]);
      if (value === 0) continue;
      // a key with a vertex group is weighted per vertex by that group (0 where a vertex is not in it)
      const group = this.str(b, ["vgroup"]);
      const weights = group === "" ? null : this.groupWeights(me, group, nv);
      if (group !== "" && !weights) {
        this.leave("shape key with an unknown vertex group");
        continue;
      }
      const own = data(b);
      const relIndex = this.num(b, ["relative"]);
      const rel = blocks[relIndex] && relIndex !== blocks.indexOf(b) ? blocks[relIndex] : base;
      const relData = rel === base ? basis : data(rel);
      if (!own || !relData) continue;
      for (let i = 0; i < 3 * nv; i++) verts[i] += value * (weights ? weights[Math.floor(i / 3)] : 1) * (own[i] - relData[i]);
    }
  }

  /**
   * One vertex group's weight on each vertex, from the mesh's group names (its group is its place in the list) and its
   * per-vertex weights (dvert, an MDeformVert holding MDeformWeight pairs). Null when the mesh has no group of that name.
   */
  private groupWeights(me: Ref, name: string, nv: number): Float64Array | null {
    const names = this.list(me, ["vertex_group_names"], "bDeformGroup");
    const index = names.findIndex((g) => this.str(g, ["name"]) === name);
    if (index < 0) return null;
    const out = new Float64Array(nv);
    const dvert = this.vertWeightsAddr(me);
    if (!dvert) return out;
    for (let v = 0; v < nv; v++) {
      const d = this.arrayAt(dvert, "MDeformVert", v);
      if (!d) continue;
      const dw = this.ptr(d, ["dw"]);
      const total = this.num(d, ["totweight"]);
      for (let j = 0; j < total; j++) {
        // a count past the data's end finds no entry, and none after it: the loop stops there (rule 8)
        const e = this.arrayAt(dw, "MDeformWeight", j);
        if (!e) break;
        if (this.num(e, ["def_nr"]) === index) out[v] = this.num(e, ["weight"]);
      }
    }
    return out;
  }

  /**
   * The address of a mesh's per-vertex group weights (an MDeformVert array): the CD_MDEFORMVERT layer of its vertex data
   * from Blender 2.9 on (the dvert field is deprecated there), or the dvert field of an older file. 0 when it has none.
   */
  private vertWeightsAddr(me: Ref): bigint {
    // a file before 2.9 has no vertex CustomData: its weights are in the dvert field
    // the field is named vdata in the struct table of the Blender 4.4 files checked (vert_data in its source)
    const vd = this.has(me, ["vdata", "vert_data"]) ? this.sub(me, ["vdata", "vert_data"]) : null;
    const layers = vd ? this.ptr(vd, ["layers"]) : 0n;
    const total = vd ? this.num(vd, ["totlayer"]) : 0;
    for (let i = 0; layers && i < total; i++) {
      const layer = this.arrayAt(layers, "CustomDataLayer", i);
      if (layer && this.num(layer, ["type"]) === CD_MDEFORMVERT) return this.ptr(layer, ["data"]);
    }
    return this.optPtr(me, ["dvert"]);
  }

  /** A pre-2.8 mesh's faces: each MFace holds three vertices, or four when its v4 is set, and a material number (mat_nr). */
  private mfaceData(me: Ref, nv: number, verts: Float64Array): MeshData {
    const count = this.num(me, ["totface"]);
    const mface = this.optPtr(me, ["mface"]);
    const offsets = new Int32Array(count + 1);
    const corners: number[] = [];
    const mats = new Int32Array(count);
    for (let f = 0; f < count; f++) {
      const r = this.elem(mface, "MFace", f);
      const names = this.num(r, ["v4"]) !== 0 ? ["v1", "v2", "v3", "v4"] : ["v1", "v2", "v3"];
      for (const n of names) corners.push(this.num(r, [n]));
      offsets[f + 1] = corners.length;
      mats[f] = this.num(r, ["mat_nr"]);
    }
    return { nv, faces: count, verts, offsets, corners: Int32Array.from(corners), mats };
  }

  /**
   * The data of a named attribute in Blender 5.0's attribute storage: each attribute's array of values, with
   * its data pointer. A single value shared by every element (storage type 1) is not an array, so it is not read.
   * Files before 5.0 have no attribute storage, so this returns null for them and the CustomData layer is used.
   */
  private attribute(me: Ref, name: string, count?: number): Raw | null {
    if (!this.has(me, ["attribute_storage"])) return null;
    const store = this.sub(me, ["attribute_storage"]);
    const n = this.num(store, ["dna_attributes_num"]);
    const first = this.ptr(store, ["dna_attributes"]);
    for (let i = 0; i < n; i++) {
      const a = this.arrayAt(first, "Attribute", i);
      if (!a) break;
      if (this.text(this.ptr(a, ["name"])) !== name) continue;
      if (this.num(a, ["storage_type"]) !== 0) return null;
      const arr = this.structAt(this.ptr(a, ["data"]), "AttributeArray", count);
      return arr ? this.raw(this.ptr(arr, ["data"])) : null;
    }
    return null;
  }

  /** The text a char pointer points to, up to its first zero byte. */
  private text(addr: bigint): string {
    const r = this.raw(addr);
    if (!r) return "";
    const lim = r.at + r.len;
    let end = r.at;
    while (end < lim && this.bytes[end] !== 0) end++;
    return UTF8.decode(this.bytes.subarray(r.at, end));
  }

  /** The data pointer of the first CustomData layer of a type (before 3.x layers have no name for their edges and loops). */
  private layerPtrOfType(me: Ref, cd: string[], type: number): bigint | null {
    if (!this.has(me, cd)) return null;
    const data = this.sub(me, cd);
    const list = this.ptr(data, ["layers"]);
    const n = this.num(data, ["totlayer"]);
    for (let i = 0; i < n; i++) {
      const lr = this.arrayAt(list, "CustomDataLayer", i);
      if (!lr) break;
      if (this.num(lr, ["type"]) === type) return this.ptr(lr, ["data"]) || null;
    }
    return null;
  }

  /** The data of a named layer in a CustomData field (vdata, ldata, pdata and their later names). */
  private layer(me: Ref, cd: string[], name: string): Raw | null {
    if (!this.has(me, cd)) return null;
    const data = this.sub(me, cd);
    const list = this.ptr(data, ["layers"]);
    const n = this.num(data, ["totlayer"]);
    for (let i = 0; i < n; i++) {
      const lr = this.arrayAt(list, "CustomDataLayer", i);
      if (!lr) break;
      if (this.str(lr, ["name"]) === name) return this.raw(this.ptr(lr, ["data"]));
    }
    return null;
  }

  // ---- visibility and cameras ------------------------------------------------------------------

  /**
   * Whether an object is hidden in Blender: its own viewport hide flag, or no base in the first view layer, which is
   * what an excluded or hidden collection leaves it with (a base's flag has the visible bit only when it shows).
   * A file with no view layer (before 2.80) has no bases to check, so only the flag counts.
   */
  private hiddenIn(ob: Ref): boolean {
    if (this.has(ob, ["restrictflag"]) && this.num(ob, ["restrictflag"]) & OB_RESTRICT_VIEWPORT) return true;
    // before 2.90 the base flags are stored with other bits (a 2.80 file's visible objects have none of 0x10), so only the object's own flag counts
    if (this.version < 290) return false;
    const bases = this.visibleBases();
    return bases !== null && !bases.has(ob.at);
  }

  /** The objects with a visible base in the first view layer (by their address), or null where the file has no view layer. */
  private visibleBases(): Set<number> | null {
    if (this.viewBases !== undefined) return this.viewBases;
    const scene = this.sceneRef();
    const layers = scene && this.has(scene, ["view_layers"]) ? this.list(scene, ["view_layers"], "ViewLayer") : [];
    if (layers.length === 0) {
      this.viewBases = null;
      return null;
    }
    const out = new Set<number>();
    for (const base of this.list(layers[0], ["object_bases"], "Base")) {
      if (!(this.num(base, ["flag"]) & BASE_VISIBLE)) continue;
      const ob = this.refOf(this.ptr(base, ["object"]), "Object");
      if (ob) out.add(ob.at);
    }
    this.viewBases = out;
    return out;
  }

  /** The address of the scene's camera object, or -1 when it has none. */
  private activeCamera(): number {
    const scene = this.sceneRef();
    const ob = scene && this.has(scene, ["camera"]) ? this.refOf(this.optPtr(scene, ["camera"]), "Object") : null;
    return ob ? ob.at : -1;
  }

  /** An empty with a physics field (its forcefield kind is not "none") is a force field: counted, not drawn. */
  private forceField(ob: Ref): boolean {
    const pd = this.has(ob, ["pd"]) ? this.refOf(this.ptr(ob, ["pd"]), "PartDeflect") : null;
    return pd !== null && this.num(pd, ["forcefield"]) !== 0;
  }

  /** A camera object: a saved view, unless it is panoramic (counted). */
  private camera(ob: Ref): void {
    const cam = this.refOf(this.ptr(ob, ["data"]), "Camera");
    if (!cam) return;
    const view = this.viewOf(ob, cam, this.nameOf(ob));
    if (view) this.cameras.push({ view, at: ob.at });
    else this.leave("panoramic camera");
  }

  /**
   * A camera as a saved view, in millimetres and z up: its place and direction from its world matrix (it looks down
   * its own -Z), and its frame from its lens and sensor (or its ortho scale), as Blender's camera frames the view.
   * The sensor size is the fit axis's (its horizontal, its vertical, or for auto the one the render's longer side
   * takes); the lens shift moves the frame by its share of that axis's size. Null for a panoramic camera.
   */
  private viewOf(ob: Ref, cam: Ref, name: string): MeshView | null {
    const type = this.num(cam, ["type"]);
    if (type !== CAM_PERSP && type !== CAM_ORTHO) return null;
    const m = this.world(ob, 0);
    const mm = this.mmPerUnit();
    const column = (c: number): [number, number, number] => [m[c], m[4 + c], m[8 + c]];
    const unit = (v: [number, number, number]): [number, number, number] => {
      const len = Math.hypot(v[0], v[1], v[2]) || 1;
      return [v[0] / len, v[1] / len, v[2] / len];
    };
    const right = unit(column(0));
    const up = unit(column(1));
    const back = unit(column(2));
    const location: [number, number, number] = [m[3] * mm, m[7] * mm, m[11] * mm];
    const aspect = this.frameAspect();
    const fit = this.has(cam, ["sensor_fit"]) ? this.num(cam, ["sensor_fit"]) : SENSOR_FIT_AUTO;
    const horizontal = fit === SENSOR_FIT_HORIZONTAL || (fit !== SENSOR_FIT_VERTICAL && aspect >= 1);
    const shift = [this.has(cam, ["shiftx"]) ? this.num(cam, ["shiftx"]) : 0, this.has(cam, ["shifty"]) ? this.num(cam, ["shifty"]) : 0];
    const near = (this.has(cam, ["clipsta"]) ? this.num(cam, ["clipsta"]) : 0.1) * mm;
    // half the frame across and up on its fit axis, and the frame's centre, in the camera's units at distance one
    let half: number;
    let axis: number;
    if (type === CAM_PERSP) {
      const lens = this.num(cam, ["lens"]);
      // a file before 2.5x has no sensor fields: its camera takes Blender's default sensor, 36 mm wide and 24 mm high
      const sensor = fit === SENSOR_FIT_VERTICAL ? (this.has(cam, ["sensor_y"]) ? this.num(cam, ["sensor_y"]) : 24) : this.has(cam, ["sensor_x"]) ? this.num(cam, ["sensor_x"]) : 36;
      axis = lens > 0 ? sensor / lens : 1;
    } else {
      axis = this.num(cam, ["ortho_scale"]);
    }
    half = axis / 2;
    const halfW = horizontal ? half : half * aspect;
    const halfH = horizontal ? half / aspect : half;
    const cx = shift[0] * axis;
    const cy = shift[1] * axis;
    // a perspective frame grows with its distance, so its edges are taken at the near plane; an ortho frame is its extent
    const scale = type === CAM_PERSP ? near : mm;
    const frustum = { left: (cx - halfW) * scale, right: (cx + halfW) * scale, bottom: (cy - halfH) * scale, top: (cy + halfH) * scale, near };
    return {
      name,
      projection: type === CAM_PERSP ? "perspective" : "parallel",
      location,
      direction: [-back[0], -back[1], -back[2]],
      up,
      right,
      frustum,
      target: null,
    };
  }

  /** The render's pixel aspect (its width over its height, pixel aspect taken in); 1 where the file has no render settings. */
  private frameAspect(): number {
    const scene = this.sceneRef();
    const rd = scene && this.has(scene, ["r"]) ? this.sub(scene, ["r"]) : null;
    if (!rd || !this.has(rd, ["xsch"]) || !this.has(rd, ["xasp"])) return 1;
    const w = this.num(rd, ["xsch"]) * this.num(rd, ["xasp"]);
    const h = this.num(rd, ["ysch"]) * this.num(rd, ["yasp"]);
    return w > 0 && h > 0 ? w / h : 1;
  }

  /** The cameras as saved views: the scene's active one first, then the rest in the file's order, each name made unique. */
  private savedViews(): MeshView[] {
    const active = this.activeCamera();
    const sorted = [...this.cameras].sort((a, b) => Number(b.at === active) - Number(a.at === active));
    const out: MeshView[] = [];
    for (const c of sorted) {
      let name = c.view.name;
      for (let n = 2; out.some((v) => v.name === name); n++) name = `${c.view.name} ${n}`;
      out.push({ ...c.view, name });
    }
    return out;
  }

  // ---- custom properties -----------------------------------------------------------------------

  /**
   * An object's custom properties, and its mesh data's (named "Mesh: ..."), as the Object Info set "Custom
   * properties". The file's internal properties (names starting "_" or "cycles") are left out.
   */
  private setsOf(ob: Ref, me: Ref): { ifc: { psets: PropertySets } } | undefined {
    const props = [...this.propsOf(ob, ""), ...this.propsOf(me, "Mesh: ")];
    return props.length ? { ifc: { psets: { "Custom properties": props } } } : undefined;
  }

  /** The custom properties of an ID: the children of its root group, each as a property. */
  private propsOf(owner: Ref, prefix: string): Property[] {
    // a file's struct table may leave an ID out (a hand-built one does), and then it has no properties
    if (!this.has(owner, ["id"])) return [];
    const root = this.optPtr(this.sub(owner, ["id"]), ["properties"]);
    const group = root ? this.refOf(root, "IDProperty") : null;
    if (!group) return [];
    const out: Property[] = [];
    for (const p of this.list(this.sub(group, ["data"]), ["group"], "IDProperty")) {
      const name = this.str(p, ["name"]);
      if (name === "" || name.startsWith("_") || name.startsWith("cycles")) continue;
      const v = this.propValue(p, 0);
      if (v) out.push({ name: prefix + name, ...v });
      else this.leave("custom property of another kind");
    }
    return out;
  }

  /** A custom property's value as Object Info shows it: strings, numbers and booleans as they are, arrays and groups as text. */
  private propValue(p: Ref, depth: number): Pick<Property, "kind" | "value"> | null {
    const type = this.num(p, ["type"]);
    const data = this.sub(p, ["data"]);
    // the scalar's place inside the data (its DNA field `val`), which a number, a boolean or a float is read from
    const at = data.at + this.field(data, ["val"]).offset;
    switch (type) {
      case IDP_STRING:
        return { kind: "text", value: this.text(this.ptr(data, ["pointer"])) };
      case IDP_INT:
        return { kind: "integer", value: this.num(data, ["val"]) };
      case IDP_FLOAT:
        return { kind: "number", value: this.dv.getFloat32(at, this.le) };
      case IDP_DOUBLE:
        return { kind: "number", value: this.dv.getFloat64(at, this.le) };
      case IDP_BOOLEAN:
        return { kind: "boolean", value: this.num(data, ["val"]) !== 0 };
      case IDP_ARRAY: {
        const text = this.arrayText(p, data);
        return text === null ? null : { kind: "text", value: text };
      }
      case IDP_GROUP: {
        if (depth > MAX_DEPTH) return { kind: "text", value: "..." };
        const items = this.list(this.sub(p, ["data"]), ["group"], "IDProperty").map((c) => {
          const v = this.propValue(c, depth + 1);
          return `${this.str(c, ["name"])}: ${v ? String(v.value) : "?"}`;
        });
        return { kind: "text", value: `{${items.join(", ")}}` };
      }
      default:
        return null;
    }
  }

  /** An array property's values, comma-separated (ints, floats or doubles), or null when its data is not read. */
  private arrayText(p: Ref, data: Ref): string | null {
    const subtype = this.num(p, ["subtype"]);
    const n = this.num(p, ["len"]);
    const size = subtype === IDP_INT || subtype === IDP_FLOAT ? 4 : subtype === IDP_DOUBLE ? 8 : 0;
    const arr = this.raw(this.ptr(data, ["pointer"]));
    if (!size || !arr || arr.len < n * size) return null;
    const vals: string[] = [];
    for (let i = 0; i < n; i++) {
      const at = arr.at + size * i;
      const v = subtype === IDP_INT ? this.dv.getInt32(at, this.le) : size === 4 ? this.dv.getFloat32(at, this.le) : this.dv.getFloat64(at, this.le);
      vals.push(String(Number(v.toPrecision(7))));
    }
    return vals.join(", ");
  }

  // ---- colour attributes -----------------------------------------------------------------------

  /** The colour layers a mesh keeps (byte or float colours on its points, corners or faces), from its CustomData. */
  private colourLayers(me: Ref): ColourLayer[] {
    const out: ColourLayer[] = [];
    const groups: [string[], ColourLayer["domain"]][] = [
      [["vert_data", "vdata"], "point"],
      [["corner_data", "ldata"], "corner"],
      [["face_data", "pdata"], "face"],
    ];
    for (const [cd, domain] of groups) {
      if (!this.has(me, cd)) continue;
      const data = this.sub(me, cd);
      const n = this.num(data, ["totlayer"]);
      const list = this.ptr(data, ["layers"]);
      for (let i = 0; i < n; i++) {
        const lr = this.arrayAt(list, "CustomDataLayer", i);
        if (!lr) break;
        const type = this.num(lr, ["type"]);
        if (type !== CD_PROP_BYTE_COLOR && type !== CD_PROP_COLOR) continue;
        out.push({ name: this.str(lr, ["name"]), domain, byte: type === CD_PROP_BYTE_COLOR, raw: this.raw(this.ptr(lr, ["data"])) });
      }
    }
    return out;
  }

  /**
   * Each face's colour from the mesh's active colour layer (else its first), a face taking the average of its corners'
   * colours in sRGB, each channel quantised to 32 levels. Three values a face (NaN where it has none); null when the
   * mesh has no colour layer this reads, or more than 64 colours (counted, the material colours kept).
   */
  private faceColours(me: Ref, m: MeshData): Float64Array | null {
    const layers = this.colourLayers(me);
    if (layers.length === 0) return null;
    const active = this.text(this.optPtr(me, ["active_color_attribute"]));
    const layer = layers.find((l) => l.name === active) ?? layers[0];
    const size = layer.byte ? 4 : 16;
    const count = layer.domain === "point" ? m.nv : layer.domain === "corner" ? m.corners.length : m.faces;
    if (!layer.raw || layer.raw.len < size * count) {
      this.leave("colour attribute of an unknown size");
      return null;
    }
    const out = new Float64Array(3 * m.faces).fill(Number.NaN);
    const dv = this.dv;
    const le = this.le;
    for (let f = 0; f < m.faces; f++) {
      const a = m.offsets[f];
      const z = m.offsets[f + 1];
      if (z - a < 3) continue;
      const sum = [0, 0, 0];
      let n = 0;
      for (let c = a; c < z; c++) {
        const i = layer.domain === "point" ? (c >= 0 && c < m.corners.length ? m.corners[c] : -1) : layer.domain === "corner" ? c : f;
        if (i < 0 || i >= count) {
          n = 0;
          break;
        }
        const at = layer.raw.at + size * i;
        for (let k = 0; k < 3; k++) {
          sum[k] += layer.byte ? dv.getUint8(at + k) / 255 : toSrgb(dv.getFloat32(at + 4 * k, le));
        }
        n++;
      }
      if (n === 0) continue;
      for (let k = 0; k < 3; k++) out[3 * f + k] = Math.round((clamp01(sum[k] / n) * 31)) / 31;
    }
    const seen = new Set<number>();
    for (let f = 0; f < m.faces; f++) {
      if (Number.isNaN(out[3 * f])) continue;
      seen.add(Math.round(out[3 * f] * 31) * 1024 + Math.round(out[3 * f + 1] * 31) * 32 + Math.round(out[3 * f + 2] * 31));
    }
    if (seen.size > MAX_COLOURS) {
      this.leave("colour attribute with too many colours");
      return null;
    }
    return out;
  }

  // ---- loose edges -----------------------------------------------------------------------------

  /**
   * The loose edges (those no face uses) of a mesh, each chain of them through the vertices they share, as vertex
   * indices. Null where the file keeps neither the edge vertices nor the faces' edge table this reads, or where the
   * faces are legacy MFace records (their edges are not in the mesh's edge list).
   */
  private looseChains(me: Ref, m: MeshData): number[][] | null {
    const ne = this.has(me, ["totedge", "edges_num"]) ? this.num(me, ["totedge", "edges_num"]) : 0;
    if (ne === 0) return [];
    const legacyFaces = this.has(me, ["totface"]) && this.num(me, ["totface"]) > 0 && !(this.has(me, ["totpoly", "faces_num"]) && this.num(me, ["totpoly", "faces_num"]) > 0);
    const ea = new Int32Array(ne);
    const eb = new Int32Array(ne);
    const ev = this.attribute(me, ".edge_verts", ne) ?? this.layer(me, ["edge_data", "edata"], ".edge_verts");
    // a run too short for two int32s an edge is not the edge vertices as this reads them: the loose edges are not read
    if (ev && ev.len < 8 * ne) return null;
    if (ev) {
      const ints = this.ints(ev, 2 * ne);
      for (let e = 0; e < ne; e++) {
        ea[e] = ints[2 * e];
        eb[e] = ints[2 * e + 1];
      }
    } else {
      // a 2.9x mesh keeps its edges in the edge layer of type 3 (CD_MEDGE) when it has no medge array
      const medge = this.optPtr(me, ["medge"]) || this.layerPtrOfType(me, ["edge_data", "edata"], CD_MEDGE) || 0n;
      // a mesh whose edge data is empty (a placeholder with no faces either) has no loose edges to read
      if (!medge) return m.corners.length === 0 ? [] : null;
      for (let e = 0; e < ne; e++) {
        const rec = this.elem(medge, "MEdge", e);
        ea[e] = this.num(rec, ["v1"]);
        eb[e] = this.num(rec, ["v2"]);
      }
    }
    // an edge a face uses is the edge of one of its corners, from the ".corner_edge" layer (or MLoop.e before 3.5)
    const used = new Uint8Array(ne);
    const nl = m.corners.length;
    if (legacyFaces) {
      // a pre-2.8 face is its MFace record: the edges it uses are the pairs of its vertices, found in the edge list
      const mface = this.optPtr(me, ["mface"]);
      if (!mface) return null;
      const pair = (a: number, b: number): number => Math.min(a, b) * 0x100000 + Math.max(a, b);
      const at = new Map<number, number>();
      for (let e = 0; e < ne; e++) at.set(pair(ea[e], eb[e]), e);
      const count = this.num(me, ["totface"]);
      for (let f = 0; f < count; f++) {
        const r = this.elem(mface, "MFace", f);
        const vs = this.num(r, ["v4"]) !== 0 ? [this.num(r, ["v1"]), this.num(r, ["v2"]), this.num(r, ["v3"]), this.num(r, ["v4"])] : [this.num(r, ["v1"]), this.num(r, ["v2"]), this.num(r, ["v3"])];
        for (let i = 0; i < vs.length; i++) {
          const e = at.get(pair(vs[i], vs[(i + 1) % vs.length]));
          if (e !== undefined) used[e] = 1;
        }
      }
    }
    const ce = legacyFaces ? null : this.attribute(me, ".corner_edge", nl) ?? this.layer(me, ["corner_data", "ldata"], ".corner_edge");
    if (legacyFaces) {
      // used above
    } else if (ce) {
      for (const e of this.ints(ce, nl)) if (e >= 0 && e < ne) used[e] = 1;
    } else {
      // a 2.9x mesh keeps its loops in the loop layer of type 26 (CD_MLOOP) when it has no mloop array
      const mloop = this.optPtr(me, ["mloop"]) || this.layerPtrOfType(me, ["corner_data", "ldata"], CD_MLOOP) || 0n;
      // no loops (a mesh of edges alone) uses no edge; a loop array the file has no data for is not read
      if (!mloop && nl !== 0) return null;
      for (let c = 0; c < nl; c++) {
        const e = this.num(this.elem(mloop, "MLoop", c), ["e"]);
        if (e >= 0 && e < ne) used[e] = 1;
      }
    }
    // chain the loose edges that share a vertex: each edge once, walked out from its first edge both ways
    const adj = new Map<number, number[]>();
    const loose: number[] = [];
    for (let e = 0; e < ne; e++) {
      const a = ea[e];
      const b = eb[e];
      if (used[e] || a === b || a < 0 || b < 0 || a >= m.nv || b >= m.nv) continue;
      loose.push(e);
      for (const v of [a, b]) {
        const list = adj.get(v);
        if (list) list.push(e);
        else adj.set(v, [e]);
      }
    }
    const done = new Uint8Array(ne);
    const next = (v: number): number => (adj.get(v) ?? []).find((f) => !done[f]) ?? -1;
    const far = (e: number, v: number): number => (ea[e] === v ? eb[e] : ea[e]);
    const chains: number[][] = [];
    for (const e of loose) {
      if (done[e]) continue;
      done[e] = 1;
      const fwd: number[] = [];
      let v = eb[e];
      for (let f = next(v); f >= 0; f = next(v)) {
        done[f] = 1;
        v = far(f, v);
        fwd.push(v);
      }
      const back: number[] = [];
      v = ea[e];
      for (let f = next(v); f >= 0; f = next(v)) {
        done[f] = 1;
        v = far(f, v);
        back.push(v);
      }
      chains.push([...back.reverse(), ea[e], eb[e], ...fwd]);
    }
    return chains;
  }

  /** `count` int32s from a run of data. */
  private ints(r: Raw | null, count: number): Int32Array {
    const out = new Int32Array(count);
    if (count === 0) return out;
    if (!r || r.len < 4 * count) throw damaged("mesh data");
    for (let i = 0; i < count; i++) out[i] = this.dv.getInt32(r.at + 4 * i, this.le);
    return out;
  }
}

/**
 * A NURBS spline's knot vector, as Blender's calcknots (curve.cc) makes it from the point count, the order and the
 * flags: the knots run through the end points when the endpoint flag is set, repeat inside for the Bezier flag, and
 * wrap for a cyclic spline. Returned with the one extra slot Blender allocates.
 */
export function nurbKnots(pnts: number, order: number, flag: number): number[] {
  const cyclic = (flag & CU_NURB_CYCLIC) !== 0;
  const isBezier = (flag & CU_NURB_BEZIER) !== 0;
  const isEnd = (flag & CU_NURB_ENDPOINT) !== 0;
  // inner knots repeat once, except on a Bezier spline, where they repeat order - 1 times
  const repeatInner = isBezier ? order - 1 : 1;
  // how many times 0 is repeated at the start
  const head = isEnd ? order - (cyclic ? 1 : 0) : isBezier ? Math.min(2, repeatInner) : 1;
  // knots that repeat the start's widths at the end
  const tail = cyclic ? 2 * order - 1 : isEnd ? order : 0;
  const count = pnts + order + (cyclic ? order - 1 : 0);
  const knots = new Array<number>(count + 1).fill(0);
  let r = head;
  let current = 0;
  const offset = isEnd && cyclic ? 1 : 0;
  if (offset) {
    knots[0] = current;
    current += 1;
  }
  for (let i = offset; i < count - tail; i++) {
    knots[i] = current;
    r--;
    if (r === 0) {
      current += 1;
      r = repeatInner;
    }
  }
  const tailAt = count - tail;
  for (let i = 0; i < tail; i++) knots[tailAt + i] = current + (knots[i] - knots[0]);
  return knots;
}

/**
 * The B-spline basis at t (Blender's basisNurb): fills basis with the weights of the points that affect t and
 * returns the first and last of those with a weight above zero.
 */
function basisNurb(t0: number, order: number, pnts: number, knots: number[], basis: Float64Array): { start: number; end: number } {
  const orderPlusPnts = order + pnts;
  const opp2 = orderPlusPnts - 1;
  let t = t0;
  if (t < knots[0]) t = knots[0];
  else if (t > knots[opp2]) t = knots[opp2];
  const o2 = order + 1;
  let i1 = 0;
  let i2 = 0;
  let i = 0;
  for (i = 0; i < opp2; i++) {
    if (knots[i] !== knots[i + 1] && t >= knots[i] && t <= knots[i + 1]) {
      basis[i] = 1;
      i1 = Math.max(i - o2, 0);
      i2 = i;
      i++;
      while (i < opp2) {
        basis[i] = 0;
        i++;
      }
      break;
    }
    basis[i] = 0;
  }
  basis[i] = 0;
  for (let j = 2; j <= order; j++) {
    if (i2 + j >= orderPlusPnts) i2 = opp2 - j;
    for (let k = i1; k <= i2; k++) {
      const dd = knots[k + j - 1] - knots[k];
      const d = basis[k] !== 0 && dd !== 0 ? ((t - knots[k]) * basis[k]) / dd : 0;
      const ee = knots[k + j] - knots[k + 1];
      const e = basis[k + 1] !== 0 && ee !== 0 ? ((knots[k + j] - t) * basis[k + 1]) / ee : 0;
      basis[k] = d + e;
    }
  }
  let start = 1000;
  let end = 0;
  for (let k = i1; k <= i2; k++) {
    if (basis[k] > 0) {
      end = k;
      if (start === 1000) start = k;
    }
  }
  return { start, end };
}

/**
 * A NURBS spline evaluated as Blender's BKE_nurb_makeCurve does it: resolu points for each segment of the spline
 * (segments are the points less one, or all of them when cyclic), each the weighted average of the control points
 * its knots reach. bp is the control points, four floats each (x, y, z and the weight), in the file's order.
 * Returns the points' x, y, z in order, or null when the spline is too short or its order is out of range.
 */
export function nurbCurvePoints(bp: number[], order: number, flag: number, resolu: number): number[] | null {
  const pntsu = Math.floor(bp.length / 4);
  if (pntsu < 2 || order < 2 || order > pntsu) return null;
  const cyclic = (flag & CU_NURB_CYCLIC) !== 0;
  const cycl = cyclic ? order - 1 : 0;
  const count = resolu * (cyclic ? pntsu : pntsu - 1);
  if (count <= 0) return null;
  const knots = nurbKnots(pntsu, order, flag);
  const ustart = knots[order - 1];
  const uend = cyclic ? knots[pntsu + order - 1] : knots[pntsu];
  const span = count - (cyclic ? 0 : 1);
  const ustep = span > 0 ? (uend - ustart) / span : 0;
  const basis = new Float64Array(knots.length + 1);
  const sum = new Float64Array(knots.length + 1);
  const out: number[] = [];
  for (let k = 0; k < count; k++) {
    const u = ustart + k * ustep;
    const { start, end } = basisNurb(u, order, pntsu + cycl, knots, basis);
    // a point's index: the first pntsu are the control points, the rest wrap round to the first again
    const at = (i: number): number => (i >= pntsu ? i - pntsu : i);
    let sumdiv = 0;
    for (let i = start; i <= end; i++) {
      sum[i] = basis[i] * bp[at(i) * 4 + 3];
      sumdiv += sum[i];
    }
    if (sumdiv !== 0 && (sumdiv < 1 - 1e-6 || sumdiv > 1 + 1e-6)) {
      for (let i = start; i <= end; i++) sum[i] /= sumdiv;
    }
    const xyz = [0, 0, 0];
    for (let i = start; i <= end; i++) {
      if (sum[i] === 0) continue;
      const p = at(i) * 4;
      for (let c = 0; c < 3; c++) xyz[c] += sum[i] * bp[p + c];
    }
    out.push(...xyz);
  }
  return out;
}

/**
 * A NURBS surface evaluated as Blender's BKE_nurb_makeFaces does it (checked against Blender 4.4's to_mesh on the check's
 * surfaces): resolu times pntsu points along U and resolv times pntsv along V, over the parameter run a curve of that
 * spline would have (its inner span when its knots run through the end points; wrapping once round when cyclic). Each
 * grid point is the rational average of the control points its two knot vectors reach, weighted by each point's fourth
 * value. bp is the control net, pntsu by pntsv points with V running fastest, four floats each (x, y, z, weight).
 * Returns the grid's x, y, z, U run outside and V inside, or null when a direction is too short or its order is out of range.
 */
export function nurbSurfacePoints(
  bp: number[],
  pntsu: number,
  pntsv: number,
  orderu: number,
  orderv: number,
  flagu: number,
  flagv: number,
  resolu: number,
  resolv: number,
): number[] | null {
  if (pntsu < 2 || pntsv < 2 || bp.length < 4 * pntsu * pntsv) return null;
  if (orderu < 2 || orderu > pntsu || orderv < 2 || orderv > pntsv) return null;
  const cycU = (flagu & CU_NURB_CYCLIC) !== 0;
  const cycV = (flagv & CU_NURB_CYCLIC) !== 0;
  const extraU = cycU ? orderu - 1 : 0;
  const extraV = cycV ? orderv - 1 : 0;
  const knotsU = nurbKnots(pntsu, orderu, flagu);
  const knotsV = nurbKnots(pntsv, orderv, flagv);
  const countU = resolu * pntsu;
  const countV = resolv * pntsv;
  const runU = paramRun(knotsU, orderu, pntsu, cycU, countU);
  const runV = paramRun(knotsV, orderv, pntsv, cycV, countV);
  const basisU = new Float64Array(knotsU.length + 1);
  const basisV = new Float64Array(knotsV.length + 1);
  // a control point's index in the net; points past the end wrap to the start when the direction is cyclic
  const wrap = (i: number, n: number): number => (i >= n ? i - n : i);
  const out: number[] = [];
  for (let a = 0; a < countU; a++) {
    const su = basisNurb(runU.start + a * runU.step, orderu, pntsu + extraU, knotsU, basisU);
    for (let b = 0; b < countV; b++) {
      const sv = basisNurb(runV.start + b * runV.step, orderv, pntsv + extraV, knotsV, basisV);
      let sumdiv = 0;
      for (let i = su.start; i <= su.end; i++) {
        for (let j = sv.start; j <= sv.end; j++) sumdiv += basisU[i] * basisV[j] * bp[(wrap(i, pntsu) * pntsv + wrap(j, pntsv)) * 4 + 3];
      }
      if (sumdiv === 0) return null;
      const xyz = [0, 0, 0];
      for (let i = su.start; i <= su.end; i++) {
        for (let j = sv.start; j <= sv.end; j++) {
          const p = (wrap(i, pntsu) * pntsv + wrap(j, pntsv)) * 4;
          const w = (basisU[i] * basisV[j] * bp[p + 3]) / sumdiv;
          for (let c = 0; c < 3; c++) xyz[c] += w * bp[p + c];
        }
      }
      out.push(...xyz);
    }
  }
  return out;
}

/** The parameter run of one direction of a surface or curve: its first value and the step between its grid points. */
function paramRun(knots: number[], order: number, pnts: number, cyclic: boolean, count: number): { start: number; step: number } {
  const start = knots[order - 1];
  const end = cyclic ? knots[pnts + order - 1] : knots[pnts];
  const span = count - (cyclic ? 0 : 1);
  return { start, step: span > 0 ? (end - start) / span : 0 };
}

/** The image type a picture's first bytes name: PNG or JPEG, the two a texture can be drawn from; null for others. */
function mimeOf(b: Uint8Array): MeshTexture["mime"] | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  return null;
}

/** A face's colour from faceColours' three channels, or null where it has none (NaN). */
function faceColour(colours: Float64Array, f: number): RGB | null {
  const r = colours[3 * f];
  return Number.isNaN(r) ? null : { r, g: colours[3 * f + 1], b: colours[3 * f + 2] };
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

/** A linear channel as sRGB (the transfer curve of an sRGB picker), 0..1. */
function toSrgb(v: number): number {
  const c = clamp01(v);
  return clamp01(c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
}

// ---- matrices --------------------------------------------------------------------------------

/** Blender's matrices are stored column by column (m[col * 4 + row]); this reads one row by row. */
function fromColumns(a: ArrayLike<number>): Mat {
  const m = new Array<number>(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) m[r * 4 + c] = a[c * 4 + r];
  return m;
}

/** The identity matrix. */
const IDENT: Mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** a times b. */
function mul(a: Mat, b: Mat): Mat {
  const m = new Array<number>(16).fill(0);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[r * 4 + k] * b[k * 4 + c];
      m[r * 4 + c] = s;
    }
  }
  return m;
}

/** A rotation about the x (0), y (1) or z (2) axis, by an angle in radians. */
function rotAbout(axis: number, angle: number): Mat {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  if (axis === 0) return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, 0, 0, 0, 1];
  if (axis === 1) return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 0, 0, 1];
  return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

/** Euler angles in a mode (1 to 6): the first axis turns first, each turn about the world axes. */
function eulerMat(e: number[], mode: number): Mat {
  const [a, b, c] = EULER_ORDER[(mode - 1) % 6];
  return mul(rotAbout(c, e[c]), mul(rotAbout(b, e[b]), rotAbout(a, e[a])));
}

/** A quaternion (w, x, y, z) as a matrix; zero is taken as no rotation. */
function quatMat(q: number[]): Mat {
  const n = Math.hypot(q[0], q[1], q[2], q[3]);
  const [w, x, y, z] = n > 0 ? [q[0] / n, q[1] / n, q[2] / n, q[3] / n] : [1, 0, 0, 0];
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y), 0,
    2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x), 0,
    2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y), 0,
    0, 0, 0, 1,
  ];
}

/** An axis and an angle (radians) as a matrix; a zero axis is no rotation. */
function axisAngleMat(ax: number[], angle: number): Mat {
  const n = Math.hypot(ax[0], ax[1], ax[2]);
  if (n === 0) return IDENT;
  const [x, y, z] = [ax[0] / n, ax[1] / n, ax[2] / n];
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  return [
    t * x * x + c, t * x * y - s * z, t * x * z + s * y, 0,
    t * x * y + s * z, t * y * y + c, t * y * z - s * x, 0,
    t * x * z - s * y, t * y * z + s * x, t * z * z + c, 0,
    0, 0, 0, 1,
  ];
}
