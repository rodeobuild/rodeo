// Reads the extrusions of a Revit family (.rfa): each one's start and end offset from the extrusion's own
// saved parameters, in millimetres. Revit's extrusion is a sketch's closed loops pushed from a start offset to
// an end offset; this reader gives the offsets and counts the extrusions whose offsets are missing or out of
// order. It does not read the sketch: no loop, no sketch plane and no mesh come from it yet (see
// docs/formats/rvt.md, Family extrusions), so nothing here is drawn.
//
// What is measured (2026-12-08), on Autodesk's and Magnetar's family samples from 2020 (the release of their
// BasicFileInfo; in the families under version-samples/rvt/family/):
//   - the class of an extrusion is "ExtrusionElem": rvt-rs's census (savedParameters) names the records
//     of that class, which hold a Revit extrusion's parameters, and the schema in Formats/Latest carries
//     the same name. magnetar_Column_Square.rfa has 1, magnetar_Column_Square_Tollerance.rfa 2 and
//     magnetar_I_Single-Flush.rfa 3; the 2027 families (AdaptivePanel, DiagnosticTripod-1point) have none.
//   - two built-in parameters of an extrusion hold its offsets in feet as doubles: -1001800 (its start)
//     and -1001801 (its end). The column extrusions (both columns, 0 to 9 ft, 2743.2 mm) are not checked
//     against a drawing; the door panels' (0 to 0.0820209973753 ft, which is 25.0 mm, one inch, and
//     -0.25 to -0.0827 ft on a third) agree with a panel's thickness. Which of the two is the start is a
//     guess from the order: the lower value is the start on all six extrusions read, and an extrusion
//     whose end is below its start is refused. The built-in ids' names are not in this repository.
//   - the extrusion's record is found by its 12-byte head (see the 2020 framing below) and its body's bounding box
//     is read by extrusionBoxesOf; its sketch's id and the sketch's curves are not read as loops, since the
//     2027 framing of rvtFormElem.ts is measured on 2027 records only. So an extrusion's loops are not
//     read here, and each extrusion is counted in loopsNotRead.

import { NO_WASM } from "@rodeo.build/format";
import { MM_PER_FOOT, type Vec3 } from "./rvtFormElem.ts";
import { inflatePartition } from "./rvtRecordGrids.ts";
import type { SavedParametersReader } from "./rvtRecords.ts";
import { wasm } from "./wasm.ts";

// The 2020 record framing, measured on magnetar_Column_Square.rfa, magnetar_Column_Square_Tollerance.rfa and
// magnetar_I_Single-Flush.rfa (2026-12-08): a record's head is 12 bytes, a u32 ElementId, a u32 body size and
// the u32 0x4f8 (1272); the next head starts at the body's end (in Column_Square's partition 1 the extrusion
// 3717 is followed by 3720 at 165 bytes). An extrusion's body holds its solid's bounding box: the lower corner
// as three doubles in feet at body +48 and the upper corner at body +72. On all six extrusions of the three
// families one extent of that box equals the offsets' span (the column and its tolerance twins: 0 to 9 ft; the
// door's three pieces: -0.25 to -0.0827 ft and 0 to 0.0820 ft, along y), so the box is read as the solid's
// extent. The sketch's loops are not read, so no mesh is made (see the comment above).

/** The class rvt-rs's census names an extrusion's records by. */
export const EXTRUSION_CLASS = "ExtrusionElem";
/** The built-in parameter that holds an extrusion's start offset, in feet (a double). */
export const EXTRUSION_START_PARAMETER = -1001800;
/** The built-in parameter that holds an extrusion's end offset, in feet (a double). */
export const EXTRUSION_END_PARAMETER = -1001801;

/** One extrusion: the offsets of its sketch's solid along the sketch plane's normal, in millimetres. */
export interface FamilyExtrusion {
  /** the record's ElementId (the census's source_element_id) */
  id: number;
  startMm: number;
  endMm: number;
}

/** What the family's extrusions give, and what was counted and left out. */
export interface FamilyExtrusions {
  /** the extrusions whose two offsets are read and in order (start not above end) */
  extrusions: FamilyExtrusion[];
  /** the records of the extrusion class the census gives */
  classed: number;
  /** left out: an extrusion with no start or no end offset as a double */
  missingOffset: number;
  /** left out: an extrusion whose end is below its start */
  outOfOrder: number;
  /** the loops of each extrusion are not read yet, so none of the extrusions is drawn */
  loopsNotRead: number;
}

/** The census's ids: 0 to maxId, the same range recordCensus reads. */
const DEFAULT_MAX_ID = 3_000_000;

/** The shape of one saved parameter as savedParameters gives it (the fields read here). */
interface SavedParameter {
  parameter_id: number;
  source_class?: string | null;
  source_element_id?: number;
  storage_type?: string;
  value?: unknown;
}

/** The double a saved parameter holds, or null when it is no double. */
function doubleOf(params: readonly SavedParameter[], parameterId: number): number | null {
  const p = params.find((q) => q.parameter_id === parameterId && q.storage_type === "Double");
  if (!p || typeof p.value !== "number" || !Number.isFinite(p.value)) return null;
  return p.value;
}

/**
 * The extrusions of the Revit family `bytes`, from the census of its element records (rvt-rs's
 * savedParameters over the ids 0 to maxId). A family with no extrusion gives an empty list. The reader
 * opens `bytes` again for the call, as recordCensus does.
 */
export function rvtFamilyExtrusions(rvt: SavedParametersReader, bytes: Uint8Array, maxId = DEFAULT_MAX_ID): FamilyExtrusions {
  const ids = new Float64Array(maxId + 1);
  for (let i = 0; i <= maxId; i++) ids[i] = i;
  // Not routed: the module (op 43, probe-checked) took 0.1 ms against the TypeScript's 0.0 ms on a census JSON of 206 characters.
  return familyExtrusionsOfJson(rvt.savedParameters(bytes, ids, null));
}

/** rvtFamilyExtrusions' reading of rvt-rs's JSON, in TypeScript (the module's fallback, and what it is checked against). */
export function familyExtrusionsOfJson(json: string): FamilyExtrusions {
  const f = wasm.call(43, [json]);
  return f === NO_WASM ? familyExtrusionsOfJsonTs(json) : (f as FamilyExtrusions);
}

/** familyExtrusionsOfJson in TypeScript (the reference the module is checked against). */
export function familyExtrusionsOfJsonTs(json: string): FamilyExtrusions {
  const out = JSON.parse(json) as { elements?: Record<string, SavedParameter[]> };
  const result: FamilyExtrusions = { extrusions: [], classed: 0, missingOffset: 0, outOfOrder: 0, loopsNotRead: 0 };
  for (const [key, params] of Object.entries(out.elements ?? {})) {
    if (!params.length || params[0].source_class !== EXTRUSION_CLASS) continue;
    result.classed++;
    const id = params[0].source_element_id ?? Number(key);
    const start = doubleOf(params, EXTRUSION_START_PARAMETER);
    const end = doubleOf(params, EXTRUSION_END_PARAMETER);
    if (start === null || end === null) {
      result.missingOffset++;
      continue;
    }
    if (end < start) {
      result.outOfOrder++;
      continue;
    }
    result.extrusions.push({ id, startMm: start * MM_PER_FOOT, endMm: end * MM_PER_FOOT });
    result.loopsNotRead++;
  }
  result.extrusions.sort((a, b) => a.id - b.id);
  return result;
}

/** A 2020 record head: the ElementId as a u32, the body's size as a u32, then this word (1272) as a u32. */
export const HEAD_2020_BYTES = 12;
export const HEAD_2020_WORD = 0x4f8;
/** An extrusion body's lower corner of its bounding box, from the body's first byte (three doubles, feet). */
const BOX_LOWER_AT = 48;
/** The upper corner of the bounding box, from the body's first byte (three doubles, feet). */
const BOX_UPPER_AT = 72;
/** Coordinates beyond this, in feet (about 30 km), are a stray double and not a position. */
const MAX_BOX_FEET = 100_000;
/** Smaller doubles are taken as zero, the bounding boxes' float noise (about 1e-14 ft). */
const MIN_BOX_FEET = 1e-9;

/** The bounding box of one extrusion's solid, in feet. */
export interface ExtrusionBox {
  id: number;
  min: Vec3;
  max: Vec3;
}

/** Three doubles at `o`, in feet, or null when one is not a finite number or is out of range. */
function tripleAt(dv: DataView, o: number): Vec3 | null {
  if (o + 24 > dv.byteLength) return null;
  const v = [dv.getFloat64(o, true), dv.getFloat64(o + 8, true), dv.getFloat64(o + 16, true)];
  if (!v.every((c) => Number.isFinite(c) && Math.abs(c) < MAX_BOX_FEET)) return null;
  const snap = (c: number) => (Math.abs(c) < MIN_BOX_FEET ? 0 : c);
  return [snap(v[0]), snap(v[1]), snap(v[2])];
}

/**
 * The bounding boxes of the extrusions among `ids` in one inflated partition. A record is read where a 12-byte
 * head holds one of the ids, the word 0x4f8 follows it, and its body holds the two corners in order (the lower
 * one not above the upper). The first such head of an id is taken; an id with none is left out, so a caller
 * counts the extrusion as having no box.
 */
export function extrusionBoxesOf(part: Uint8Array, ids: ReadonlySet<number>): ExtrusionBox[] {
  const out = wasm.call(40, [part, [...ids]]);
  return out === NO_WASM ? extrusionBoxesOfTs(part, ids) : (out as ExtrusionBox[]);
}

/** extrusionBoxesOf in TypeScript (the module's fallback, and what it is checked against). */
export function extrusionBoxesOfTs(part: Uint8Array, ids: ReadonlySet<number>): ExtrusionBox[] {
  const dv = new DataView(part.buffer, part.byteOffset, part.byteLength);
  const seen = new Set<number>();
  const out: ExtrusionBox[] = [];
  for (let p = 0; p + HEAD_2020_BYTES <= dv.byteLength; p++) {
    const id = dv.getUint32(p, true);
    if (!ids.has(id) || seen.has(id)) continue;
    if (dv.getUint32(p + 8, true) !== HEAD_2020_WORD) continue;
    const size = dv.getUint32(p + 4, true);
    if (size < BOX_UPPER_AT + 24) continue;
    const body = p + HEAD_2020_BYTES;
    const min = tripleAt(dv, body + BOX_LOWER_AT);
    const max = tripleAt(dv, body + BOX_UPPER_AT);
    if (!min || !max || !min.every((c, i) => c <= max[i])) continue;
    seen.add(id);
    out.push({ id, min, max });
  }
  return out.sort((a, b) => a.id - b.id);
}

/**
 * The bounding boxes of the family `bytes`' extrusions with the ids in `ids` (from rvtFamilyExtrusions), read from
 * every partition of the family's streams. `readStreams` gives the family's streams by name (cfb.ts's
 * readCompoundFile), as rvtFormElem.ts's familyFile does.
 */
export function familyExtrusionBoxes(
  bytes: Uint8Array,
  readStreams: (bytes: Uint8Array) => Map<string, () => Uint8Array>,
  ids: ReadonlySet<number>,
): Map<number, ExtrusionBox> {
  // Not routed: the module (op 44, probe-checked) took 26 ms against the TypeScript's 73 ms, but on a family with no extrusion,
  // so the timing says nothing about the boxes. Route it once a family with extrusions is timed.
  return familyExtrusionBoxesTs(bytes, readStreams, ids);
}

/** familyExtrusionBoxes in TypeScript (the module's fallback, and what it is checked against). */
export function familyExtrusionBoxesTs(
  bytes: Uint8Array,
  readStreams: (bytes: Uint8Array) => Map<string, () => Uint8Array>,
  ids: ReadonlySet<number>,
): Map<number, ExtrusionBox> {
  const out = new Map<number, ExtrusionBox>();
  for (const [name, read] of readStreams(bytes)) {
    if (!/^Partitions\//.test(name)) continue;
    for (const box of extrusionBoxesOfTs(inflatePartition(read()).bytes, ids)) if (!out.has(box.id)) out.set(box.id, box);
  }
  return out;
}
