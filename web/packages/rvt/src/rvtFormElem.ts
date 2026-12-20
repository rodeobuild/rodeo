// Reads a Revit family's solids from its FormElem records, and the family's points (its ReferencePoints and
// the ends of its CurveElems). A family (.rfa) keeps its model in the element record stream of its
// partitions (Partitions/n, inflated as rvtRecordGrids.ts does). Found on Revit 2027 saves, DynamoRevit's
// AdaptivePanel.rfa (4 FormElems) and DiagnosticTripod-1point.rfa (3), on 2026-12-07; the 2016 families
// (AdaptiveComponent.rfa, MAGN_66.rfa) and the rvt-rs test family (empty.rfa) have none.
//
// Record framing, measured on both 2027 families (the same as the element stream rvt.md describes):
//   - a head is 16 bytes: the ElementId as a u64 (its high dword is 0), a u32 body size, the u16 prologue
//     0x0604 at +12 (the 2027 value), and a u16 count, 0 in every head seen. The body is the size bytes
//     after it, and the next head starts at its end. A head is taken only when the next one has the same
//     prologue and a zero high dword, or the partition ends there.
//   - a FormElem's body holds two triples of little-endian doubles, in feet (Revit's internal unit): the
//     box's lower corner at body +72 and its upper corner at +96. Every box read has lower <= upper.
//     The box's x and y extremes are coordinates of the family's points in both families (checked), and
//     its z range is a thickness: in AdaptivePanel, group 1's four ReferencePoints (1591801 to 1591804, at
//     z = 0) give FormElem 1591840 at plus and minus 100 mm and 1591876 at 50 mm; group 3's (1591824 to
//     1591827) give 1591862 at 1000 mm and 1592760 at 50 mm; group 2 (1591814 to 1591817) has none.
//     In DiagnosticTripod, each box is the extent of two loops of CurveElems at the two ends of a thin
//     axis (125 to 140 mm apart), so each reads as an extrusion of a profile (guessed; the loops are the
//     records whose ends lie on the box's faces).
//   - a ReferencePoint's position is its first triple at +72; the second at +96 is a copy of it (equal on
//     every point read). A CurveElem's ends are its triples at +72 and +96.
// Left out and counted: a ReferencePoint at the origin, and a CurveElem whose two ends are equal. A double under 1e-9 is taken as zero (the families carry float noise such as
// -3.6e-15 in their own points).
//
// Not read: a face, an edge loop or a profile as a list (a FormElem's body holds no list of faces, and its
// references after the box are not decoded; see docs/formats/rvt.md). Which points a FormElem is built on
// is not in the body either: the match above is by extremes, and is a guess until a reference is read.
// Nothing else in the body is claimed.

import { readCompoundFile } from "@rodeo.build/codecs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { inflatePartition } from "./rvtRecordGrids.ts";

/** The head's prologue on Revit 2027 saves. */
export const FORM_PROLOGUE_2027 = 0x0604;
/** A record head: a u64 ElementId, a u32 body size, a u16 prologue and a u16 count. */
export const HEAD_BYTES = 16;
/** The two triples of doubles, from the body's first byte. */
const TRIPLE_A = 72;
const TRIPLE_B = 96;
/** The shortest body that holds both triples. */
const MIN_BODY = TRIPLE_B + 24;
/** Bodies over this are not records of these kinds. */
const MAX_BODY = 20_000;
/** Coordinates beyond this, in feet (about 30 km), are a stray double, not a position. */
const MAX_FEET = 100_000;
/** Smaller doubles are taken as zero, in feet (see vecAt). */
const MIN_COORDINATE_FEET = 1e-9;
/** Millimetres per foot. */
export const MM_PER_FOOT = 304.8;

export type Vec3 = readonly [number, number, number];

/** One FormElem: the box its body holds, in feet. */
export interface FormElemBox {
  id: number;
  /** where the record's head starts, in the partition's bytes */
  offset: number;
  /** the body's size in bytes */
  size: number;
  /** the lower corner (body +72), in feet */
  min: Vec3;
  /** the upper corner (body +96), in feet */
  max: Vec3;
}

/** A point of the family: a ReferencePoint's position, or one end of a CurveElem's line. */
export interface FamilyPoint {
  id: number;
  cls: "ReferencePoint" | "CurveElem";
  offset: number;
  /** ReferencePoint: its position; CurveElem: one end, in feet */
  a: Vec3;
  /** ReferencePoint: the copy of its position (equal to a); CurveElem: the other end, in feet */
  b: Vec3;
}

/** What one partition gives: its FormElems and its points (see the header). */
export interface FamilyPartition {
  formElems: FormElemBox[];
  points: FamilyPoint[];
  /** ReferencePoints at the origin with no position read (not in points) */
  originPoints: number;
  /** CurveElems whose two ends are equal, the origin's included (not in points) */
  zeroLines: number;
}

/** The class of each record's ElementId, from the census of the file (rvtRecords.ts: source_class). */
export type ClassOf = ReadonlyMap<number, string>;

/** Whether the bytes at `p` are a record head with the 2027 prologue whose next head follows, or the end. */
function headAt(dv: DataView, p: number): { id: number; size: number } | null {
  if (p + HEAD_BYTES > dv.byteLength) return null;
  if (dv.getUint16(p + 12, true) !== FORM_PROLOGUE_2027) return null;
  if (dv.getUint32(p + 4, true) !== 0 || dv.getUint16(p + 14, true) !== 0) return null;
  const size = dv.getUint32(p + 8, true);
  if (size > MAX_BODY) return null;
  const next = p + HEAD_BYTES + size;
  if (next !== dv.byteLength) {
    if (next + HEAD_BYTES > dv.byteLength) return null;
    if (dv.getUint16(next + 12, true) !== FORM_PROLOGUE_2027 || dv.getUint32(next + 4, true) !== 0) return null;
  }
  return { id: dv.getUint32(p, true), size };
}

/**
 * Three doubles at `o`, in feet, or null. A double under 1e-9 is taken as zero: the families' own points carry
 * float noise (a z of -3.6e-15, a y of -2.2e-29), and the ElementIds that some CurveElem bodies hold read as
 * doubles fall under the same bound, so those come out as zero-length lines and are left out.
 */
function vecAt(dv: DataView, o: number): Vec3 | null {
  if (o + 24 > dv.byteLength) return null;
  const v = [dv.getFloat64(o, true), dv.getFloat64(o + 8, true), dv.getFloat64(o + 16, true)];
  if (!v.every((c) => Number.isFinite(c) && Math.abs(c) < MAX_FEET)) return null;
  const snap = (c: number) => (Math.abs(c) < MIN_COORDINATE_FEET ? 0 : c);
  return [snap(v[0]), snap(v[1]), snap(v[2])];
}

/** The heads of records of the classes `want` accepts, in the partition's order. */
function recordsOf(dv: DataView, classOf: ClassOf, want: (cls: string) => boolean): { id: number; cls: string; offset: number; size: number }[] {
  const out: { id: number; cls: string; offset: number; size: number }[] = [];
  for (let p = 0; p + HEAD_BYTES <= dv.byteLength; p++) {
    if (dv.getUint16(p + 12, true) !== FORM_PROLOGUE_2027) continue;
    const h = headAt(dv, p);
    if (!h || h.size < MIN_BODY) continue;
    const cls = classOf.get(h.id);
    if (cls === undefined || !want(cls)) continue;
    out.push({ id: h.id, cls, offset: p, size: h.size });
  }
  return out;
}

/**
 * The FormElem boxes and the family points of one inflated partition. `classOf` maps each ElementId of the
 * file to its Revit class (the census); a record whose id is not in it is not read. Nothing else is checked
 * about a record: a box whose lower corner is above its upper one is left out.
 */
export function familyPartition(part: Uint8Array, classOf: ClassOf): FamilyPartition {
  const dv = new DataView(part.buffer, part.byteOffset, part.byteLength);
  const formElems: FormElemBox[] = [];
  const points: FamilyPoint[] = [];
  let originPoints = 0;
  let zeroLines = 0;
  for (const r of recordsOf(dv, classOf, (c) => c === "FormElem" || c === "ReferencePoint" || c === "CurveElem")) {
    const body = r.offset + HEAD_BYTES;
    const a = vecAt(dv, body + TRIPLE_A);
    const b = vecAt(dv, body + TRIPLE_B);
    if (!a || !b) continue;
    if (r.cls === "FormElem") {
      if (a.every((c, i) => c <= b[i])) formElems.push({ id: r.id, offset: r.offset, size: r.size, min: a, max: b });
    } else if (r.cls === "ReferencePoint") {
      if (a.every((c, i) => c === b[i])) {
        if (a.every((c) => c === 0)) originPoints++;
        else points.push({ id: r.id, cls: "ReferencePoint", offset: r.offset, a, b });
      }
    } else if (a.every((c, i) => c === b[i])) {
      zeroLines++;
    } else {
      points.push({ id: r.id, cls: "CurveElem", offset: r.offset, a, b });
    }
  }
  formElems.sort((x, y) => x.id - y.id || x.offset - y.offset);
  points.sort((x, y) => x.id - y.id || x.offset - y.offset);
  return { formElems, points, originPoints, zeroLines };
}

/** The census reader (rvt-rs's savedParameters, as rvtRecords.ts uses it). */
export interface FamilyParameterReader {
  savedParameters(bytes: Uint8Array, ids: Float64Array, limits: unknown): string;
}

/** What a whole family file gives: every partition's FormElems and points, and each census count. */
export interface FamilyFile {
  /** how many records the census gives a Revit class */
  classed: number;
  formElems: FormElemBox[];
  points: FamilyPoint[];
  originPoints: number;
  zeroLines: number;
  /** the partitions read, by name (each inflated member by member) */
  partitions: string[];
}

/**
 * The FormElems and points of the Revit family `bytes`: the census's classes over ids 0 to maxId, then each
 * partition inflated and read with them. A family with no FormElem gives an empty list.
 */
/** The census's classes of the family `bytes`: each ElementId rvt-rs names a class for (the ids 0 to maxId). */
export function classOfFamily(rvt: FamilyParameterReader, bytes: Uint8Array, maxId = 3_000_000): ClassOf {
  const ids = new Float64Array(maxId + 1);
  for (let i = 0; i <= maxId; i++) ids[i] = i;
  const sp = JSON.parse(rvt.savedParameters(bytes, ids, null)) as { elements?: Record<string, { source_class?: string | null }[]> };
  const classOf = new Map<number, string>();
  for (const [id, params] of Object.entries(sp.elements ?? {})) {
    const cls = params[0]?.source_class;
    if (cls) classOf.set(Number(id), cls);
  }
  return classOf;
}

/**
 * The FormElems and points of the Revit family `bytes`: the census's classes over ids 0 to maxId, then each
 * partition inflated and read with them. A family with no FormElem gives an empty list. The partitions are read in the
 * module when the streams are codecs' readCompoundFile (its Rust twin, familyFile in rvt/rust); otherwise, and where the
 * module gives no answer, familyFileTs.
 */
export function familyFile(
  rvt: FamilyParameterReader,
  bytes: Uint8Array,
  readStreams: (bytes: Uint8Array) => Map<string, () => Uint8Array>,
  maxId = 3_000_000,
): FamilyFile {
  const classOf = classOfFamily(rvt, bytes, maxId);
  if (readStreams === readCompoundFile) {
    const routed = wasm.call(42, [bytes, classOf]);
    if (routed !== NO_WASM) return routed as FamilyFile;
  }
  return familyFileOf(classOf, bytes, readStreams);
}

/** familyFile in TypeScript (the module's fallback, and what it is checked against). */
export function familyFileTs(
  rvt: FamilyParameterReader,
  bytes: Uint8Array,
  readStreams: (bytes: Uint8Array) => Map<string, () => Uint8Array>,
  maxId = 3_000_000,
): FamilyFile {
  return familyFileOf(classOfFamily(rvt, bytes, maxId), bytes, readStreams);
}

export function familyFileOf(classOf: ClassOf, bytes: Uint8Array, readStreams: (bytes: Uint8Array) => Map<string, () => Uint8Array>): FamilyFile {
  const out: FamilyFile = { classed: classOf.size, formElems: [], points: [], originPoints: 0, zeroLines: 0, partitions: [] };
  for (const [name, read] of readStreams(bytes)) {
    if (!/^Partitions\//.test(name)) continue;
    out.partitions.push(name);
    const fam = familyPartition(inflatePartition(read()).bytes, classOf);
    out.formElems.push(...fam.formElems);
    out.points.push(...fam.points);
    out.originPoints += fam.originPoints;
    out.zeroLines += fam.zeroLines;
  }
  return out;
}

/** A triple in millimetres. */
export function vecMm(v: Vec3): Vec3 {
  return [v[0] * MM_PER_FOOT, v[1] * MM_PER_FOOT, v[2] * MM_PER_FOOT];
}

/** The box that holds every FormElem's box, in feet, or null for none. */
export function boundsOf(boxes: readonly FormElemBox[]): { min: Vec3; max: Vec3 } | null {
  if (!boxes.length) return null;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const b of boxes) {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], b.min[i]);
      max[i] = Math.max(max[i], b.max[i]);
    }
  }
  return { min, max };
}
