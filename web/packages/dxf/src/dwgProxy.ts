// DWG proxy graphics: the drawing a proxy entity (an object of a class this reader does not know) carries
// for the program that wrote the class to show it. The stream opens with an 8-byte header (the stream's
// total size and its record count, as DXF's ACAD_PROXY_ENTITY 310 lines hold it), then a list of records:
// a 4-byte size that counts its own 8 header bytes, a 4-byte command number, then its data. The command numbers and the
// layouts of the data are those of ezdxf's ProxyGraphic (MIT licence), read for the numbering and the
// layouts only, checked against ezdxf's own output on the same bytes (the ODA's DWG reference says the
// same for the bit-packed LWPOLYLINE, which ezdxf follows). A circle, an arc, text and a polyline keep
// their centre, start and sweep as the record has them: a circle or arc whose normal is not up is turned
// into its object coordinate system (OCS), the way AutoCAD stores it, so read.ts places it with its
// extrusion. Attribute records set the colour (14, 22), the lineweight (23) and the line type scale (24)
// for the shapes after them. A graphic that moves what follows with a matrix is refused whole, since those
// shapes would be placed wrong, and any other command (meshes, rays, 3-point circles, clips) is counted as
// unsupported and left out. A shell (9) comes in as one 3DFACE per triangle (a quad as one, an n-gon fanned),
// and a unicode text (38) as TEXT, read as UTF-16 with its two zero bytes as the end. A polygon (7) drawn
// after a fill record (20) with a non-zero value is a solid HATCH, as ezdxf draws it; the fill applies to
// the next shape only, as ezdxf's reader resets it after each shape. Command 51 is 4 bytes that no ODA
// layout names; its value is counted in `logged` (AC1014 and AC1027 files hold it as zero).

import type { Pair } from "./read.ts";
import { decodeLatin1Routed } from "./decodeLatin1Route.ts";
import { triangulateHoles } from "@rodeo.build/format";

/** One shape of a proxy's drawing, as the DXF group codes read.ts reads for that entity type. */
export interface ProxyShape {
  readonly type: "CIRCLE" | "ARC" | "LWPOLYLINE" | "TEXT" | "3DFACE" | "HATCH";
  /** the geometry and extrusion (210 to 230) of the shape */
  readonly pairs: Pair[];
  /** the colour (62 or 420), lineweight (370) and line type scale (48) the graphic set for this shape; empty when it set none */
  readonly style: Pair[];
}

export interface ProxyGraphic {
  readonly shapes: readonly ProxyShape[];
  /** the commands left out, by command number */
  readonly unsupported: Readonly<Record<string, number>>;
  /** command 51 and other records with no layout here, counted by command and value (for example "51 00000000") */
  readonly logged: Readonly<Record<string, number>>;
  /** true when the graphic could not be read at all (a matrix, or a record that runs past its end) */
  readonly refused: boolean;
}

const CIRCLE = 2;
const CIRCULAR_ARC = 4;
const POLYLINE = 6;
const POLYGON = 7;
const TEXT = 10;
const TEXT2 = 11;
const SHELL = 9;
const UNICODE_TEXT2 = 38;
const LOGGED51 = 51;
const COLOUR = 14;
const LAYER = 16;
const LINETYPE = 18;
const TRUE_COLOUR = 22;
const LINEWEIGHT = 23;
const LTSCALE = 24;
const LWPOLYLINE = 33;
const PUSH_MATRIX = 29;
const PUSH_MATRIX2 = 30;
const POP_MATRIX = 31;
// the attribute records that set a marker, a fill flag and a material (ODA: SUBENT_MARKER 19, SUBENT_FILLON 20, sub-entity material 34)
const MARKER = 19;
const FILL_ON = 20;
const MATERIAL = 34;

/** The largest lineweight in hundredths of a millimetre; a larger unsigned value is a negative code. */
const MAX_LINEWEIGHT = 2111;

/** The colour, lineweight and line type scale the graphic's attribute records set, as DXF groups. */
interface Attributes {
  colour: Pair[];
  weight: Pair[];
  scale: Pair[];
}

type Vec3 = readonly [number, number, number];

/**
 * An object coordinate system from its normal, by AutoCAD's arbitrary axis rule (the same rule
 * read.ts turns an OCS by): x is world y crossed with the normal, or world z when the normal is
 * near the z axis, and y is the normal crossed with x.
 */
interface Ocs {
  readonly ax: Vec3;
  readonly ay: Vec3;
  readonly n: Vec3;
  /** true for the usual +z, which needs no extrusion code */
  readonly up: boolean;
}

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unitOf = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
};

function ocsOf(normal: Vec3): Ocs {
  if (!(Math.hypot(normal[0], normal[1], normal[2]) > 0)) throw new RangeError("a proxy's normal has no length");
  const n = unitOf(normal);
  const world: Vec3 = Math.abs(n[0]) < 1 / 64 && Math.abs(n[1]) < 1 / 64 ? [0, 1, 0] : [0, 0, 1];
  const ax = unitOf(cross(world, n));
  const ay = unitOf(cross(n, ax));
  return { ax, ay, n, up: n[0] === 0 && n[1] === 0 && n[2] === 1 };
}

/** A world point in an OCS, as its x, y and z (the elevation along the normal). */
const toOcs = (o: Ocs, p: Vec3): Vec3 => [dot(p, o.ax), dot(p, o.ay), dot(p, o.n)];

/** The extrusion codes for an OCS, left out for the usual +z as DXF leaves them out. */
function extrusionOf(o: Ocs): Pair[] {
  return o.up ? [] : [pair(210, o.n[0]), pair(220, o.n[1]), pair(230, o.n[2])];
}

/** A bit stream over a proxy record's data, read the way the DWG bit-packed values are (MSB first). */
class ProxyBits {
  pos = 0;
  constructor(readonly b: Uint8Array) {}

  bit(): number {
    // bit positions are counted past 2^31 in a large record, so they are divided rather than shifted
    const p = this.pos++;
    if (Math.floor(p / 8) >= this.b.length) throw new RangeError("a proxy record runs past its data");
    return (this.b[Math.floor(p / 8)] >> (7 - (p % 8))) & 1;
  }

  bb(): number {
    return (this.bit() << 1) | this.bit();
  }

  /** one byte at any bit position */
  byte(): number {
    const p = this.pos;
    this.pos += 8;
    const i = Math.floor(p / 8);
    const s = p % 8;
    if (i >= this.b.length || (s !== 0 && i + 1 >= this.b.length)) throw new RangeError("a proxy record runs past its data");
    return s === 0 ? this.b[i] : ((this.b[i] << s) | (this.b[i + 1] >> (8 - s))) & 0xff;
  }

  /** a raw double, eight bytes little-endian */
  rd(): number {
    const bytes = new Uint8Array(8);
    for (let k = 0; k < 8; k++) bytes[k] = this.byte();
    return new DataView(bytes.buffer).getFloat64(0, true);
  }

  /** BS: a bit short */
  bs(): number {
    switch (this.bb()) {
      case 0: {
        const lo = this.byte();
        return ((this.byte() << 24) >> 16) | lo;
      }
      case 1:
        return this.byte();
      case 2:
        return 0;
      default:
        return 256;
    }
  }

  /** BL: a bit long */
  bl(): number {
    switch (this.bb()) {
      case 0: {
        const b0 = this.byte();
        const b1 = this.byte();
        const b2 = this.byte();
        return b0 | (b1 << 8) | (b2 << 16) | (this.byte() << 24);
      }
      case 1:
        return this.byte();
      default:
        return 0;
    }
  }

  /** BD: a bit double */
  bd(): number {
    switch (this.bb()) {
      case 0:
        return this.rd();
      case 1:
        return 1;
      default:
        return 0;
    }
  }

  /** DD: a double stored as a change to a default, byte by byte, as the DWG format stores it */
  dd(def: number): number {
    const code = this.bb();
    if (code === 0) return def;
    if (code === 3) return this.rd();
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setFloat64(0, def, true);
    if (code === 2) {
      bytes[4] = this.byte();
      bytes[5] = this.byte();
    }
    for (let k = 0; k < 4; k++) bytes[k] = this.byte();
    return new DataView(bytes.buffer).getFloat64(0, true);
  }

  /** 3BD: three bit doubles */
  bd3(): Vec3 {
    return [this.bd(), this.bd(), this.bd()];
  }
}

const pair = (code: number, value: number | string): Pair => ({ code, value: String(value) });

/** A graphic's own colour pair from a 32-bit colour value, as the proxy's attribute records give it. */
function colourOf(value: number): Pair[] {
  return value >= 0 && value <= 256 ? [pair(62, value)] : [pair(62, 256)];
}

/** A raw colour value: a true colour (0xC2), an index (0xC3), by layer (0xC0) or by block (0xC1). */
function rawColourOf(value: number): Pair[] {
  const kind = value >>> 24;
  if (kind === 0xc2) return [pair(420, value & 0xffffff)];
  if (kind === 0xc3) return [pair(62, value & 0xff)];
  if (kind === 0xc1) return [pair(62, 0)];
  return [pair(62, 256)];
}

/** A proxy's text: the bytes up to a zero byte, in the Windows code page the drawings of that time use. */
function paddedText(data: Uint8Array, at: number): { text: string; next: number } {
  let end = at;
  while (end < data.length && data[end] !== 0) end++;
  if (end >= data.length) throw new RangeError("a proxy text has no end");
  return { text: decodeLatin1Routed(data.subarray(at, end)), next: alignTo4(end + 1) };
}

/**
 * The style a proxy's shape is drawn in: the proxy entity's own colour, lineweight and line type codes, with
 * those the graphic sets (its colour, 62 or 420, replaces both colour codes) in their place.
 */
export function proxyStyle(own: readonly Pair[], set: readonly Pair[]): Pair[] {
  if (set.length === 0) return [...own];
  const codes = new Set(set.map((p) => p.code));
  if (codes.has(62) || codes.has(420)) {
    codes.add(62);
    codes.add(420);
  }
  return [...own.filter((p) => !codes.has(p.code)), ...set];
}

export function proxyGraphic(bytes: Uint8Array): ProxyGraphic {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const shapes: ProxyShape[] = [];
  const unsupported: Record<string, number> = {};
  const logged: Record<string, number> = {};
  const refuse = (): ProxyGraphic => ({ shapes: [], unsupported: {}, logged: {}, refused: true });
  const skip = (type: number): void => {
    unsupported[String(type)] = (unsupported[String(type)] ?? 0) + 1;
  };
  // the attributes the graphic sets; they hold for the shapes after them, as the proxy's drawing does
  const attributes: Attributes = { colour: [], weight: [], scale: [] };
  // the fill flag set by command 20; it applies to the next shape a polygon makes, then resets (as ezdxf's reader does)
  let fill = false;
  /** The graphic's colour, lineweight and scale as they stand now, for a shape drawn with them. */
  const styleOf = (): Pair[] => [...attributes.colour, ...attributes.weight, ...attributes.scale];
  // a graphic opens with an 8-byte header (its total size, then its record count), as ezdxf reads it; the records follow
  if (bytes.length < 8) return refuse();
  let index = 8;
  while (index < bytes.length) {
    if (index + 8 > bytes.length) return refuse();
    const size = view.getUint32(index, true);
    const type = view.getUint32(index + 4, true);
    if (size < 8 || index + size > bytes.length) return refuse();
    const at = index + 8;
    const data = bytes.subarray(at, index + size);
    const d = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (type === PUSH_MATRIX || type === PUSH_MATRIX2 || type === POP_MATRIX) return refuse();
    const shapesBefore = shapes.length;
    try {
      switch (type) {
        case COLOUR:
          attributes.colour = colourOf(d.getUint32(0, true));
          break;
        case TRUE_COLOUR:
          attributes.colour = rawColourOf(d.getUint32(0, true));
          break;
        case LINEWEIGHT: {
          const lw = d.getUint32(0, true);
          if (lw <= MAX_LINEWEIGHT) attributes.weight = [pair(370, lw)];
          else {
            // by layer (-1) and by block (-2) are kept as they are; any other negative value is the default (-3), as ezdxf maps it
            const signed = lw - 0x100000000;
            attributes.weight = [pair(370, signed === -1 || signed === -2 ? signed : -3)];
          }
          break;
        }
        case LTSCALE:
          attributes.scale = [pair(48, d.getFloat64(0, true))];
          break;
        case LAYER:
        case LINETYPE:
          // a layer or line type is an index into the file's tables, which this reader does not keep in order; left out
          break;
        case FILL_ON:
          if (d.byteLength < 4) throw new RangeError("a fill record holds one number");
          fill = d.getUint32(0, true) !== 0;
          break;
        case LOGGED51:
          // 4 bytes no layout here names; kept by value so a later reader can see what it holds
          if (d.byteLength < 4) throw new RangeError("command 51 holds one number");
          {
            const key = `51 ${d.getUint32(0, true).toString(16).padStart(8, "0")}`;
            logged[key] = (logged[key] ?? 0) + 1;
          }
          skip(type);
          break;
        case MARKER:
        case MATERIAL:
          // a point marker, a fill flag and a material change how a shape is marked or filled, not its outline, which
          // is all this reader draws; they are read past (their size counts them) and not counted as unsupported
          if (d.byteLength < 4) throw new RangeError("a marker, fill or material record holds at least one number");
          break;
        case CIRCLE: {
          const centre = ocsOf(vec(d, 32));
          const c = toOcs(centre, vec(d, 0));
          shapes.push({ type: "CIRCLE", pairs: [pair(10, c[0]), pair(20, c[1]), pair(30, c[2]), pair(40, d.getFloat64(24, true)), ...extrusionOf(centre)], style: styleOf() });
          break;
        }
        case CIRCULAR_ARC: {
          const normal = vec(d, 32);
          const o = ocsOf(normal);
          const c = toOcs(o, vec(d, 0));
          // the start vector gives the start angle, measured in the OCS; the sweep is the same in any plane
          const start = vec(d, 56);
          const a0 = (Math.atan2(dot(start, o.ay), dot(start, o.ax)) * 180) / Math.PI;
          const a1 = a0 + (d.getFloat64(80, true) * 180) / Math.PI;
          shapes.push({ type: "ARC", pairs: [pair(10, c[0]), pair(20, c[1]), pair(30, c[2]), pair(40, d.getFloat64(24, true)), pair(50, a0), pair(51, a1), ...extrusionOf(o)], style: styleOf() });
          break;
        }
        case TEXT: {
          // the insertion point, normal and direction; height, width factor, oblique angle; then the text
          const o = ocsOf(vec(d, 24));
          const at3 = toOcs(o, vec(d, 0));
          const dir = vec(d, 48);
          const { text } = paddedText(data, 96);
          shapes.push({ type: "TEXT", pairs: textPairs(at3, dir, o, d.getFloat64(72, true), d.getFloat64(80, true), d.getFloat64(88, true), text), style: styleOf() });
          break;
        }
        case TEXT2:
        case UNICODE_TEXT2: {
          // as TEXT, but the text is followed by two lengths, four doubles, five flags and two font names;
          // command 38 holds the text as UTF-16 with two zero bytes at its end
          const o = ocsOf(vec(d, 24));
          const at3 = toOcs(o, vec(d, 0));
          const dir = vec(d, 48);
          const { text, next } = type === UNICODE_TEXT2 ? paddedUnicode(data, 72) : paddedText(data, 72);
          const dv = new DataView(data.buffer, data.byteOffset + next, data.byteLength - next);
          const height = dv.getFloat64(8, true);
          const width = dv.getFloat64(16, true);
          const oblique = dv.getFloat64(24, true);
          shapes.push({ type: "TEXT", pairs: textPairs(at3, dir, o, height, width, oblique, text), style: styleOf() });
          break;
        }
        case SHELL:
          for (const face of shellFaces(data)) shapes.push({ type: "3DFACE", pairs: face, style: styleOf() });
          break;
        case POLYLINE:
        case POLYGON: {
          const count = data.length >= 4 ? d.getUint32(0, true) : -1;
          if (count < 0 || 4 + count * 24 > data.length) {
            skip(type);
            break;
          }
          const xy: number[] = [];
          for (let k = 0; k < count; k++) {
            const p = 4 + k * 24;
            xy.push(d.getFloat64(p, true), d.getFloat64(p + 8, true));
          }
          if (type === POLYGON && fill) {
            // a filled polygon is a solid HATCH with one polyline loop, as ezdxf makes it
            const pairs: Pair[] = [pair(70, 1), pair(91, 1), pair(92, 2), pair(72, 0), pair(73, 1), pair(93, count)];
            for (let k = 0; k < count; k++) pairs.push(pair(10, xy[2 * k]), pair(20, xy[2 * k + 1]));
            shapes.push({ type: "HATCH", pairs, style: styleOf() });
            break;
          }
          const pairs: Pair[] = [pair(90, count), pair(70, type === POLYGON ? 1 : 0)];
          for (let k = 0; k < count; k++) pairs.push(pair(10, xy[2 * k]), pair(20, xy[2 * k + 1]));
          shapes.push({ type: "LWPOLYLINE", pairs, style: styleOf() });
          break;
        }
        case LWPOLYLINE: {
          const polyline = lwPolyline(data);
          if (polyline) shapes.push({ type: "LWPOLYLINE", pairs: polyline, style: styleOf() });
          else skip(type);
          break;
        }
        default:
          skip(type);
      }
    } catch (e) {
      // a record too short for its own command is left out, as a command this reader does not read is
      if (e instanceof RangeError) skip(type);
      else throw e;
    }
    // a shape made by this record uses the fill, which then resets; a record that makes none leaves it set
    if (shapes.length > shapesBefore) fill = false;
    index += size;
  }
  return { shapes, unsupported, logged, refused: false };
}

/** The next 4-byte boundary, as ezdxf's byte stream reads on after a string (its default alignment). */
const alignTo4 = (n: number): number => (n % 4 === 0 ? n : n + 4 - (n % 4));

/** A unicode text's string: UTF-16 little-endian from `at` to its first two zero bytes at an even offset (ezdxf's PUS). */
function paddedUnicode(data: Uint8Array, at: number): { text: string; next: number } {
  for (let end = at; end + 1 < data.length; end += 2) {
    if (data[end] === 0 && data[end + 1] === 0) return { text: new TextDecoder("utf-16le").decode(data.subarray(at, end)), next: alignTo4(end + 2) };
  }
  throw new RangeError("a unicode text has no end");
}

/**
 * A shell's faces (command 9) as 3DFACE pairs, one per triangle: a triangle repeats its third corner, a quad is one
 * face of four corners, and an n-gon is fanned from its first corner. Layout as ezdxf's shell reader: the vertex count
 * (4 bytes), that many 3-double points, the face entry count, then each face as its signed edge count and that many
 * vertex indices (the entry count includes the edge counts). Traits after the faces are not read. A face with an index
 * past the vertices, or fewer than three corners, is left out.
 */
function shellFaces(data: Uint8Array): Pair[][] {
  const d = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const nv = d.getUint32(0, true);
  const vertsAt = 4;
  const facesAt = vertsAt + nv * 24;
  if (facesAt + 4 > data.length) throw new RangeError("a shell's vertices run past its data");
  const vertex = (k: number): Vec3 => vec(d, vertsAt + k * 24);
  const entries = d.getUint32(facesAt, true);
  let at = facesAt + 4;
  let read = 0;
  const loops: { corners: Vec3[]; hole: boolean }[] = [];
  while (read < entries) {
    if (at + 4 > data.length) throw new RangeError("a shell's faces run past its data");
    const signed = d.getInt32(at, true);
    const edges = Math.abs(signed);
    at += 4;
    read += 1 + edges;
    if (at + edges * 4 > data.length) throw new RangeError("a shell's face runs past its data");
    const corners: Vec3[] = [];
    let valid = edges >= 3;
    for (let k = 0; k < edges; k++) {
      const index = d.getUint32(at, true);
      at += 4;
      if (index < nv) corners.push(vertex(index));
      else valid = false;
    }
    if (!valid) continue;
    loops.push({ corners, hole: signed < 0 });
  }
  // a negative count marks a hole in the face before it: that face is drawn with the hole cut out, and a hole with no
  // face before it is left out. A face with no hole is a quad as it is, or fanned from its first corner
  const out: Pair[][] = [];
  for (let i = 0; i < loops.length; ) {
    const f = loops[i];
    const holes: Vec3[][] = [];
    let j = i + 1;
    while (j < loops.length && loops[j].hole) holes.push(loops[j++].corners);
    i = j;
    if (f.hole) continue;
    if (holes.length > 0) {
      const rings = [f.corners, ...holes];
      const pts = rings.flat();
      for (const [a, b, c] of triangulateHoles(rings)) out.push(faceOf([pts[a]!, pts[b]!, pts[c]!, pts[c]!]));
      continue;
    }
    const corners = f.corners;
    if (corners.length === 4) out.push(faceOf(corners));
    else {
      // a triangle repeats its third corner as the fourth; a larger face is fanned from its first corner
      for (let k = 1; k + 1 < corners.length; k++) out.push(faceOf([corners[0], corners[k], corners[k + 1], corners[k + 1]]));
    }
  }
  return out;
}

/** A 3DFACE's group codes for four corners (a triangle has its third corner repeated as the fourth). */
function faceOf(corners: readonly Vec3[]): Pair[] {
  const pairs: Pair[] = [];
  corners.forEach((p, k) => {
    const c = [10, 11, 12, 13][k];
    pairs.push(pair(c, p[0]), pair(c + 10, p[1]), pair(c + 20, p[2]));
  });
  return pairs;
}

/** A 3D point from a record's raw doubles at `at`. */
function vec(d: DataView, at: number): Vec3 {
  return [d.getFloat64(at, true), d.getFloat64(at + 8, true), d.getFloat64(at + 16, true)];
}

/** The group codes of a TEXT shape placed in its OCS: insertion, height, width factor, rotation, oblique and text. */
function textPairs(at: Vec3, dir: Vec3, o: Ocs, height: number, width: number, oblique: number, text: string): Pair[] {
  const turn = (Math.atan2(dot(dir, o.ay), dot(dir, o.ax)) * 180) / Math.PI;
  return [pair(10, at[0]), pair(20, at[1]), pair(30, at[2]), pair(40, height), pair(41, width), pair(50, turn), pair(51, (oblique * 180) / Math.PI), pair(1, text), ...extrusionOf(o)];
}

/**
 * A bit-packed LWPOLYLINE (command 33): a raw size, then the flags, the points (the first raw, the rest
 * as changes to the one before), the bulges, the vertex ids (read and dropped) and the widths per vertex.
 * Its points are in the object's own OCS, so the normal goes out with them. Returns null for a
 * polyline with no points.
 */
function lwPolyline(data: Uint8Array): Pair[] | null {
  const bits = new ProxyBits(data.subarray(4));
  const flag = bits.bs();
  const constWidth = (flag & 4) !== 0 ? bits.bd() : null;
  if ((flag & 8) !== 0) bits.bd(); // elevation
  if ((flag & 2) !== 0) bits.bd(); // thickness
  const normal: Vec3 = (flag & 1) !== 0 ? bits.bd3() : [0, 0, 1];
  const count = bits.bl();
  if (count <= 0) return null;
  const bulges = (flag & 16) !== 0 ? bits.bl() : 0;
  const vertexIds = (flag & 1024) !== 0 ? bits.bl() : 0;
  const widths = (flag & 32) !== 0 ? bits.bl() : 0;
  const points: { x: number; y: number }[] = [];
  let x = bits.rd();
  let y = bits.rd();
  points.push({ x, y });
  for (let k = 1; k < count; k++) {
    x = bits.dd(x);
    y = bits.dd(y);
    points.push({ x, y });
  }
  const bulge: number[] = [];
  for (let k = 0; k < bulges; k++) bulge.push(bits.bd());
  for (let k = 0; k < vertexIds; k++) bits.bl();
  const width: { start: number; end: number }[] = [];
  for (let k = 0; k < widths; k++) width.push({ start: bits.bd(), end: bits.bd() });
  const o = ocsOf(normal);
  const pairs: Pair[] = [pair(70, (flag & 512) !== 0 ? 1 : 0)];
  if (constWidth !== null) pairs.push(pair(43, constWidth));
  pairs.push(...extrusionOf(o));
  points.forEach((p, k) => {
    pairs.push(pair(10, p.x), pair(20, p.y));
    if (k < width.length) pairs.push(pair(40, width[k].start), pair(41, width[k].end));
    if (k < bulge.length) pairs.push(pair(42, bulge[k]));
  });
  return pairs;
}
