// Alembic (.abc), the scene interchange format Maya, Houdini, Blender, Cinema 4D and most animation tools
// write, the reading side (no DOM). readAbc reads an Ogawa archive (Alembic 1.5 and later) into parts: one
// per PolyMesh or SubD object, placed by the Xform objects above it, each named by its object and grouped by
// its top-level object. Only the first time sample is read; an animated mesh or Xform is named in `warnings`.
// An HDF5 archive (Alembic 1.0 to 1.1, magic \x89HDF) is refused with what to do. Alembic keeps no units,
// so the file has no frame. Other schemas (points, curves, NURBS patches, cameras, lights, face sets,
// materials) are counted in `skipped`. A mesh whose `visible` is 0 at its first sample is left out and counted as
// a hidden mesh; a child with -1 inherits its parent's.
//
// Sources followed (BSD-3-Clause, Copyright Lucasfilm Ltd. and Sony Pictures Imageworks Inc., the licence in
// web/public/licences/alembic.txt; upstream https://github.com/alembic/alembic):
//   lib/Alembic/Ogawa/IStreams.cpp, IGroup.cpp, IData.cpp (header, child pointers, the top bit of a data block)
//   lib/Alembic/AbcCoreOgawa/ArImpl.cpp (root entries), OrData.cpp (object groups), ReadUtil.cpp (time samplings,
//   object headers, property header bit fields, indexed metadata), Foundation.h (verifyIndex: sample 0 is slot 0),
//   CprData.cpp, AprImpl.cpp (array samples: key digest, data, then dims), SprImpl.cpp (scalar samples)
//   lib/Alembic/AbcGeom/Foundation.h (XformOperationType), XformOp.cpp (channel counts), XformSample.cpp
//   (matrix order and rotation sense), IXform.cpp, IPolyMesh.cpp, ISubD.cpp (property names)
// Read as the file itself gives it: Ogawa is little-endian, so a data block is read in place, never copied.

import { SMOOTH_MAX_FACES, sharpRuns, smoothLevels, subdivideMesh } from "@rodeo.build/geom/subdivide";
import type { MeshModel, MeshPart } from "@rodeo.build/format";
import { FacesBuilder } from "@rodeo.build/format";

/** A 4x4 matrix, row-major, in Imath's row-vector convention: a point is transformed as p * M, its translation in
 * the last row (indexes 12 to 14). */
type Mat = number[];

const IDENTITY: Mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** What an Alembic file holds, beyond the parts: its versions and object schemas, for the check and the ledger. */
export interface AbcInfo {
  /** the Ogawa version in the header (1 is the only one Alembic reads) */
  ogawaVersion: number;
  /** the archive's file-format version (Alembic's ALEMBIC_OGAWA_FILE_VERSION; 0 in every file so far) */
  fileVersion: number;
  /** the Alembic library version that wrote it, e.g. 10701 for 1.7.1 */
  libraryVersion: number;
  /** the archive metadata string, e.g. `_ai_Application=...` */
  archiveMeta: string;
  /** how many time samplings the archive holds */
  timeSamplings: number;
  /** every object (other than the archive root), with or without a schema */
  objects: number;
  /** how many objects carry each schema string */
  schemas: Record<string, number>;
}

/** The result of reading: the parts and what they came with, plus the archive's own facts. */
export interface AbcRead {
  file: MeshModel;
  info: AbcInfo;
}

// ---- the Ogawa container -----------------------------------------------------------------------

/** A group or data block's position in the file: the position of its child count, or of its size. */
class Ogawa {
  readonly bytes: Uint8Array;
  private readonly view: DataView;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get size(): number {
    return this.bytes.byteLength;
  }

  u32(pos: number): number {
    if (pos < 0 || pos + 4 > this.size) throw new Error("Alembic data runs past the end of the file");
    return this.view.getUint32(pos, true);
  }

  /** An unsigned 64-bit value; exact up to 2^53, which a file this size never reaches. */
  u64(pos: number): number {
    return this.u32(pos + 4) * 4294967296 + this.u32(pos);
  }

  /** The number of children of the group at `pos`; 0 for the empty group (pos 0) or a count the file cannot hold. */
  count(pos: number): number {
    if (pos === 0) return 0;
    const n = this.u64(pos);
    if (n === 0 || n > (this.size - pos - 8) / 8) return 0;
    return n;
  }

  /**
   * The group a child of `group` names, as its position (0 for the empty group), or undefined when the child
   * is a data block or is missing.
   */
  groupOf(group: number, i: number): number | undefined {
    if (i < 0 || i >= this.count(group)) return undefined;
    const hi = this.u32(group + 8 + 8 * i + 4);
    if (hi & 0x80000000) return undefined;
    return hi * 4294967296 + this.u32(group + 8 + 8 * i);
  }

  /** The bytes of a child data block (empty for the empty data), or undefined when the child is a group or missing. */
  dataOf(group: number, i: number): Uint8Array | undefined {
    if (i < 0 || i >= this.count(group)) return undefined;
    const hi = this.u32(group + 8 + 8 * i + 4);
    if (!(hi & 0x80000000)) return undefined;
    const pos = (hi & 0x7fffffff) * 4294967296 + this.u32(group + 8 + 8 * i);
    if (pos === 0) return new Uint8Array(0);
    const n = this.u64(pos);
    if (pos + 8 + n > this.size) throw new Error("Alembic data block runs past the end of the file");
    return this.bytes.subarray(pos + 8, pos + 8 + n);
  }
}

// ---- POD types and property headers --------------------------------------------------------------

/** Alembic's PlainOldDataType values, as the property headers and array samples name them. */
const POD_BOOL = 0;
const POD_STRING = 12;
const POD_WSTRING = 13;

function podSize(pod: number): number {
  switch (pod) {
    case 0: case 1: case 2: return 1;
    case 3: case 4: case 9: return 2;
    case 5: case 6: case 10: return 4;
    case 7: case 8: case 11: return 8;
    default: return 0;
  }
}

function halfToNumber(h: number): number {
  const sign = h & 0x8000 ? -1 : 1;
  const e = (h >> 10) & 0x1f;
  const f = h & 0x3ff;
  if (e === 0) return sign * Math.pow(2, -14) * (f / 1024);
  if (e === 31) return f ? NaN : sign * Infinity;
  return sign * Math.pow(2, e - 15) * (1 + f / 1024);
}

/** `count` numbers of POD type `pod`, read from the start of `b` (little-endian). */
function readNumbers(b: Uint8Array, pod: number, count: number): Float64Array {
  const size = podSize(pod);
  const n = size ? Math.min(count, Math.floor(b.byteLength / size)) : 0;
  const out = new Float64Array(n);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let i = 0; i < n; i++) {
    const o = i * size;
    switch (pod) {
      case POD_BOOL: out[i] = b[o] ? 1 : 0; break;
      case 1: out[i] = b[o]; break;
      case 2: out[i] = v.getInt8(o); break;
      case 3: out[i] = v.getUint16(o, true); break;
      case 4: out[i] = v.getInt16(o, true); break;
      case 5: out[i] = v.getUint32(o, true); break;
      case 6: out[i] = v.getInt32(o, true); break;
      case 7: out[i] = v.getUint32(o + 4, true) * 4294967296 + v.getUint32(o, true); break;
      case 8: out[i] = v.getInt32(o + 4, true) * 4294967296 + v.getUint32(o, true); break;
      case 9: out[i] = halfToNumber(v.getUint16(o, true)); break;
      case 10: out[i] = v.getFloat32(o, true); break;
      case 11: out[i] = v.getFloat64(o, true); break;
    }
  }
  return out;
}

interface PropHeader {
  name: string;
  /** 0 compound, 1 scalar, 2 array */
  ptype: 0 | 1 | 2;
  pod: number;
  /** components per element (3 for a V3f) */
  extent: number;
  /** how many samples the property has */
  next: number;
  meta: string;
}

/** A compound property's group and its headers; the header at index i is child i of the group. */
interface Compound {
  group: number;
  headers: PropHeader[];
}

/** One property of a compound: its header and the group that holds its samples. */
interface Prop {
  h: PropHeader;
  group: number;
}

// ---- the walk ----------------------------------------------------------------------------------

interface Walk {
  o: Ogawa;
  /** the indexed metadata strings, index 0 the empty string */
  meta: string[];
  parts: MeshPart[];
  skipped: Record<string, number>;
  warnings: string[];
  objects: number;
  schemas: Record<string, number>;
  animated: string[];
  /** the faces the file's smoothed SubDs may still have */
  room: number;
}

const text = (b: Uint8Array): string => new TextDecoder().decode(b);

function parseMeta(s: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const part of s.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0) m.set(part.slice(0, eq), part.slice(eq + 1));
  }
  return m;
}

/** The hint-sized unsigned value the property and object headers pack (0 a byte, 1 a short, 2 a long). */
function hinted(b: Uint8Array, v: DataView, at: { pos: number }, hint: number): number {
  const p = at.pos;
  let n: number;
  if (hint === 0) { need(b, p, 1); n = b[p]; at.pos += 1; }
  else if (hint === 1) { need(b, p, 2); n = v.getUint16(p, true); at.pos += 2; }
  else if (hint === 2) { need(b, p, 4); n = v.getUint32(p, true); at.pos += 4; }
  else throw new Error("Alembic property header has a bad size hint");
  return n;
}

function need(b: Uint8Array, pos: number, n: number): void {
  if (pos + n > b.byteLength) throw new Error("Alembic header runs past its block");
}

/** The property headers of a compound group: the last child, read as ReadPropertyHeaders does. */
function propHeaders(w: Walk, group: number): PropHeader[] {
  const n = w.o.count(group);
  if (n === 0) return [];
  const data = w.o.dataOf(group, n - 1);
  if (!data || data.byteLength === 0) return [];
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const out: PropHeader[] = [];
  const at = { pos: 0 };
  while (at.pos < data.byteLength) {
    need(data, at.pos, 4);
    const info = v.getUint32(at.pos, true);
    at.pos += 4;
    const ptypeBits = info & 3;
    const hint = (info >>> 2) & 3;
    if (hint === 3) throw new Error("Alembic property header has a bad size hint");
    const h: PropHeader = {
      name: "", ptype: ptypeBits === 0 ? 0 : ptypeBits === 1 ? 1 : 2, pod: 0, extent: 0, next: 0, meta: "",
    };
    if (h.ptype !== 0) {
      h.pod = (info & 0xf0) >>> 4;
      if (h.pod > 11 && h.pod !== POD_STRING && h.pod !== POD_WSTRING) throw new Error(`Alembic property has a bad POD type ${h.pod}`);
      h.extent = (info & 0xff000) >>> 12;
      h.next = hinted(data, v, at, hint);
      if (info & 0x200) {
        hinted(data, v, at, hint);
        hinted(data, v, at, hint);
      }
      if (info & 0x100) hinted(data, v, at, hint);
    }
    const nameSize = hinted(data, v, at, hint);
    if (nameSize === 0) throw new Error("Alembic property has no name");
    need(data, at.pos, nameSize);
    h.name = text(data.subarray(at.pos, at.pos + nameSize));
    at.pos += nameSize;
    const metaIndex = (info >>> 20) & 0xff;
    if (metaIndex === 0xff) {
      const size = hinted(data, v, at, hint);
      need(data, at.pos, size);
      h.meta = text(data.subarray(at.pos, at.pos + size));
      at.pos += size;
    } else {
      h.meta = w.meta[metaIndex] ?? "";
    }
    out.push(h);
  }
  return out;
}

function compound(w: Walk, group: number): Compound {
  return { group, headers: propHeaders(w, group) };
}

/** The named property of a compound, with its group; undefined when missing. */
function prop(w: Walk, c: Compound, name: string): Prop | undefined {
  const i = c.headers.findIndex((h) => h.name === name);
  if (i < 0) return undefined;
  const group = w.o.groupOf(c.group, i);
  if (group === undefined) return undefined;
  return { h: c.headers[i], group };
}

/** A scalar property's first sample: its bytes, past the 16-byte key digest every sample starts with (SprImpl.cpp). */
function scalarBytes(w: Walk, p: Prop): Uint8Array | undefined {
  const data = w.o.dataOf(p.group, 0);
  if (!data || data.byteLength < 16) return undefined;
  return data.subarray(16);
}

/**
 * An array property's first sample: its values, as Float64 (`extent` to each point). The sample is a 16-byte
 * key digest, then the data; its dims (u64 per rank) give the number of points, or the data's size does
 * (ReadDimensions).
 */
function arrayValues(w: Walk, p: Prop): Float64Array | undefined {
  if (p.h.pod === POD_STRING || p.h.pod === POD_WSTRING) return undefined;
  const data = w.o.dataOf(p.group, 0);
  if (!data || data.byteLength < 16) return new Float64Array(0);
  const payload = data.subarray(16);
  const per = podSize(p.h.pod) * Math.max(1, p.h.extent);
  if (per === 0) return undefined;
  let points = Math.floor(payload.byteLength / per);
  const dims = w.o.dataOf(p.group, 1);
  if (dims && dims.byteLength >= 8 && dims.byteLength % 8 === 0) {
    const dv = new DataView(dims.buffer, dims.byteOffset, dims.byteLength);
    let product = 1;
    for (let r = 0; r < dims.byteLength / 8; r++) {
      product *= dv.getUint32(r * 8 + 4, true) * 4294967296 + dv.getUint32(r * 8, true);
    }
    if (product * per === payload.byteLength) points = product;
  }
  return readNumbers(payload, p.h.pod, points * Math.max(1, p.h.extent));
}

/** The header names of an object group's children: its last child, less the 32-byte hashes. */
interface ObjHeader {
  name: string;
  meta: string;
}

function objectHeaders(w: Walk, group: number): ObjHeader[] {
  const n = w.o.count(group);
  if (n === 0) return [];
  const data = w.o.dataOf(group, n - 1);
  if (!data || data.byteLength <= 32) return [];
  const body = data.subarray(0, data.byteLength - 32);
  const v = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const out: ObjHeader[] = [];
  let pos = 0;
  while (pos < body.byteLength) {
    need(body, pos, 4);
    const nameSize = v.getUint32(pos, true);
    pos += 4;
    need(body, pos, nameSize + 1);
    if (nameSize === 0) throw new Error("Alembic object has no name");
    const name = text(body.subarray(pos, pos + nameSize));
    pos += nameSize;
    const index = body[pos++];
    let meta: string;
    if (index === 0xff) {
      need(body, pos, 4);
      const size = v.getUint32(pos, true);
      pos += 4;
      need(body, pos, size);
      meta = text(body.subarray(pos, pos + size));
      pos += size;
    } else {
      if (index >= w.meta.length) throw new Error("Alembic object names a metadata entry the file does not hold");
      meta = w.meta[index];
    }
    out.push({ name, meta });
  }
  return out;
}

// ---- transforms --------------------------------------------------------------------------------

/** The channel count of each XformOperationType (XformOp.cpp): scale, translate, rotate, matrix, rotate X/Y/Z. */
function channelsOf(type: number): number {
  switch (type) {
    case 0: case 1: return 3;
    case 2: return 4;
    case 3: return 16;
    case 4: case 5: case 6: return 1;
    default: return 0;
  }
}

/** a * b, row-vector convention: p * a * b. */
function mul(a: Mat, b: Mat): Mat {
  const out = new Array<number>(16).fill(0);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[i * 4 + k] * b[k * 4 + j];
      out[i * 4 + j] = s;
    }
  }
  return out;
}

/** One operation's matrix from its channels, in Imath's row-vector convention (XformSample.cpp). */
function opMatrix(type: number, c: ArrayLike<number>): Mat {
  if (type === 0) return [c[0], 0, 0, 0, 0, c[1], 0, 0, 0, 0, c[2], 0, 0, 0, 0, 1];
  if (type === 1) return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, c[0], c[1], c[2], 1];
  if (type === 3) return Array.from(c).slice(0, 16);
  let ax: number;
  let ay: number;
  let az: number;
  let deg: number;
  if (type === 2) {
    ax = c[0]; ay = c[1]; az = c[2]; deg = c[3];
    const len = Math.hypot(ax, ay, az);
    if (len > 0) { ax /= len; ay /= len; az /= len; }
  } else {
    ax = type === 4 ? 1 : 0;
    ay = type === 5 ? 1 : 0;
    az = type === 6 ? 1 : 0;
    deg = c[0];
  }
  const r = (deg * Math.PI) / 180;
  const co = Math.cos(r);
  const si = Math.sin(r);
  const t = 1 - co;
  return [
    t * ax * ax + co, t * ax * ay + si * az, t * ax * az - si * ay, 0,
    t * ax * ay - si * az, t * ay * ay + co, t * ay * az + si * ax, 0,
    t * ax * az + si * ay, t * ay * az - si * ax, t * az * az + co, 0,
    0, 0, 0, 1,
  ];
}

/** The transform an Xform object's ops and vals make: the ops in order, each consuming its channels. */
function localMatrix(w: Walk, ops: Uint8Array, vals: Float64Array, name: string): Mat {
  let m = IDENTITY;
  let k = 0;
  for (const code of ops) {
    const type = code >> 4;
    const n = channelsOf(type);
    if (n === 0 || k + n > vals.length) {
      w.warnings.push(`${name}: a transform operation is not one Rodeo reads (type ${type}), so the rest is left out`);
      break;
    }
    m = mul(opMatrix(type, vals.subarray(k, k + n)), m);
    k += n;
  }
  return m;
}

/** A placed point: p * M. */
function place(m: Mat, x: number, y: number, z: number): [number, number, number] {
  return [
    x * m[0] + y * m[4] + z * m[8] + m[12],
    x * m[1] + y * m[5] + z * m[9] + m[13],
    x * m[2] + y * m[6] + z * m[10] + m[14],
  ];
}

function det3(m: Mat): number {
  return (
    m[0] * (m[5] * m[10] - m[6] * m[9]) -
    m[1] * (m[4] * m[10] - m[6] * m[8]) +
    m[2] * (m[4] * m[9] - m[5] * m[8])
  );
}

// ---- objects -----------------------------------------------------------------------------------

/** How a schema is read: an Xform places what it holds, a mesh becomes a part, anything else is counted. */
type Kind = "xform" | "polymesh" | "subd" | "skip" | null;

function kindOf(schema: string): Kind {
  if (!schema) return null;
  if (/^AbcGeom_Xform_v\d+$/.test(schema)) return "xform";
  if (/^AbcGeom_PolyMesh_v\d+$/.test(schema)) return "polymesh";
  if (/^AbcGeom_SubD_v\d+$/.test(schema)) return "subd";
  return "skip";
}

/** The singular kind a skipped schema is counted under. */
function skipLabel(schema: string): string {
  if (/Points/.test(schema)) return "point";
  if (/Curves?_/.test(schema)) return "curve";
  if (/NuPatch/.test(schema)) return "NuPatch";
  if (/Camera/.test(schema)) return "camera";
  if (/Light/.test(schema)) return "light";
  if (/FaceSet/.test(schema)) return "face set";
  if (/Material/.test(schema)) return "material";
  return schema;
}

/** The transform an Xform object makes, from its sample 0 (`.xform` with `.ops`, `.vals` and `.inherits`). */
function xformOf(w: Walk, props: Compound | undefined, name: string): { local: Mat; inherits: boolean } {
  const x = props && prop(w, props, ".xform");
  if (!x || x.h.ptype !== 0) return { local: IDENTITY, inherits: true };
  const xc = compound(w, x.group);
  const ops = prop(w, xc, ".ops");
  const vals = prop(w, xc, ".vals");
  const inh = prop(w, xc, ".inherits");
  if (ops && ops.h.next > 1) w.animated.push(name);
  if (vals && vals.h.next > 1) w.animated.push(name);
  const opBytes = ops && ops.h.ptype === 1 ? scalarBytes(w, ops) : undefined;
  if (!opBytes || opBytes.byteLength === 0) return { local: IDENTITY, inherits: true };
  let valNums: Float64Array = new Float64Array(0);
  if (vals?.h.ptype === 2) valNums = arrayValues(w, vals) ?? valNums;
  else if (vals?.h.ptype === 1) {
    const raw = scalarBytes(w, vals);
    if (raw) valNums = readNumbers(raw, vals.h.pod, raw.byteLength / Math.max(1, podSize(vals.h.pod)));
  }
  const ib = inh?.h.ptype === 1 ? scalarBytes(w, inh) : undefined;
  const inherits = ib && ib.byteLength > 0 ? ib[0] !== 0 : true;
  return { local: localMatrix(w, opBytes, valNums, name), inherits };
}

/**
 * A SubD's cage subdivided two levels (Alembic names none), as new points, face indices and face counts, with the
 * cage's faces that were left out; null for another scheme than Catmull-Clark, or past the file's face budget, when the
 * cage is drawn and counted.
 */
function smoothed(w: Walk, geom: Compound, placed: Float64Array, np: number, idx: ArrayLike<number>, cnt: ArrayLike<number>): { placed: Float64Array<ArrayBuffer>; np: number; idx: Float64Array<ArrayBuffer>; cnt: Float64Array<ArrayBuffer>; bad: number } | null {
  const list = (name: string): ArrayLike<number> => {
    const p = prop(w, geom, name);
    return (p?.h.ptype === 2 ? arrayValues(w, p) : undefined) ?? [];
  };
  const one = (name: string): Uint8Array | undefined => {
    const p = prop(w, geom, name);
    return p?.h.ptype === 1 ? scalarBytes(w, p) : undefined;
  };
  const faces: number[][] = [];
  let bad = 0;
  let o = 0;
  for (let f = 0; f < cnt.length; f++) {
    const c = cnt[f];
    if (c < 0 || o + c > idx.length) { bad++; break; }
    const ring: number[] = [];
    for (let k = 0; k < c; k++) if (Number.isInteger(idx[o + k]) && idx[o + k] >= 0 && idx[o + k] < np) ring.push(idx[o + k]);
    if (c >= 3 && ring.length === c) faces.push(ring);
    else bad++;
    o += c;
  }
  const scheme = one(".scheme");
  const sides = faces.reduce((n, f) => n + f.length, 0);
  // a string is written with its closing zero
  const catmull = !scheme || /^catmull-clark\0?$/.test(text(scheme));
  const levels = catmull ? smoothLevels(sides, 2, w.room) : 0;
  if (!levels) {
    if (sides) w.skipped["smooth mesh kept as its cage"] = (w.skipped["smooth mesh kept as its cage"] ?? 0) + 1;
    return null;
  }
  w.room -= sides * 4 ** (levels - 1);
  const points: number[][] = [];
  for (let i = 0; i < np; i++) points.push([placed[3 * i], placed[3 * i + 1], placed[3 * i + 2]]);
  const boundary = one(".interpolateBoundary");
  const fine = subdivideMesh(
    {
      points,
      faces,
      ...sharpRuns(list(".creaseIndices"), list(".creaseLengths"), list(".creaseSharpnesses"), list(".cornerIndices"), list(".cornerSharpnesses")),
      // 2 is "edge only", which rounds the border's corners
      keepCorners: !(boundary && boundary[0] === 2),
      uvs: null,
    },
    levels,
  );
  const out = new Float64Array(fine.points.length * 3);
  fine.points.forEach((p, i) => out.set(p, 3 * i));
  return { placed: out, np: fine.points.length, idx: Float64Array.from(fine.faces.flat()), cnt: Float64Array.from(fine.faces, (f) => f.length), bad };
}

/** A PolyMesh or SubD object, placed by `world` and fan-triangulated, as parts. */
function meshOf(w: Walk, props: Compound | undefined, name: string, world: Mat, topName: string, reverse: boolean, subd: boolean): void {
  const g = props && prop(w, props, ".geom");
  if (!g || g.h.ptype !== 0) {
    w.warnings.push(`${name}: no geometry (.geom) to read`);
    return;
  }
  const geom = compound(w, g.group);
  const P = prop(w, geom, "P");
  const fi = prop(w, geom, ".faceIndices");
  const fc = prop(w, geom, ".faceCounts");
  if (!P || !fi || !fc || P.h.ptype !== 2 || P.h.extent !== 3) {
    w.warnings.push(`${name}: its points, face indices or face counts are missing`);
    return;
  }
  if (P.h.next > 1) w.animated.push(name);
  const pts = arrayValues(w, P);
  let idx = arrayValues(w, fi);
  let cnt = arrayValues(w, fc);
  if (!pts || !idx || !cnt) {
    w.warnings.push(`${name}: its geometry arrays are not readable`);
    return;
  }
  let np = Math.floor(pts.length / 3);
  let placed = new Float64Array(np * 3);
  for (let i = 0; i < np; i++) {
    const [x, y, z] = place(world, pts[3 * i], pts[3 * i + 1], pts[3 * i + 2]);
    placed[3 * i] = x; placed[3 * i + 1] = y; placed[3 * i + 2] = z;
  }
  // A mirrored placement turns the faces inside out, so its order is flipped back.
  const flip = reverse !== (det3(world) < 0);
  const faces = new FacesBuilder();
  let bad = 0;
  const fine = subd ? smoothed(w, geom, placed, np, idx, cnt) : null;
  if (fine) ({ placed, np, idx, cnt, bad } = fine);
  let o = 0;
  for (let f = 0; f < cnt.length; f++) {
    const c = cnt[f];
    if (c < 0 || o + c > idx.length) { bad++; break; }
    if (c < 3) { o += c; bad++; continue; }
    let ok = true;
    for (let k = 0; k < c; k++) if (!(idx[o + k] >= 0 && idx[o + k] < np)) { ok = false; break; }
    if (!ok) { bad++; o += c; continue; }
    const a = idx[o] * 3;
    for (let k = 1; k + 1 < c; k++) {
      const b = idx[o + k] * 3;
      const d = idx[o + k + 1] * 3;
      const corners = flip ? [a, d, b] : [a, b, d];
      // a corner past placed's end reads undefined, which the flat form holds as NaN
      faces.face();
      for (const p of corners) faces.corner(placed[p]!, placed[p + 1]!, placed[p + 2]!);
    }
    o += c;
  }
  if (bad) w.warnings.push(`${name}: ${bad} face${bad === 1 ? "" : "s"} left out (too few corners or a bad index)`);
  if (faces.faces === 0) {
    w.warnings.push(`${name}: no faces at its first frame`);
    return;
  }
  w.parts.push({ name, ...faces.done(), group: topName });
}

/**
 * The visibility an object's `visible` property gives at its first sample: 0 hidden, 1 shown, -1 (or none)
 * inherited from its parent (Visibility.cpp).
 */
function visibleAt(w: Walk, props: Compound | undefined, inherited: boolean): boolean {
  const vis = props && prop(w, props, "visible");
  if (!vis || vis.h.ptype !== 1) return inherited;
  const b = scalarBytes(w, vis);
  if (!b || b.byteLength < 1) return inherited;
  const v = new Int8Array(b.buffer, b.byteOffset, 1)[0];
  return v === 0 ? false : v === 1 ? true : inherited;
}

/** Walks the object tree below the object group `group`; each child i is group child i + 1 (OrData.cpp). */
function visit(w: Walk, group: number, parentPath: string, parentWorld: Mat, top: string | undefined, depth: number, reverse: boolean, shown: boolean): void {
  if (depth > 128) {
    w.warnings.push("the object tree is deeper than Rodeo reads, so the rest is left out");
    return;
  }
  const headers = objectHeaders(w, group);
  headers.forEach((h, i) => {
    const path = `${parentPath}/${h.name}`;
    const schema = parseMeta(h.meta).get("schema") ?? "";
    const kind = kindOf(schema);
    w.objects++;
    if (schema) w.schemas[schema] = (w.schemas[schema] ?? 0) + 1;
    const child = w.o.groupOf(group, i + 1);
    if (child === undefined) {
      w.warnings.push(`${path} is data, not an object, so it is left out`);
      return;
    }
    const topName = top ?? h.name;
    let props: Compound | undefined;
    try {
      const pg = w.o.groupOf(child, 0);
      props = pg === undefined ? undefined : compound(w, pg);
    } catch (e) {
      w.warnings.push(`${path}: ${(e as Error).message}`);
    }
    let world = parentWorld;
    const visibleNow = visibleAt(w, props, shown);
    try {
      if (kind === "xform") {
        const x = xformOf(w, props, path);
        world = x.inherits ? mul(x.local, parentWorld) : x.local;
      } else if (kind === "polymesh" || kind === "subd") {
        if (!visibleNow) {
          w.skipped["hidden mesh"] = (w.skipped["hidden mesh"] ?? 0) + 1;
        } else {
          meshOf(w, props, h.name, parentWorld, topName, reverse, kind === "subd");
        }
      } else if (kind === "skip") {
        const label = skipLabel(schema);
        w.skipped[label] = (w.skipped[label] ?? 0) + 1;
      }
    } catch (e) {
      w.warnings.push(`${path}: ${(e as Error).message}`);
    }
    visit(w, child, path, world, topName, depth + 1, reverse, visibleNow);
  });
}

// ---- the archive -------------------------------------------------------------------------------

/**
 * Winding: the public Maya and Houdini cubes list their corners clockwise seen from outside (their signed
 * volume reads -1 in file order), so every face is reversed after the placement, which makes the faces point
 * outward in a right-handed frame. abc.check.ts checks the cubes and the subD boxes.
 */
const REVERSE_FACES = true;

function readArchive(bytes: Uint8Array): AbcRead {
  if (bytes.byteLength >= 8 && bytes[0] === 0x89 && bytes[1] === 0x48 && bytes[2] === 0x44 && bytes[3] === 0x46) {
    throw new Error(
      "This Alembic file is in the HDF5 layout (Alembic 1.0 to 1.1). Rodeo reads only the Ogawa layout (Alembic 1.5 and later). " +
        "Re-export it as Ogawa from the program that made it (any Alembic 1.5 or later exporter writes Ogawa; Blender's and Maya's do), " +
        "then import that file.",
    );
  }
  if (bytes.byteLength < 16 || new TextDecoder().decode(bytes.subarray(0, 5)) !== "Ogawa") {
    throw new Error("Not an Alembic file: it has neither the Ogawa header nor the HDF5 one.");
  }
  if (bytes[5] !== 0xff) throw new Error("This Alembic file was not closed cleanly (its header is not frozen), so it is incomplete. Re-export it.");
  const ogawaVersion = (bytes[6] << 8) | bytes[7];
  if (ogawaVersion !== 1) throw new Error(`This Ogawa file is version ${ogawaVersion}; Rodeo reads version 1.`);

  const o = new Ogawa(bytes);
  const root = o.u64(8);
  const notArchive = () => new Error("Not a valid Alembic archive: its root does not hold the six entries every Alembic file has.");
  if (o.count(root) < 6) throw notArchive();
  const fileVersion = intAt(o, root, 0);
  const libraryVersion = intAt(o, root, 1);
  if (o.dataOf(root, 0) === undefined || o.dataOf(root, 1) === undefined || o.groupOf(root, 2) === undefined ||
      o.dataOf(root, 3) === undefined || o.dataOf(root, 4) === undefined || o.dataOf(root, 5) === undefined) throw notArchive();
  if (fileVersion !== 0) throw new Error(`Alembic file-format version ${fileVersion} is not one Rodeo reads (0).`);
  if (libraryVersion < 9999) throw new Error(`Alembic library version ${libraryVersion} is not one Rodeo reads.`);

  // The indexed metadata: index 0 the empty string, then each entry (a byte of length, then its text).
  const idxBytes = o.dataOf(root, 5) ?? new Uint8Array(0);
  const meta: string[] = [""];
  for (let p = 0; p < idxBytes.byteLength; ) {
    const n = idxBytes[p++];
    if (p + n > idxBytes.byteLength) throw new Error("Alembic indexed metadata runs past its block");
    meta.push(text(idxBytes.subarray(p, p + n)));
    p += n;
  }

  const archiveMeta = text(o.dataOf(root, 3) ?? new Uint8Array(0));
  const tsBytes = o.dataOf(root, 4) ?? new Uint8Array(0);
  const tsv = new DataView(tsBytes.buffer, tsBytes.byteOffset, tsBytes.byteLength);
  let timeSamplings = 0;
  for (let p = 0; p + 16 <= tsBytes.byteLength; timeSamplings++) {
    const num = tsv.getUint32(p + 12, true);
    p += 16 + 8 * num;
  }

  const w: Walk = {
    o, meta, parts: [], skipped: Object.create(null) as Record<string, number>, warnings: [], objects: 0, schemas: Object.create(null) as Record<string, number>, animated: [], room: SMOOTH_MAX_FACES,
  };
  const top = o.groupOf(root, 2);
  if (top !== undefined) visit(w, top, "", IDENTITY, undefined, 0, REVERSE_FACES, true);

  if (w.animated.length) {
    const names = [...new Set(w.animated)];
    w.warnings.push(`${names.length} animated object${names.length === 1 ? "" : "s"} read at their first frame: ${names.slice(0, 8).join(", ")}${names.length > 8 ? ", ..." : ""}`);
  }

  const file: MeshModel = { parts: w.parts, skipped: w.skipped };
  if (w.warnings.length) file.warnings = w.warnings;
  const info: AbcInfo = {
    ogawaVersion, fileVersion, libraryVersion, archiveMeta, timeSamplings, objects: w.objects, schemas: w.schemas,
  };
  return { file, info };
}

function intAt(o: Ogawa, root: number, i: number): number {
  const d = o.dataOf(root, i);
  if (!d || d.byteLength !== 4) return -1;
  return new DataView(d.buffer, d.byteOffset, 4).getInt32(0, true);
}

/** Reads an Alembic archive into parts. Throws an Error with a message to show the user when it cannot. */
export function readAbc(bytes: Uint8Array, name: string): MeshModel {
  void name;
  return readArchive(bytes).file;
}

/** The parts and the archive's own facts (versions, object schemas), for checks and the ledger. */
export function readAbcInfo(bytes: Uint8Array): AbcRead {
  return readArchive(bytes);
}
