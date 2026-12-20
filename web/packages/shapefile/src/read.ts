// Shapefiles read (File > Import > Import Shapefile…): the geometry (.shp), its attribute table
// (.dbf, with its memos from a .dbt or .fpt beside it), its index (.shx, checked against the .shp and
// never needed to read it) and its coordinate system (.prj), from the files picked or a zip of them.
// Points, multipoints, polylines and polygons are read in plan, a polygon's rings sorted into
// outlines and the holes inside them. A Z shape keeps each vertex's height on the vertex, and an M
// value its vertices share comes in as a number field of the table. MultiPatch shapes come in as
// triangles in `patches`, in 3D. Shapes with nothing to draw are counted and not drawn, and a record
// that runs past its own length is skipped without stopping the read. Kept apart from the page so it
// runs in Node.

import earcut from "earcut";
import type { Pt } from "@rodeo.build/vwx";
import { decodeText, windows1252Text } from "@rodeo.build/worksheet";
import { unzip } from "@rodeo.build/codecs";

/** A vertex, with its height when the shape is a Z type and the file gives one for it. */
export interface Pt3 extends Pt {
  z?: number;
}

export type ShapeGeometry =
  | { kind: "point"; points: Pt3[] }
  | { kind: "line"; parts: Pt3[][] }
  /** each outline with the holes inside it */
  | { kind: "polygon"; polygons: { outer: Pt3[]; holes: Pt3[][] }[] };

export type DbfValue = string | number | boolean | null;

export interface DbfField {
  name: string;
  /**
   * the type Rodeo reads the field as: C text, N numbers, L logical, D date, and others as text. A
   * Visual FoxPro integer or autoincrement reads as N with no decimals, its double as N, and its
   * datetime as C text (a date and time, "YYYY-MM-DD HH:MM:SS")
   */
  type: string;
  length: number;
  decimals: number;
}

export interface CoordinateSystem {
  /** the .prj's name for it ("WGS 84", "OSGB 1936 / British National Grid") */
  name: string;
  /** longitude and latitude in degrees, not a projection onto a plane */
  geographic: boolean;
  /** metres per coordinate unit, for a projected system */
  metresPerUnit: number;
  unitName: string;
  /** the datum's name and the ellipsoid's, as the .prj gives them (underscores as spaces) */
  datum?: string;
  ellipsoid?: string;
  /** the EPSG code the .prj's authority gives for the whole system, where it does */
  epsg?: number;
}

export interface Shapefile {
  name: string;
  /** each feature's geometry, null for a null shape (or one with nothing to draw, or a MultiPatch) */
  features: (ShapeGeometry | null)[];
  fields: DbfField[];
  /** per feature, its row's values in field order (empty when there is no .dbf) */
  rows: DbfValue[][];
  crs: CoordinateSystem | null;
  /** features of kinds not read at all: record types this reader doesn't know */
  skipped: number;
  /** bounds of the features' points in plan */
  bbox: { x0: number; y0: number; x1: number; y1: number } | null;
  /** MultiPatch shapes as triangles, each face's nine numbers its three corners' x, y, z, for the feature at `feature` */
  patches?: { feature: number; faces: number[][] }[];
  /** what the reader found and did about it, in plain words (a damaged index, dropped values, counted shapes) */
  notes?: string[];
}

// ---- values and records ----------------------------------------------------------------

/** A stored Z or M value, or null where the file gives none: NoData is below -10^38, and so is any number not finite. */
function storedValue(n: number): number | null {
  return Number.isFinite(n) && n >= -1e38 ? n : null;
}

/** The Z or M values stored from `at`, `n` of them, NoData as null. */
function valuesAt(v: DataView, at: number, n: number): (number | null)[] {
  return Array.from({ length: n }, (_, i) => storedValue(v.getFloat64(at + 8 * i, true)));
}

/**
 * The Z values (for a Z type) and M values (for a Z or M type) that follow a record's `n` points, from
 * `at`. A Z type may leave out its M values, which its record then ends without; the record's end is
 * `end`.
 */
function tailAt(v: DataView, at: number, n: number, end: number, z: boolean, m: boolean): { zs: (number | null)[] | null; ms: (number | null)[] | null } {
  let cur = at;
  let zs: (number | null)[] | null = null;
  let ms: (number | null)[] | null = null;
  if (z) {
    if (cur + 16 + 8 * n > end) throw new Error("a shape's Z values run past its record");
    zs = valuesAt(v, cur + 16, n);
    cur += 16 + 8 * n;
  }
  // an M type whose record ends without its M values has none (some writers leave them out)
  if (m || (z && end - cur >= 16 + 8 * n)) {
    if (cur + 16 + 8 * n <= end) ms = valuesAt(v, cur + 16, n);
    else if (z) throw new Error("a shape's M values run past its record");
  }
  return { zs, ms };
}

/** The vertices from `at`, `n` of them, each with its height when `zs` gives one. */
function verticesAt(v: DataView, at: number, n: number, zs: (number | null)[] | null): Pt3[] {
  return Array.from({ length: n }, (_, i) => {
    const p: Pt3 = { x: v.getFloat64(at + 16 * i, true), y: v.getFloat64(at + 16 * i + 8, true) };
    const z = zs?.[i];
    if (z !== null && z !== undefined) p.z = z;
    return p;
  });
}

const finite = (p: Pt3): boolean => Number.isFinite(p.x) && Number.isFinite(p.y);

/**
 * A record's M value: the one its vertices all share, else null. `varying` is set when they differ
 * (the shape's M is then dropped).
 */
function measureOf(ms: readonly (number | null)[] | null): { value: number | null; varying: boolean } {
  let first: number | null = null;
  let varying = false;
  for (const x of ms ?? []) {
    if (x === null) continue;
    if (first === null) first = x;
    else if (x !== first) varying = true;
  }
  return { value: varying ? null : first, varying };
}

/** One record as read: its feature, what it is, its M value, and the parts left out. */
interface RecordRead {
  /** "null" for a null shape, "read" for a feature, "empty" for a shape with nothing to draw, "unknown" for a type not read */
  status: "null" | "read" | "empty" | "unknown";
  geom: ShapeGeometry | null;
  /** MultiPatch triangles, nine numbers a face */
  faces?: number[][];
  measure: number | null;
  varying: boolean;
  /** parts too short to draw, or with a position that is not a number, dropped */
  shortParts: number;
}

/**
 * The record at `c`, its content `len` bytes long. Throws when its parts or points run past it (the
 * caller skips it and counts it).
 */
function readRecord(v: DataView, c: number, len: number): RecordRead {
  const end = c + len;
  const type = v.getInt32(c, true);
  const need = (at: number, n: number, what: string): void => {
    if (n < 0 || at < c || at + n > end) throw new Error(`${what} runs past its record`);
  };
  const none = (status: RecordRead["status"]): RecordRead => ({ status, geom: null, measure: null, varying: false, shortParts: 0 });
  if (type === 0) return none("null");

  // a point: X and Y, then Z (a PointZ) and M (a PointM, or a PointZ's M when the record holds it)
  if (type === 1 || type === 11 || type === 21) {
    need(c + 4, 16, "a point");
    const p: Pt3 = { x: v.getFloat64(c + 4, true), y: v.getFloat64(c + 12, true) };
    if (type === 11 && len >= 28) {
      const z = storedValue(v.getFloat64(c + 20, true));
      if (z !== null) p.z = z;
    }
    const mAt = type === 21 ? c + 20 : type === 11 ? c + 28 : -1;
    const m = mAt >= 0 && mAt + 8 <= end ? storedValue(v.getFloat64(mAt, true)) : null;
    if (!finite(p)) return none("empty");
    return { status: "read", geom: { kind: "point", points: [p] }, measure: m, varying: false, shortParts: 0 };
  }

  // a multipoint, with its Z and M after the points
  if (type === 8 || type === 18 || type === 28) {
    need(c + 36, 4, "a multipoint");
    const n = v.getInt32(c + 36, true);
    need(c + 40, 16 * n, "a multipoint");
    const { zs, ms } = tailAt(v, c + 40 + 16 * n, n, end, type === 18, type === 28);
    const points = verticesAt(v, c + 40, n, zs).filter(finite);
    const { value, varying } = measureOf(ms);
    const shortParts = n - points.length;
    if (!points.length) return { status: "empty", geom: null, measure: null, varying: false, shortParts };
    return { status: "read", geom: { kind: "point", points }, measure: value, varying, shortParts };
  }

  // lines, polygons and MultiPatch: parts, then points, then (for the Z and M types) their values
  if (type === 3 || type === 13 || type === 23 || type === 5 || type === 15 || type === 25 || type === 31) {
    need(c + 36, 8, "a shape");
    const nParts = v.getInt32(c + 36, true);
    const n = v.getInt32(c + 40, true);
    if (nParts < 0 || n < 0) throw new Error("a shape has a negative count");
    const partsAt = c + 44;
    const kindsAt = partsAt + 4 * nParts;
    const first = type === 31 ? kindsAt + 4 * nParts : kindsAt;
    need(partsAt, 4 * nParts, "a shape's parts");
    if (type === 31) need(kindsAt, 4 * nParts, "a MultiPatch's part types");
    need(first, 16 * n, "a shape's points");
    const isZ = type === 13 || type === 15 || type === 31;
    const isM = type === 23 || type === 25;
    const { zs, ms } = tailAt(v, first + 16 * n, n, end, isZ, isM);
    const { value, varying } = measureOf(ms);
    const all = verticesAt(v, first, n, zs);
    const starts = Array.from({ length: nParts }, (_, p) => v.getInt32(partsAt + 4 * p, true));
    const parts = starts.map((from, p) => {
      const to = p + 1 < nParts ? starts[p + 1] : n;
      if (from < 0 || to > n || to < from) throw new Error("a shape's parts are out of order");
      return all.slice(from, to);
    });

    if (type === 31) {
      const kinds = Array.from({ length: nParts }, (_, p) => v.getInt32(kindsAt + 4 * p, true));
      const faces = patchFaces(parts, kinds);
      return { status: faces.faces.length ? "read" : "empty", geom: null, faces: faces.faces, measure: value, varying, shortParts: faces.short };
    }

    let shortParts = 0;
    if (type === 3 || type === 13 || type === 23) {
      const lines = parts.filter((p) => {
        const ok = p.length >= 2 && p.every(finite);
        if (!ok) shortParts++;
        return ok;
      });
      if (!lines.length) return { status: "empty", geom: null, measure: null, varying: false, shortParts };
      return { status: "read", geom: { kind: "line", parts: lines }, measure: value, varying, shortParts };
    }
    const rings = parts.filter((p) => {
      const closed = p.length > 1 && p[0].x === p[p.length - 1].x && p[0].y === p[p.length - 1].y ? p.length - 1 : p.length;
      const ok = closed >= 3 && p.every(finite);
      if (!ok) shortParts++;
      return ok;
    });
    const polygons = rings.length ? ringsToPolygons(rings) : [];
    if (!polygons.length) return { status: "empty", geom: null, measure: null, varying: false, shortParts };
    return { status: "read", geom: { kind: "polygon", polygons }, measure: value, varying, shortParts };
  }

  return { ...none("unknown") };
}

// ---- MultiPatch -----------------------------------------------------------------------

type Corner = [number, number, number];

/**
 * A MultiPatch's parts as triangles. Triangle strips alternate their winding as they run, fans
 * turn about their first corner, and a ring (an outer ring, or a first ring or a ring alone, with
 * the inner rings after it as its holes) is triangulated in its own plane by earcut. Each face is
 * nine numbers, its corners' x, y, z; a triangle with two equal corners is left out, and so is a
 * part too short to hold one (counted in `short`).
 */
function patchFaces(parts: Pt3[][], kinds: readonly number[]): { faces: number[][]; short: number } {
  const faces: number[][] = [];
  let short = 0;
  const corner = (p: Pt3): Corner => [p.x, p.y, p.z ?? 0];
  const add = (a: Pt3, b: Pt3, c: Pt3): void => {
    const A = corner(a);
    const B = corner(b);
    const C = corner(c);
    const same = (p: Corner, q: Corner): boolean => p[0] === q[0] && p[1] === q[1] && p[2] === q[2];
    if (same(A, B) || same(B, C) || same(A, C)) return;
    faces.push([...A, ...B, ...C]);
  };

  let group: { outer: Pt3[]; holes: Pt3[][] } | null = null;
  const flush = (): void => {
    if (group) {
      if (!triangulateRing(group.outer, group.holes, add)) short++;
    }
    group = null;
  };
  parts.forEach((pts, p) => {
    const kind = kinds[p];
    if (kind === 0) {
      if (pts.length < 3) short++;
      for (let i = 0; i + 2 < pts.length; i++) {
        if (i % 2 === 0) add(pts[i], pts[i + 1], pts[i + 2]);
        else add(pts[i + 1], pts[i], pts[i + 2]);
      }
    } else if (kind === 1) {
      if (pts.length < 3) short++;
      for (let i = 1; i + 1 < pts.length; i++) add(pts[0], pts[i], pts[i + 1]);
    } else if (kind === 3 && group) {
      group.holes.push(pts);
    } else {
      // outer rings (2), first rings (4) and rings alone (5) start a group; an inner ring with no outer before it stands as one
      flush();
      group = { outer: pts, holes: [] };
    }
  });
  flush();
  return { faces, short };
}

/** Triangles of an outer ring with its holes, in the ring's plane, wound as the outer ring's normal says. False when there is no such ring. */
function triangulateRing(outer: Pt3[], holes: Pt3[][], emit: (a: Pt3, b: Pt3, c: Pt3) => void): boolean {
  const open = (r: Pt3[]): Pt3[] => (r.length > 1 && r[0].x === r[r.length - 1].x && r[0].y === r[r.length - 1].y && r[0].z === r[r.length - 1].z ? r.slice(0, -1) : r);
  const o = open(outer);
  if (o.length < 3) return false;
  const kept = holes.map(open).filter((h) => h.length >= 3);
  // the Newell normal of the outer ring
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < o.length; i++) {
    const a = o[i];
    const b = o[(i + 1) % o.length];
    const az = a.z ?? 0;
    const bz = b.z ?? 0;
    nx += (a.y - b.y) * (az + bz);
    ny += (az - bz) * (a.x + b.x);
    nz += (a.x - b.x) * (a.y + b.y);
  }
  const len = Math.hypot(nx, ny, nz);
  if (len === 0) return false;
  const n: Corner = [nx / len, ny / len, nz / len];
  const cross = (p: Corner, q: Corner): Corner => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  const dot = (p: Corner, q: Corner): number => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const helper: Corner = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const uc = cross(n, helper);
  const ul = Math.hypot(...uc);
  const u: Corner = [uc[0] / ul, uc[1] / ul, uc[2] / ul];
  const v = cross(n, u);
  const all: Pt3[] = [...o];
  const flat: number[] = o.flatMap((p) => {
    const c: Corner = [p.x, p.y, p.z ?? 0];
    return [dot(c, u), dot(c, v)];
  });
  const holeAt: number[] = [];
  for (const h of kept) {
    holeAt.push(all.length);
    for (const p of h) {
      all.push(p);
      const c: Corner = [p.x, p.y, p.z ?? 0];
      flat.push(dot(c, u), dot(c, v));
    }
  }
  const tris = earcut(flat, holeAt.length ? holeAt : null, 2);
  for (let t = 0; t < tris.length; t += 3) {
    const a = all[tris[t]];
    let b = all[tris[t + 1]];
    let c = all[tris[t + 2]];
    if (!a || !b || !c) continue;
    const A: Corner = [a.x, a.y, a.z ?? 0];
    const B: Corner = [b.x, b.y, b.z ?? 0];
    const C: Corner = [c.x, c.y, c.z ?? 0];
    const normal = cross([B[0] - A[0], B[1] - A[1], B[2] - A[2]], [C[0] - A[0], C[1] - A[1], C[2] - A[2]]);
    if (dot(normal, n) < 0) [b, c] = [c, b];
    emit(a, b, c);
  }
  return true;
}

/** Twice the ring's signed area: negative when it runs clockwise, as a shapefile's outlines do. */
function area2(ring: readonly Pt[]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j].x - ring[i].x) * (ring[j].y + ring[i].y);
  return a;
}

function inside(p: Pt, ring: readonly Pt[]): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

/**
 * A polygon's rings as outlines with their holes: clockwise rings are outlines and anticlockwise
 * ones holes (the shapefile rule), each hole going to the smallest outline holding it. A file that
 * winds them the other way round (no clockwise ring) is read with the windings swapped. The closing
 * point a ring repeats is left off.
 */
function ringsToPolygons(parts: Pt3[][]): { outer: Pt3[]; holes: Pt3[][] }[] {
  const rings = parts
    .map((r) => (r.length > 1 && r[0].x === r[r.length - 1].x && r[0].y === r[r.length - 1].y ? r.slice(0, -1) : r))
    .filter((r) => r.length >= 3)
    .map((points) => ({ points, area: area2(points) }));
  if (!rings.length) return [];
  const flip = !rings.some((r) => r.area < 0);
  const outers = rings.filter((r) => (flip ? r.area > 0 : r.area < 0)).map((r) => ({ outer: r.points, size: Math.abs(r.area), holes: [] as Pt3[][] }));
  for (const r of rings) {
    if (flip ? r.area > 0 : r.area < 0) continue;
    const owner = outers.filter((o) => inside(r.points[0], o.outer)).sort((a, b) => a.size - b.size)[0];
    // a hole in no outline is an outline of its own
    if (owner) owner.holes.push(r.points);
    else outers.push({ outer: r.points, size: Math.abs(r.area), holes: [] });
  }
  return outers.map(({ outer, holes }) => ({ outer, holes }));
}

// ---- .shp ------------------------------------------------------------------------------

/** What the .shp reader found, record by record and in all. */
export interface ShpRead {
  features: (ShapeGeometry | null)[];
  /** records of types this reader doesn't know */
  skipped: number;
  /** MultiPatch records as triangles, for the feature at `feature` */
  patches: { feature: number; faces: number[][] }[];
  /** each record's content offset and length in bytes, as the .shx index should give them */
  records: { offset: number; length: number }[];
  /** per feature, the M value its vertices all share (null when none, or when they differ) */
  measures: (number | null)[];
  /** records with nothing to draw, not counted as skipped */
  empty: number;
  /** records whose parts run past their own length: skipped, the read going on */
  damaged: number;
  /** shapes whose M values differ along them */
  varyingM: number;
  /** parts too short to draw (a line of fewer than two points, a ring of fewer than three corners), dropped */
  shortParts: number;
  /** shapes with a Z value read */
  zShapes: number;
}

/** The geometry of a .shp file, a feature per record. Throws when it is not a shapefile at all. */
export function parseShp(bytes: Uint8Array): ShpRead {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 100 || v.getInt32(0, false) !== 9994) throw new Error("this isn't a shapefile: its .shp has no shapefile header");
  const end = Math.min(bytes.length, v.getInt32(24, false) * 2 || bytes.length);
  const out: ShpRead = { features: [], skipped: 0, patches: [], records: [], measures: [], empty: 0, damaged: 0, varyingM: 0, shortParts: 0, zShapes: 0 };
  for (let at = 100; at + 12 <= end; ) {
    const length = v.getInt32(at + 4, false) * 2;
    const c = at + 8;
    at = c + length;
    if (length < 4 || at > bytes.length) break;
    out.records.push({ offset: c - 8, length });
    // every record holds a feature slot, so a feature's index is its record's, and its table row's
    const index = out.features.length;
    let rec: RecordRead;
    try {
      rec = readRecord(v, c, length);
    } catch {
      out.damaged++;
      out.features.push(null);
      out.measures.push(null);
      continue;
    }
    out.shortParts += rec.shortParts;
    if (rec.status === "unknown") out.skipped++;
    else if (rec.status === "empty") out.empty++;
    out.features.push(rec.geom);
    out.measures.push(rec.measure);
    if (rec.varying) out.varyingM++;
    if (rec.faces?.length) out.patches.push({ feature: index, faces: rec.faces });
    if (rec.geom && hasHeight(rec.geom)) out.zShapes++;
  }
  return out;
}

function hasHeight(g: ShapeGeometry): boolean {
  if (g.kind === "point") return g.points.some((p) => p.z !== undefined);
  if (g.kind === "line") return g.parts.some((p) => p.some((q) => q.z !== undefined));
  return g.polygons.some((p) => p.outer.some((q) => q.z !== undefined));
}

/**
 * What a .shx index says against the records the .shp holds: its record count and each record's
 * offset and length. Returns notes for the import (a damaged set, say); it never stops the read, as
 * the records are read in order from the .shp.
 */
export function checkIndex(shx: Uint8Array, records: readonly { offset: number; length: number }[]): string[] {
  if (shx.length < 100) return ["the .shx is too short to be an index, so it was not checked"];
  const v = new DataView(shx.buffer, shx.byteOffset, shx.byteLength);
  if (v.getInt32(0, false) !== 9994) return ["the .shx has no shapefile header, so it was not checked"];
  const count = Math.floor((shx.length - 100) / 8);
  let differ = 0;
  let first = "";
  for (let i = 0; i < Math.min(count, records.length); i++) {
    const offset = v.getInt32(100 + 8 * i, false) * 2;
    const length = v.getInt32(104 + 8 * i, false) * 2;
    const r = records[i];
    if (offset !== r.offset || length !== r.length) {
      differ++;
      if (!first) first = `record ${i + 1} is at ${offset} (${length} bytes) in the .shx but at ${r.offset} (${r.length} bytes) in the .shp`;
    }
  }
  const notes: string[] = [];
  if (count !== records.length) notes.push(`the .shx lists ${count.toLocaleString()} records and the .shp holds ${records.length.toLocaleString()} (a damaged set?)`);
  if (differ) notes.push(`${differ.toLocaleString()} index entries disagree with the .shp (a damaged set?): ${first}`);
  return notes;
}

// ---- .dbf ------------------------------------------------------------------------------

/** A .dbt or .fpt memo file beside a .dbf, and which of the two it is. */
export interface MemoFile {
  bytes: Uint8Array;
  kind: "dbt" | "fpt";
}

/** What the .dbf reader found: the table, the dBase version byte, the code page the language byte names, and the memo values read. */
export interface DbfRead {
  fields: DbfField[];
  rows: DbfValue[][];
  /** the first header byte: 0x03 dBase III, 0x83 dBase III with a memo file, 0x8B dBase IV with one, 0x30 Visual FoxPro */
  version: number;
  /** the code page the language driver byte names, as a TextDecoder label, or "" when Rodeo doesn't read it */
  codePage: string;
  /** the memo fields in the table, and the memo values read from the memo file */
  memo: { fields: number; read: number };
}

/** The text decoder a .cpg names, or null to tell UTF-8 from Windows-1252 value by value. */
function decoderFor(cpg: string | null): ((b: Uint8Array) => string) | null {
  const c = (cpg ?? "").trim().toUpperCase();
  if (/UTF-?8|65001/.test(c)) return (b) => new TextDecoder("utf-8").decode(b);
  if (/1252|8859-?1|88591|LATIN/.test(c)) return windows1252Text;
  return null;
}

/** The code pages a .dbf's language driver byte names that have a decoder here (none others are guessed). */
const LANGUAGE_ENCODINGS: Record<number, string> = { 0x03: "windows-1252", 0x57: "windows-1252", 0x58: "windows-1252", 0xc8: "windows-1250", 0x04: "macintosh" };

function codePageOf(ldid: number): string {
  return LANGUAGE_ENCODINGS[ldid] ?? "";
}

function decoderForLanguage(ldid: number): ((b: Uint8Array) => string) | null {
  const label = codePageOf(ldid);
  if (!label) return null;
  if (label === "windows-1252") return windows1252Text;
  return (b) => new TextDecoder(label).decode(b);
}

/**
 * The type and decimals a dBase or Visual FoxPro letter reads as (see DbfField). The field's width
 * stays the file's: the row's bytes are cut by it.
 */
function readAs(letter: string, width: number, decimals: number): { type: string; decimals: number } {
  if (letter === "I" || letter === "+") return { type: "N", decimals: 0 };
  if (letter === "O" || (letter === "B" && width === 8)) return { type: "N", decimals: 8 };
  if (letter === "T") return { type: "C", decimals: 0 };
  return { type: letter, decimals };
}

/** The memo block a memo field names: ASCII digits in a 10-byte field (dBase), a 4-byte number (Visual FoxPro), else none. */
function memoBlockOf(raw: Uint8Array): number | null {
  if (raw.length === 10) {
    const t = String.fromCharCode(...raw).trim();
    return /^\d+$/.test(t) ? Number(t) : null;
  }
  if (raw.length === 4) return new DataView(raw.buffer, raw.byteOffset, 4).getUint32(0, true);
  return null;
}

/**
 * The text of a memo block: a Visual FoxPro .fpt block (a 4-byte type and length, big-endian, and
 * text of that length, the block size in the file's header), or a dBase III .dbt block of 512 bytes
 * ending at 0x1A, or a dBase IV one (block size and a length in its header, with the table's version
 * byte 0x8B). Null for a picture or a missing block.
 */
function memoText(memo: MemoFile, block: number, dbase4: boolean, decode: (b: Uint8Array) => string): string | null {
  const b = memo.bytes;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  // a memo file too short to hold the header it is read by has no text to read
  if (memo.kind === "fpt") {
    if (b.length < 8) return null;
    const size = v.getUint16(6, false) || 64;
    const at = block * size;
    if (at + 8 > b.length || v.getUint32(at, false) !== 1) return null;
    const len = v.getUint32(at + 4, false);
    return decode(trimNuls(b.subarray(at + 8, Math.min(b.length, at + 8 + len))));
  }
  if (dbase4 && b.length < 22) return null;
  const size = dbase4 ? v.getUint16(20, true) || 512 : 512;
  const at = block * size;
  if (at >= b.length) return null;
  if (dbase4) {
    if (at + 8 > b.length) return null;
    const len = v.getUint32(at + 4, true);
    return decode(b.subarray(Math.min(b.length, at + 8), Math.min(b.length, Math.max(at + 8, at + len))));
  }
  let end = at;
  while (end < b.length && b[end] !== 0x1a) end++;
  return decode(trimNuls(b.subarray(at, end)));
}

/** The memo's text without the NUL bytes some writers pad it with at its end. */
function trimNuls(b: Uint8Array): Uint8Array {
  let end = b.length;
  while (end > 0 && b[end - 1] === 0) end--;
  return b.subarray(0, end);
}

/**
 * A .dbt table: its fields and each row's values (a deleted row's too, as GIS programs keep them in step with the shapes).
 * The `cpg` names the text's encoding; without it the language byte does, else UTF-8 or Windows-1252 value by value.
 * A memo field's text comes from `memo` (a .dbt or .fpt beside the .dbf), or is null when there is none.
 */
export function parseDbf(bytes: Uint8Array, cpg: string | null, memo: MemoFile | null = null): DbfRead {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 33) throw new Error("its .dbf is too short to be a dBase table");
  const count = v.getUint32(4, true);
  const headerSize = v.getUint16(8, true);
  const recordSize = v.getUint16(10, true);
  const version = bytes[0];
  const ldid = bytes[29];
  const fields: DbfField[] = [];
  const letters: string[] = [];
  // which fields hold a memo's block number (a B field of eight bytes is a double instead)
  const memoFields: boolean[] = [];
  const ascii = (a: number, b: number): string => String.fromCharCode(...bytes.subarray(a, b));
  // the header's fields are the bytes there are: a header that runs past the file ends where the file does
  for (let at = 32; at + 32 <= Math.min(headerSize, bytes.length) && bytes[at] !== 0x0d; at += 32) {
    const raw = bytes.subarray(at, at + 11);
    const nul = raw.indexOf(0);
    const letter = String.fromCharCode(bytes[at + 11]).toUpperCase();
    const read = readAs(letter, bytes[at + 16], bytes[at + 17]);
    fields.push({ name: ascii(at, at + (nul < 0 ? 11 : nul)).trim(), type: read.type, length: bytes[at + 16], decimals: read.decimals });
    letters.push(letter);
    memoFields.push(letter === "M" || letter === "G" || letter === "P" || (letter === "B" && bytes[at + 16] !== 8));
  }
  const decode = decoderFor(cpg) ?? decoderForLanguage(ldid) ?? decodeText;
  const memoRead = { fields: memoFields.filter(Boolean).length, read: 0 };
  const rows: DbfValue[][] = [];
  for (let r = 0; r < count; r++) {
    const start = headerSize + r * recordSize;
    // a record of no bytes would never run out of data: the table ends there (no well-formed table has one)
    if (!recordSize || start + recordSize > bytes.length) break;
    let at = start + 1;
    rows.push(
      fields.map((f, col) => {
        const letter = letters[col];
        const raw = bytes.subarray(at, at + f.length);
        const rv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
        at += f.length;
        switch (letter) {
          case "I":
          case "+":
            // a Visual FoxPro integer or autoincrement: four bytes, little-endian
            return raw.length >= 4 ? rv.getInt32(0, true) : null;
          case "O":
            return raw.length >= 8 && Number.isFinite(rv.getFloat64(0, true)) ? rv.getFloat64(0, true) : null;
          case "T": {
            // a Visual FoxPro datetime: a Julian day number, then milliseconds since midnight
            if (raw.length < 8) return null;
            const day = rv.getInt32(0, true);
            const ms = rv.getInt32(4, true);
            if (day === 0 && ms === 0) return null;
            return new Date((day - 2440588) * 86400000 + ms).toISOString().slice(0, 19).replace("T", " ");
          }
          case "N":
          case "F": {
            const t = String.fromCharCode(...raw).trim();
            const n = Number(t);
            return t === "" || !Number.isFinite(n) ? null : n;
          }
          case "L": {
            const ch = String.fromCharCode(raw[0] ?? 0x3f).toUpperCase();
            return ch === "Y" || ch === "T" ? true : ch === "N" || ch === "F" ? false : null;
          }
          case "D": {
            const t = String.fromCharCode(...raw).trim();
            if (/^0*$/.test(t)) return null;
            return /^\d{8}$/.test(t) ? `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6)}` : t;
          }
          case "B":
            if (raw.length === 8) return Number.isFinite(rv.getFloat64(0, true)) ? rv.getFloat64(0, true) : null;
            return memoValue(raw);
          case "M":
          case "G":
          case "P":
            return memoValue(raw);
          default: {
            let end = raw.length;
            while (end > 0 && (raw[end - 1] === 0x20 || raw[end - 1] === 0)) end--;
            const t = decode(raw.subarray(0, end));
            return t === "" ? null : t;
          }
        }
      }),
    );
  }

  function memoValue(raw: Uint8Array): string | null {
    const block = memoBlockOf(raw);
    if (block === null || block === 0 || !memo) return null;
    const text = memoText(memo, block, version === 0x8b, decode);
    if (text === null) return null;
    memoRead.read++;
    return text === "" ? null : text;
  }

  return { fields, rows, version, codePage: codePageOf(ldid), memo: memoRead };
}

// ---- .prj ------------------------------------------------------------------------------

/**
 * What a .prj's well-known text says of the coordinate system: its name, its datum and ellipsoid,
 * its EPSG code where the text gives one (the last authority, which is the whole system's), and
 * its unit, or that it's geographic. Both WKT 1 (PROJCS, GEOGCS) and WKT 2 (PROJCRS, GEOGCRS) are read.
 */
export function parsePrj(wkt: string): CoordinateSystem {
  const t = wkt.trim();
  const kind = /^(\w+)\s*\[/.exec(t)?.[1]?.toUpperCase() ?? "";
  const name = /^\w+\s*\[\s*"([^"]*)"/.exec(t)?.[1] ?? "";
  const geographic = kind === "GEOGCS" || kind === "GEOGCRS" || kind === "GEODCRS";
  // the projected system's own unit is its last, after the geographic system's and the parameters
  const units = [...t.matchAll(/(?:UNIT|LENGTHUNIT)\s*\[\s*"([^"]*)"\s*,\s*([0-9.eE+-]+)/g)];
  const last = units[units.length - 1];
  const metresPerUnit = geographic || !last ? 1 : Number(last[2]) || 1;
  const datum = /(?:DATUM|DATUMENSEMBLE)\s*\[\s*"([^"]*)"/i.exec(t)?.[1];
  const ellipsoid = /(?:SPHEROID|ELLIPSOID)\s*\[\s*"([^"]*)"/i.exec(t)?.[1];
  const codes = [...t.matchAll(/(?:AUTHORITY|ID)\s*\[\s*"EPSG"\s*,\s*"?(\d+)"?/gi)];
  const epsg = codes.length ? Number(codes[codes.length - 1][1]) : undefined;
  const out: CoordinateSystem = { name: name.replace(/_/g, " "), geographic, metresPerUnit, unitName: geographic ? "degree" : (last?.[1] ?? "metre") };
  if (datum) out.datum = datum.replace(/_/g, " ");
  if (ellipsoid) out.ellipsoid = ellipsoid.replace(/_/g, " ");
  if (epsg !== undefined) out.epsg = epsg;
  return out;
}

// ---- a set of files --------------------------------------------------------------------

/**
 * The shapefiles among the files picked (a zip's files as well), by name: each .shp with the
 * .dbf, .shx, .prj, .cpg and memo file (.dbt or .fpt) of the same name beside it.
 */
export function readShapefiles(files: ReadonlyMap<string, Uint8Array>): Shapefile[] {
  const all = new Map<string, Uint8Array>();
  for (const [name, bytes] of files) {
    if (/\.zip$/i.test(name)) {
      for (const [inner, read] of unzip(bytes)) {
        // folders and macOS's resource forks aside
        if (!/\/$/.test(inner) && !/(^|\/)__MACOSX\//.test(inner)) all.set(inner, read());
      }
    } else all.set(name, bytes);
  }
  // a .shp and the files of the same name beside it
  const byStem = new Map<string, { stem: string; files: Map<string, Uint8Array> }>();
  for (const [name, bytes] of all) {
    const m = /^(.*)\.([^./]+)$/.exec(name);
    if (!m) continue;
    const set = byStem.get(m[1].toLowerCase()) ?? { stem: m[1], files: new Map<string, Uint8Array>() };
    set.files.set(m[2].toLowerCase(), bytes);
    byStem.set(m[1].toLowerCase(), set);
  }
  const out: Shapefile[] = [];
  for (const { stem, files: set } of byStem.values()) {
    const shp = set.get("shp");
    if (!shp) continue;
    const name = stem.slice(stem.lastIndexOf("/") + 1);
    const read = parseShp(shp);
    const notes: string[] = [];
    const shx = set.get("shx");
    if (shx) notes.push(...checkIndex(shx, read.records));
    else notes.push("no .shx beside the .shp, so the index was not checked");
    const cpg = set.get("cpg");
    const dbf = set.get("dbf");
    const memoBytes = set.get("dbt") ?? set.get("fpt");
    const memo: MemoFile | null = memoBytes ? { bytes: memoBytes, kind: set.has("dbt") ? "dbt" : "fpt" } : null;
    const table = dbf ? parseDbf(dbf, cpg ? new TextDecoder().decode(cpg) : null, memo) : null;
    let fields = table?.fields ?? [];
    let rows = table?.rows ?? [];
    if (table && table.memo.fields) {
      notes.push(memo ? `${table.memo.read.toLocaleString()} memo values read from the ${memo.kind === "dbt" ? ".dbt" : ".fpt"}` : `${table.memo.fields} memo fields with no .dbt or .fpt beside the .dbf, so their text is not read`);
    }
    // the M value of each shape, as a number field, when the shapes carry one
    if (read.measures.some((m) => m !== null)) {
      const mName = fields.some((f) => f.name.toUpperCase() === "M") ? "MEASURE" : "M";
      fields = [...fields, { name: mName, type: "N", length: 20, decimals: 8 }];
      rows = read.features.map((_, i) => [...(rows[i] ?? fields.slice(0, -1).map(() => null)), read.measures[i]]);
      notes.push(`M values read from the shapes as the field ${mName}${read.varyingM ? `; ${read.varyingM.toLocaleString()} shapes whose M changes along them have none` : ""}`);
    } else if (read.varyingM) {
      notes.push(`${read.varyingM.toLocaleString()} shapes have M values that change along them, so their M is dropped`);
    }
    if (read.zShapes) notes.push(`${read.zShapes.toLocaleString()} Z shapes come in flat (heights read, not placed)`);
    if (read.damaged) notes.push(`${read.damaged.toLocaleString()} records run past their own length, damaged, and were skipped`);
    if (read.empty) notes.push(`${read.empty.toLocaleString()} shapes have nothing to draw (no part of two points, no ring of three corners), not drawn`);
    if (read.shortParts) notes.push(`${read.shortParts.toLocaleString()} parts too short to draw were dropped`);
    const faces = read.patches.reduce((n, p) => n + p.faces.length, 0);
    if (read.patches.length) notes.push(`${read.patches.length.toLocaleString()} MultiPatch shapes as meshes of ${faces.toLocaleString()} triangles`);
    const prj = set.get("prj");
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    const grow = (p: Pt): void => {
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    };
    for (const f of read.features) {
      if (!f) continue;
      if (f.kind === "point") f.points.forEach(grow);
      else if (f.kind === "line") f.parts.forEach((p) => p.forEach(grow));
      else f.polygons.forEach((p) => p.outer.forEach(grow));
    }
    out.push({
      name,
      features: read.features,
      fields,
      rows,
      crs: prj ? parsePrj(new TextDecoder().decode(prj)) : null,
      skipped: read.skipped,
      bbox: Number.isFinite(x0) ? { x0, y0, x1, y1 } : null,
      patches: read.patches,
      notes,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
