// The texture mappings a Rhino .3dm file keeps: the mapping table (box, cylinder, sphere, plane and the rest, each a
// frame and a texture placement) and the mapping channels each object names in its rendering attributes. rhino3dm
// 8.35 has neither in JS or Python, so both are read by hand from openNURBS' records (ON_TextureMapping::Internal_ReadV5
// in opennurbs_mesh.cpp, ON_MappingRef, ON_MappingChannel and ON_ObjectRenderingAttributes in opennurbs_material.cpp,
// ON_3dmObjectAttributes::Internal_ReadV5 and its version 1 path in opennurbs_3dm_attributes.cpp, the table walk in
// opennurbs_archive.cpp). Only the sphere mapping is evaluated, by ON_TextureMapping::EvaluateSphereMapping: the
// render mesh's own texture coordinates, which Rhino caches with the mapping, agree with it (rhinoMapping.check.ts).
// Box, cylinder and planar mappings are read and logged, not evaluated: no public file has one on a mesh whose
// cached coordinates could show the formula is right.

import { chunkReader, guarded, type Chunk, type Reader } from "./rhinoSettings.ts";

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
  try {
    return read(bytes);
  } catch {
    return null;
  }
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
  for (let i = 0; i < materials; i++) r.at = chunk(r.at).end;
  const mappings = r.i32();
  for (let i = 0; i < mappings; i++) {
    const ref = chunk(r.at);
    const q = reader(ref.start, ref.body);
    q.i32(); q.i32(); // the reference's version
    q.uuid(); // its plug-in
    const count = q.i32();
    for (let k = 0; k < count; k++) {
      const ch = chunk(q.at);
      const cq = reader(ch.start, ch.body);
      const cmaj = cq.i32();
      const cmin = cq.i32();
      if (cmaj !== 1) throw new RangeError("mapping channel version");
      const channel = cq.i32();
      const mapping = cq.uuid();
      const xform = cmin >= 1 ? matrix(cq) : null;
      out.push({ channel, mapping, xform });
      q.at = ch.end;
    }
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

/**
 * ON_TextureMapping::EvaluateSphereMapping for a closest-point sphere mapping: a point's (u, v) on the sphere, then
 * the mapping's own placement (m_uvw) applied to (u, v, radius). Null for any other mapping.
 */
export function sphereUv(rec: TextureMappingRecord, p: readonly [number, number, number]): [number, number] | null {
  if (rec.type !== MAPPING_TYPE.sphere || rec.projection !== CLOSEST_POINT) return null;
  const m = rec.pxyz;
  const x = m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3];
  const y = m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7];
  const z = m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11];
  const radius = Math.hypot(x, y, z);
  const longitude = y !== 0 || x !== 0 ? Math.atan2(y, x) : 0;
  let latitude = z !== 0 ? Math.atan2(z, Math.hypot(x, y)) : 0;
  if (latitude > Math.PI) latitude -= 2 * Math.PI;
  let u = (0.5 * longitude) / Math.PI;
  if (u < -1e-12) u += 1;
  else if (u < 0) u = 0;
  else if (u > 1) u = 1;
  const v = Math.min(1, Math.max(0, latitude / Math.PI + 0.5));
  const w = rec.uvw;
  return [w[0] * u + w[1] * v + w[2] * radius + w[3], w[4] * u + w[5] * v + w[6] * radius + w[7]];
}
