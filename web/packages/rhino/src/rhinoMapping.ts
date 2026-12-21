// The texture mappings a Rhino .3dm file keeps: the mapping table (box, cylinder, sphere, plane and the rest, each a
// frame and a texture placement) and the mapping channels each object names in its rendering attributes. rhino3dm
// 8.35 has neither in JS or Python, so both are read by hand from openNURBS' records (ON_TextureMapping::Internal_ReadV5
// in opennurbs_mesh.cpp, ON_MappingRef, ON_MappingChannel and ON_ObjectRenderingAttributes in opennurbs_material.cpp,
// ON_3dmObjectAttributes::Internal_ReadV5 and its version 1 path in opennurbs_3dm_attributes.cpp, the table walk in
// opennurbs_archive.cpp). The sphere, cylinder, box and planar mappings are evaluated point by point as openNURBS
// does, for the closest-point projection only (ray projection is logged, not evaluated): the sphere by
// ON_TextureMapping::EvaluateSphereMapping, the others by EvaluateCylinderMapping, EvaluateBoxMapping and
// EvaluatePlaneMapping in opennurbs_material.cpp (mcneel/opennurbs, MIT). The sphere matches the render mesh's own
// texture coordinates, which Rhino caches with the mapping (rhinoMapping.check.ts); the others are checked against
// the formulas by hand, and against cached coordinates where a public file has them (see the ledger).

import { NO_WASM } from "@rodeo.build/format";
import { chunkReader, guarded, type Chunk, type Reader } from "./rhinoSettings.ts";
import { wasm } from "./wasm.ts";

/** ON_TextureMapping::TYPE, the values saved in the file */
export const MAPPING_TYPE = { srfp: 1, plane: 2, cylinder: 3, sphere: 4, box: 5, ocs: 9, wcs: 11, wcsBox: 12 } as const;

/** ON_TextureMapping::PROJECTION: 1 is closest-point ("clspt"); the ray projection is read but not evaluated */
const CLOSEST_POINT = 1;

/** ON_TextureMapping's class id, as the public records carry it (ON_TextureMapping in opennurbs_texture_mapping.h) */
const TEXTURE_MAPPING_CLASS = "32ec997a-c3bf-4ae5-ab19-fd572b8ad554";
/** ON_TextureMapping's own archive version, which the record is written with (1.0 or 1.1) */
const NIL_UUID = "00000000-0000-0000-0000-000000000000";

const TEXTURE_MAPPING_TABLE = 0x10000025;
const TEXTURE_MAPPING_RECORD = 0x2000807a;
const OBJECT_TABLE = 0x10000013;
const OBJECT_RECORD = 0x20008070;
const OBJECT_ATTRIBUTES = 0x02008072;
const OPENNURBS_CLASS = 0x00027ffa;
const CLASS_UUID = 0x0002fffb;
const CLASS_DATA = 0x0002fffc;

/** One mapping of a texture mapping table: an ON_TextureMapping, as the file saves it. */
export interface TextureMappingRecord {
  readonly id: string;
  readonly name: string;
  /** ON_TextureMapping::TYPE (see MAPPING_TYPE) */
  readonly type: number;
  readonly projection: number;
  /** world to the mapping's frame, row-major 4 × 4 (m_Pxyz) */
  readonly pxyz: readonly number[];
  /** the placement of the mapping's (u, v, w), row-major 4 × 4 (m_uvw) */
  readonly uvw: readonly number[];
  /** the class id of the mapping primitive a box, sphere or cylinder mapping keeps, null when it keeps none */
  readonly primitive: string | null;
  /** the texture space of a capped box or cylinder (version 1.1), null before */
  readonly textureSpace: number | null;
  readonly capped: boolean | null;
}

/** A mapping channel an object names: the mapping that lays its textures, and the object transform it keeps. */
export interface MappingChannel {
  /** 1 is the default channel (the object's custom mapping); the built-in channels are negative-looking ids (see ON_Texture) */
  readonly channel: number;
  /** the id of the texture mapping record that places the image */
  readonly mapping: string;
  /** the object transform the mapping was made with (16 doubles), null in version 1.0 channels */
  readonly xform: readonly number[] | null;
}

export interface RhinoMappings {
  /** the texture mapping table's records by id */
  readonly records: ReadonlyMap<string, TextureMappingRecord>;
  /** each object's mapping channels, by the object's id (only objects that name one) */
  readonly channels: ReadonlyMap<string, readonly MappingChannel[]>;
}

/**
 * The file's texture mappings and the mapping channels of its objects, or null when the file isn't a Rhino file or
 * its chunks don't read as expected. A record or object that is damaged costs only itself.
 */
export function readMappings(bytes: Uint8Array): RhinoMappings | null {
  const out = wasm.call(3, [bytes]);
  return out === NO_WASM ? readMappingsTs(bytes) : (out as RhinoMappings | null);
}

/** The TypeScript reader behind readMappings (mapping.rs gives the same to the bit once the module is handed over). */
export function readMappingsTs(bytes: Uint8Array): RhinoMappings | null {
  try {
    return read(bytes);
  } catch {
    return null;
  }
}

/**
 * The chunk at `at`, which must move the walk on: a negative length runs back, and a count of such chunks would loop for
 * minutes, so a chunk that does not advance throws (a file's well-formed chunks always do).
 */
function skipChunk(chunk: (at: number) => Chunk, at: number): number {
  const c = chunk(at);
  if (c.end <= at) throw new RangeError("a chunk that does not advance");
  return c.end;
}

function read(b: Uint8Array): RhinoMappings | null {
  if (b.length < 40 || String.fromCharCode(...b.subarray(0, 24)) !== "3D Geometry File Format ") return null;
  const version = parseInt(String.fromCharCode(...b.subarray(24, 32)).trim(), 10);
  if (!Number.isFinite(version)) return null;
  const { chunk, kids, reader } = chunkReader(b, version);
  const records = new Map<string, TextureMappingRecord>();
  const channels = new Map<string, readonly MappingChannel[]>();
  for (const table of kids(32, b.length)) {
    if (table.code === TEXTURE_MAPPING_TABLE) {
      for (const rec of kids(table.start, table.body)) {
        if (rec.code !== TEXTURE_MAPPING_RECORD) continue;
        const m = guarded(() => mappingRecord(rec, kids, chunk, reader));
        if (m && m.class === TEXTURE_MAPPING_CLASS) records.set(m.record.id, m.record);
      }
    } else if (table.code === OBJECT_TABLE) {
      for (const rec of kids(table.start, table.body)) {
        if (rec.code !== OBJECT_RECORD) continue;
        const attrs = [...kids(rec.start, rec.body)].find((c) => c.code === OBJECT_ATTRIBUTES);
        if (!attrs) continue;
        const found = guarded(() => objectChannels(attrs, chunk, reader));
        if (found && found.id && found.channels.length) channels.set(found.id, found.channels);
      }
    }
  }
  return { records, channels };
}

/** The ON_TextureMapping in a table record: its class (the record's first chunk), then its class data. */
function mappingRecord(
  rec: Chunk,
  kids: (s: number, e: number) => Generator<Chunk>,
  chunk: (at: number) => Chunk,
  reader: (at: number, end: number) => Reader,
): { class: string; record: TextureMappingRecord } | null {
  const cls = [...kids(rec.start, rec.body)].find((c) => c.code === OPENNURBS_CLASS);
  if (!cls) return null;
  const classId = classUuid(cls, kids, reader);
  const data = [...kids(cls.start, cls.body)].find((c) => c.code === CLASS_DATA);
  if (!data) return null;
  // the class data is an anonymous chunk whose body starts with two ints (its major and minor version)
  const inner = chunk(data.start);
  const r = reader(inner.start, inner.body);
  const major = r.i32();
  const minor = r.i32();
  if (major !== 1) return null;
  const id = r.uuid();
  const type = r.i32();
  const projection = r.i32();
  const pxyz = matrix(r);
  const uvw = matrix(r);
  const name = r.wideText();
  // the mapping primitive: a nil class for planar, closest-point and wcs mappings, else the primitive's class
  const prim = chunk(r.at);
  const primClass = classUuid(prim, kids, reader);
  r.at = prim.end;
  const textureSpace = minor >= 1 ? r.i32() : null;
  const capped = minor >= 1 ? r.bool() : null;
  return {
    class: classId,
    record: {
      id,
      name,
      type,
      projection,
      pxyz,
      uvw,
      primitive: primClass === NIL_UUID ? null : primClass,
      textureSpace,
      capped,
    },
  };
}

/** A TCODE_OPENNURBS_CLASS chunk's class id, read from its UUID child (the nil id for a null object). */
function classUuid(cls: Chunk, kids: (s: number, e: number) => Generator<Chunk>, reader: (at: number, end: number) => Reader): string {
  const u = [...kids(cls.start, cls.body)].find((c) => c.code === CLASS_UUID);
  return u ? reader(u.start, u.body).uuid() : NIL_UUID;
}

/** A 4 × 4 transform: 16 doubles, row by row. */
function matrix(r: Reader): number[] {
  const out: number[] = [];
  for (let i = 0; i < 16; i++) out.push(r.f64());
  return out;
}

/**
 * An object's id and its mapping channels, from its attributes: the version 2 layout (Rhino 5 and later) and its
 * version 1 layout (archives 2 to 4), whose rendering attributes come only from minor version 7. Items are read in
 * their order up to the rendering attributes, and the rest of the record is left unread.
 */
function objectChannels(
  attrs: Chunk,
  chunk: (at: number) => Chunk,
  reader: (at: number, end: number) => Reader,
): { id: string; channels: MappingChannel[] } | null {
  const r = reader(attrs.start, attrs.body);
  const version = r.u8();
  const major = version >> 4;
  const minor = version & 15;
  let rendering: number | null = null;
  const id = r.uuid();
  if (major === 2) {
    r.i32(); // layer index
    for (;;) {
      const item = r.u8();
      if (item === 0) break;
      if (item === 1 || item === 2) r.wideText(); // name, url
      else if (item === 3 || item === 4) r.i32(); // linetype and material indices
      else if (item === 5) {
        rendering = r.at;
        break;
      } else break;
    }
  } else if (major === 1 && minor >= 7) {
    // version 1 (archives 2 to 4): each minor version adds fields, and the rendering attributes come at minor 7
    r.i32(); // layer index
    r.i32(); // render material index
    r.i32(); // colour
    r.at += 20; // an old line style (two shorts) and two doubles
    r.i32(); // wire density
    r.at += 4; // mode, and the colour, linetype and material sources (one byte each)
    r.wideText(); // name
    r.wideText(); // url
    counted(r, 4); // group indices (minor 1)
    r.at += 1; // visible (minor 2)
    counted(r, 32); // display material refs (minor 3)
    r.at += 18; // decoration, plot colour source, plot colour, plot weight source and plot weight (minor 4)
    r.i32(); // linetype index (minor 5)
    r.at += 1; // space (minor 6)
    counted(r, 32); // display material refs (minor 6)
    rendering = r.at;
  } else return null;
  if (rendering === null) return { id, channels: [] };
  return { id, channels: renderingChannels(rendering, chunk, reader) };
}

/** Skips a count-prefixed array of `size`-byte records. */
function counted(r: Reader, size: number): void {
  const n = r.i32();
  r.at += size * n;
}

/** An ON_ObjectRenderingAttributes chunk's mapping channels, each ON_MappingRef's in order. */
function renderingChannels(
  at: number,
  chunk: (at: number) => Chunk,
  reader: (at: number, end: number) => Reader,
): MappingChannel[] {
  const c = chunk(at);
  const r = reader(c.start, c.body);
  const major = r.i32();
  const minor = r.i32();
  if (major !== 1 || minor < 1) return [];
  const out: MappingChannel[] = [];
  const materials = r.i32();
  for (let i = 0; i < materials; i++) r.at = skipChunk(chunk, r.at);
  const mappings = r.i32();
  for (let i = 0; i < mappings; i++) {
    const refAt = r.at;
    const ref = chunk(refAt);
    const q = reader(ref.start, ref.body);
    q.i32(); q.i32(); // the reference's version
    q.uuid(); // its plug-in
    const count = q.i32();
    for (let k = 0; k < count; k++) {
      const chAt = q.at;
      const ch = chunk(chAt);
      const cq = reader(ch.start, ch.body);
      const cmaj = cq.i32();
      const cmin = cq.i32();
      if (cmaj !== 1) throw new RangeError("mapping channel version");
      const channel = cq.i32();
      const mapping = cq.uuid();
      const xform = cmin >= 1 ? matrix(cq) : null;
      out.push({ channel, mapping, xform });
      if (ch.end <= chAt) throw new RangeError("a chunk that does not advance");
      q.at = ch.end;
    }
    if (ref.end <= refAt) throw new RangeError("a chunk that does not advance");
    r.at = ref.end;
  }
  return out;
}

/** Whether a mapping channel is the default one (the object's custom mapping), which a texture uses unless it names another. */
export const isDefaultChannel = (ch: MappingChannel): boolean => ch.channel === 1;

/** Whether the channel's transform is the identity, the case in every public file that has a mapping. */
export function isIdentity(xf: readonly number[] | null): boolean {
  if (!xf) return true;
  for (let i = 0; i < 16; i++) if (Math.abs(xf[i] - (i % 5 === 0 ? 1 : 0)) > 1e-12) return false;
  return true;
}

/** The inverse of an affine row-major 4 × 4 (its upper 3 × 3 inverted by cofactors), or null when it has none or is not affine. */
export function invertAffine(a: readonly number[]): number[] | null {
  if (Math.abs(a[12]) > 1e-12 || Math.abs(a[13]) > 1e-12 || Math.abs(a[14]) > 1e-12 || Math.abs(a[15] - 1) > 1e-12) return null;
  const det = a[0] * (a[5] * a[10] - a[6] * a[9]) - a[1] * (a[4] * a[10] - a[6] * a[8]) + a[2] * (a[4] * a[9] - a[5] * a[8]);
  if (!Number.isFinite(det) || Math.abs(det) <= ON_SQRT_EPSILON * ON_SQRT_EPSILON * ON_SQRT_EPSILON) return null;
  const c = [a[5] * a[10] - a[6] * a[9], -(a[4] * a[10] - a[6] * a[8]), a[4] * a[9] - a[5] * a[8], -(a[1] * a[10] - a[2] * a[9]), a[0] * a[10] - a[2] * a[8], -(a[0] * a[9] - a[1] * a[8]), a[1] * a[6] - a[2] * a[5], -(a[0] * a[6] - a[2] * a[4]), a[0] * a[5] - a[1] * a[4]];
  const r = [c[0] / det, c[3] / det, c[6] / det, c[1] / det, c[4] / det, c[7] / det, c[2] / det, c[5] / det, c[8] / det];
  const t = [-(r[0] * a[3] + r[1] * a[7] + r[2] * a[11]), -(r[3] * a[3] + r[4] * a[7] + r[5] * a[11]), -(r[6] * a[3] + r[7] * a[7] + r[8] * a[11])];
  return [r[0], r[1], r[2], t[0], r[3], r[4], r[5], t[1], r[6], r[7], r[8], t[2], 0, 0, 0, 1];
}

/**
 * A mapping as it lays an image on an object moved (or turned, scaled) by its channel's transform since the mapping
 * was made: openNURBS keeps m_Pxyz and accumulates the object's moves in ON_MappingChannel::m_object_xform, and
 * ON_TextureMapping::GetTextureCoordinates takes each vertex back through that transform's inverse before evaluating
 * (ON_Xform::GetMappingXforms; the normal goes through its transpose, which m_Pxyz · inverse gives here as well, since
 * the normal frame is derived from the point frame). So the image stays where it was put on the object. The record
 * is unchanged for the identity, and null for a transform that is not affine or has no inverse.
 */
export function followObject(rec: TextureMappingRecord, xform: readonly number[] | null): TextureMappingRecord | null {
  if (isIdentity(xform)) return rec;
  const inv = invertAffine(xform!);
  if (!inv) return null;
  const m = rec.pxyz;
  const pxyz = Array.from({ length: 16 }, (_, k) => {
    const i = k >> 2;
    const j = k & 3;
    return m[i * 4] * inv[j] + m[i * 4 + 1] * inv[4 + j] + m[i * 4 + 2] * inv[8 + j] + m[i * 4 + 3] * inv[12 + j];
  });
  return { ...rec, pxyz };
}

/** ON_EPSILON and ON_SQRT_EPSILON (opennurbs_defines.h), the tolerances the openNURBS evaluations use */
const ON_EPSILON = 2.220446049250313e-16;
const ON_SQRT_EPSILON = 1.490116119385e-8;
/** TEXTURE_SPACE::divided in the file (single is 0, and the default when the record has none) */
const DIVIDED = 1;

/**
 * A point's coordinates in a mapping's own texture space, before the mapping's placement (m_uvw): (u, v) and the
 * third coordinate w, which the placement also reads. `wraps` marks a u that runs round a closed loop (a sphere's
 * longitude, a cylinder's side), so a face across that seam is unwrapped by the caller.
 */
export interface MappingCoords {
  readonly u: number;
  readonly v: number;
  readonly w: number;
  readonly wraps: boolean;
}

/**
 * Whether this reader evaluates a mapping: a sphere, cylinder, box or planar mapping under the closest-point
 * projection. ocs is a plane to openNURBS (its EvaluatePlaneMapping is the default case of ON_TextureMapping::Evaluate).
 * Ray projection and the other types are logged, not evaluated.
 */
export function isEvaluatedMapping(rec: TextureMappingRecord): boolean {
  if (rec.projection !== CLOSEST_POINT) return false;
  const t = rec.type;
  return t === MAPPING_TYPE.sphere || t === MAPPING_TYPE.cylinder || t === MAPPING_TYPE.box || t === MAPPING_TYPE.plane || t === MAPPING_TYPE.ocs;
}

/**
 * ON_TextureMapping::Evaluate for the evaluated mappings: a point (object coordinates) and its normal n (any length,
 * object coordinates) to the mapping's (u, v, w). The point first goes through the mapping frame (m_Pxyz), the normal
 * through the frame's normal transform (m_Nxyz). Null for a mapping isEvaluatedMapping leaves out.
 *
 * The normal only matters where openNURBS reads it: a box picks the face the normal points at, and a capped cylinder
 * picks a cap, which lets the normal decide at a corner or on a rim. The caller passes the triangle's normal (Rodeo's
 * faces have no stored normals; openNURBS uses the mesh's vertex normals).
 */
export function mappingCoords(rec: TextureMappingRecord, p: readonly number[], n: readonly number[]): MappingCoords | null {
  if (!isEvaluatedMapping(rec)) return null;
  switch (rec.type) {
    case MAPPING_TYPE.sphere:
      return sphereCoords(rec, p);
    case MAPPING_TYPE.cylinder:
      return cylinderCoords(rec, p, n);
    case MAPPING_TYPE.box:
      return boxCoords(rec, p, n);
    default:
      return planeCoords(rec, p);
  }
}

/** A mapping's coordinates placed by its own uvw (ON_TextureMapping::Evaluate's `*T = m_uvw * rst`): the (u, v) of the texture. */
export function placeMapping(rec: TextureMappingRecord, c: MappingCoords): [number, number] {
  const w = rec.uvw;
  return [w[0] * c.u + w[1] * c.v + w[2] * c.w + w[3], w[4] * c.u + w[5] * c.v + w[6] * c.w + w[7]];
}

/**
 * The normal of a face's corners, in the order they are stored (Newell's method: right-handed for corners that go
 * round the face counter-clockwise seen from outside, so a triangle or quad from Rhino's own meshes points out).
 * Not unit; zero for a face with no area.
 */
export function faceNormal(corners: readonly (readonly number[])[]): [number, number, number] {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % corners.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return [nx, ny, nz];
}

/** m_Pxyz applied to a point: the point in the mapping's own frame. */
function toFrame(m: readonly number[], p: readonly number[]): [number, number, number] {
  return [
    m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3],
    m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7],
    m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11],
  ];
}

/**
 * m_Nxyz applied to a vector, unitized (openNURBS' Unitize after `m_Nxyz * N`). m_Nxyz is the inverse transpose of
 * the frame's upper 3 × 3 (ON_Xform::GetSurfaceNormalXform), which for a matrix M is the cofactor matrix over its
 * determinant. Where M has no inverse openNURBS keeps M itself; this does the same, without the pivot test.
 */
function toNormal(m: readonly number[], n: readonly number[]): [number, number, number] {
  const a0 = m[0], a1 = m[1], a2 = m[2], a3 = m[4], a4 = m[5], a5 = m[6], a6 = m[8], a7 = m[9], a8 = m[10];
  const det = a0 * (a4 * a8 - a5 * a7) + a1 * -(a3 * a8 - a5 * a6) + a2 * (a3 * a7 - a4 * a6);
  const dtol = ON_SQRT_EPSILON * ON_SQRT_EPSILON * ON_SQRT_EPSILON;
  const ok = Math.abs(det) > dtol;
  // the cofactors, row by row (the inverse transpose is these over det)
  const c = [
    a4 * a8 - a5 * a7, -(a3 * a8 - a5 * a6), a3 * a7 - a4 * a6,
    -(a1 * a8 - a2 * a7), a0 * a8 - a2 * a6, -(a0 * a7 - a1 * a6),
    a1 * a5 - a2 * a4, -(a0 * a5 - a2 * a3), a0 * a4 - a1 * a3,
  ];
  const k = ok ? c.map((x) => x / det) : [a0, a1, a2, a3, a4, a5, a6, a7, a8];
  const x = k[0] * n[0] + k[1] * n[1] + k[2] * n[2];
  const y = k[3] * n[0] + k[4] * n[1] + k[5] * n[2];
  const z = k[6] * n[0] + k[7] * n[1] + k[8] * n[2];
  const len = Math.hypot(x, y, z);
  return len > 0 ? [x / len, y / len, z / len] : [0, 0, 0];
}

/** Clamps to [0, 1] as the openNURBS evaluations do. */
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);

/**
 * ON_TextureMapping::EvaluateSphereMapping: the point's longitude and latitude on the sphere (the frame's unit sphere)
 * and its radius as w.
 */
function sphereCoords(rec: TextureMappingRecord, p: readonly number[]): MappingCoords {
  const [x, y, z] = toFrame(rec.pxyz, p);
  const radius = Math.hypot(x, y, z);
  const longitude = y !== 0 || x !== 0 ? Math.atan2(y, x) : 0;
  let latitude = z !== 0 ? Math.atan2(z, Math.hypot(x, y)) : 0;
  if (latitude > Math.PI) latitude -= 2 * Math.PI;
  let u = (0.5 * longitude) / Math.PI;
  if (u < -1e-12) u += 1;
  else if (u < 0) u = 0;
  else if (u > 1) u = 1;
  const v = Math.min(1, Math.max(0, latitude / Math.PI + 0.5));
  return { u, v, w: radius, wraps: true };
}

/**
 * ON_TextureMapping::EvaluatePlaneMapping: the frame's (x, y) on [-1, 1] mapped to [0, 1], and z kept as w. The
 * mapping's capped flag only zeroes the output's z (ON_TextureMapping's docs), which the texture's (u, v) never read.
 */
function planeCoords(rec: TextureMappingRecord, p: readonly number[]): MappingCoords {
  const [x, y, z] = toFrame(rec.pxyz, p);
  return { u: 0.5 * x + 0.5, v: 0.5 * y + 0.5, w: z, wraps: false };
}

/**
 * ON_TextureMapping::EvaluateCylinderMapping, closest-point branch. The frame's cylinder is the unit one with its
 * axis from z = -1 to z = +1. A point is on a cap when it is off the cylinder's height and beyond its radius, or
 * inside the capped cylinder with a normal that points at a cap; otherwise it is on the side. The side's u is the
 * longitude (it wraps); the cap's (u, v) is the disk, which is clamped and not wrapped. Divided texture space puts
 * the side in [0, 2/3], the bottom cap in [4/6, 5/6] and the top cap in [5/6, 1], as openNURBS' comments say.
 */
function cylinderCoords(rec: TextureMappingRecord, p: readonly number[], n: readonly number[]): MappingCoords {
  const [x0, y0, z] = toFrame(rec.pxyz, p);
  const r = Math.hypot(x0, y0);
  const capped = rec.capped === true;
  const divided = rec.textureSpace === DIVIDED;
  // the normal in the frame, for the one case that needs it
  const nt = toNormal(rec.pxyz, n);
  let side = 0; // 2 bottom cap, 3 top cap, 1 the side (set below)
  if (capped) {
    if (Math.abs(z) > 1 + ON_SQRT_EPSILON) {
      if (Math.abs(z) > r) side = z < 0 ? 2 : 3;
    } else if (r <= 1.001) {
      if (Math.abs(nt[2]) > Math.abs(nt[0]) && Math.abs(nt[2]) > Math.abs(nt[1])) side = nt[2] < 0 ? 2 : 3;
    }
  }
  if (side === 2 || side === 3) {
    // the bottom mirrors x, so the same picture shows on both caps (openNURBS' convention, as for a box)
    let x = side === 2 ? -x0 : x0;
    let y = y0;
    if (divided) {
      if (r >= 1 - ON_SQRT_EPSILON) {
        x /= r + ON_SQRT_EPSILON;
        y /= r + ON_SQRT_EPSILON;
      }
    } else if (r > 1) {
      x /= r;
      y /= r;
    }
    let u = clamp01(0.5 * x + 0.5);
    const v = clamp01(0.5 * y + 0.5);
    if (divided) u = (2 + side + u) / 6;
    return { u, v, w: r, wraps: false };
  }
  // the side: the longitude, which wraps, and the height, clamped only when capped
  const t = y0 !== 0 || x0 !== 0 ? Math.atan2(y0, x0) : 0;
  let u = (0.5 * t) / Math.PI;
  if (u < -ON_EPSILON) u += 1;
  else if (u < 0) u = 0;
  else if (u > 1) u = 1;
  if (divided) u = (u * 2) / 3;
  let v = 0.5 * z + 0.5;
  if (capped) v = clamp01(v);
  return { u, v, w: r, wraps: true };
}

/**
 * ON_TextureMapping::EvaluateBoxMapping, closest-point branch. The frame's box is the unit cube. The side is the
 * axis the point is nearest to (x or y, or z when capped and that is nearer), taken with its sign from the point;
 * then the normal overrides it on its own dominant axis when that has a component. Each side maps its two frame
 * axes to (u, v) on [0, 1] (no clamp, as openNURBS does not clamp either). Divided space gives each side a strip:
 * 1/4 of the texture when uncapped, 1/6 when capped, the side's slot as its shift (openNURBS' `shift`).
 * Each side's (u, v) and shift follow openNURBS' switch on the side flag, as written there.
 */
function boxCoords(rec: TextureMappingRecord, p: readonly number[], n: readonly number[]): MappingCoords {
  const [x, y, z] = toFrame(rec.pxyz, p);
  const capped = rec.capped === true;
  const divided = rec.textureSpace === DIVIDED;
  const pos = [x, y, z];
  // side flag as openNURBS numbers it: 1 left (x = -1), 2 right (x = +1), 3 back (y = -1), 4 front (y = +1), 5 bottom, 6 top
  let axis = Math.abs(x) >= Math.abs(y) ? 0 : 1;
  if (capped && Math.abs(z) > Math.abs(pos[axis])) axis = 2;
  let side = pos[axis] < 0 ? 2 * axis + 1 : 2 * axis + 2;
  const nt = toNormal(rec.pxyz, n);
  axis = Math.abs(nt[0]) >= Math.abs(nt[1]) ? 0 : 1;
  if (capped && Math.abs(nt[2]) > Math.abs(nt[axis])) axis = 2;
  if (nt[axis] !== 0) side = nt[axis] < 0 ? 2 * axis + 1 : 2 * axis + 2;
  let a: number;
  let b: number;
  let shift: number;
  switch (side) {
    case 1: a = -y; b = z; shift = 3; break;
    case 2: a = y; b = z; shift = 1; break;
    case 3: a = x; b = z; shift = 0; break;
    case 4: a = -x; b = z; shift = 2; break;
    case 5: a = -x; b = y; shift = 4; break;
    default: a = x; b = y; shift = 5; break;
  }
  let u = 0.5 * a + 0.5;
  const v = 0.5 * b + 0.5;
  if (divided) u = (shift + u) / (capped ? 6 : 4);
  return { u, v, w: 0, wraps: false };
}

/**
 * ON_TextureMapping::EvaluateSphereMapping for a closest-point sphere mapping: a point's (u, v) on the sphere, then
 * the mapping's own placement (m_uvw) applied to (u, v, radius). Null for any other mapping.
 */
export function sphereUv(rec: TextureMappingRecord, p: readonly [number, number, number]): [number, number] | null {
  if (rec.type !== MAPPING_TYPE.sphere || rec.projection !== CLOSEST_POINT) return null;
  return placeMapping(rec, sphereCoords(rec, p));
}
