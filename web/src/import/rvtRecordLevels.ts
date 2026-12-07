// Reads a Revit level's name and elevation from its record body in a model partition (Partitions/n,
// inflated). rvt-rs gives no storeys for the 2016 to 2027 samples, so each level's record is read here.
// The record holds the level's name as a counted UTF-16 string (a u32 character count 4 bytes before its
// first character), its own ElementId (a u32, the census's Level id, see rvtRecords.ts) and its elevation
// (a little-endian double, in feet). Two layouts hold, measured on Autodesk's sample projects, with the
// offsets counted from the first character of the name:
//   - layout B, the 2024 to 2027 samples: the id 68 bytes on, the double 132 bytes on. Measured on
//     rst 2024: Level 1 (id 311) at 0 ft and Level 2 (id 245423) at 10.170604 ft (3100 mm). Level 1 reads
//     the same on rst 2025, 2026 and 2027.
//   - layout A, the 2014 (rac), 2016 to 2023 and 2022 rst samples: the double 60 bytes on, the id 152
//     bytes on. Level 1 (311) at 0 ft and Level 2 (245423) at 10.170604 ft on rst 2016 to 2023 and rst 2022.
//     It is not confirmed on the 2022 LittleHouse and ModelCreation projects: there its Level 2 reads 0 ft
//     where rvt-rs has 4000 mm, so their storeys stay rvt-rs's (see docs/formats/rvt.md).
// The double is not the elevation after all, or not always: Level 2's datum frame (rvtLevelFrames.ts) puts
// it at 3000 mm, and so does the layout-B record itself, whose doubles at +288 and +304 read 300 and 600 mm
// on Level 1 and 3300 and 3600 mm on Level 2; the beams bound to Level 2 top out at 2900 mm and its columns
// start there. So levelsOfPartitions takes a level's datum frame first and these layouts only for a level
// whose frame does not read.
// A view named after a level (a plan "Level 2") has its name near the level's id too, but 97 and 39 bytes
// before it, not 68 or 152 after it, so it is not read as a level.
//
// The names are ASCII here; a name with other characters is refused rather than read wrong. The reader
// takes the ids of the Level records from the census (rvtRecords.ts) and only accepts a record whose id at
// one of the layouts' offsets is one of them, so a stray "Level" string in another record is left out.
// Not read: the 2015 sample's four "- AM" levels (their id sits 138 bytes past the name's end, and their
// elevations at no one offset), and the levels on 2024 to 2027 whose name follows their id (see
// docs/formats/rvt.md). rvt-rs's own storeys are used wherever it gives them (2014 and 2015).

import { findLevelFrames } from "./rvtLevelFrames.ts";
import { inflatePartition } from "./rvtRecordGrids.ts";

/** Where a level's own ElementId sits, in bytes, from the first character of its name (layout B). */
export const LEVEL_ID_OFFSET = 68;
/** Where a level's elevation, in feet, sits, in bytes, from the first character of its name (layout B). */
export const LEVEL_ELEVATION_OFFSET = 132;
/** The same two offsets in layout A (2016 to 2023 and 2022). */
export const LEVEL_ID_OFFSET_A = 152;
export const LEVEL_ELEVATION_OFFSET_A = 60;
/** The layouts tried, in order: the id and elevation offsets, from the first character of the name. */
export const LEVEL_LAYOUTS: readonly { readonly name: "B" | "A"; readonly id: number; readonly elevation: number }[] = [
  { name: "B", id: LEVEL_ID_OFFSET, elevation: LEVEL_ELEVATION_OFFSET },
  { name: "A", id: LEVEL_ID_OFFSET_A, elevation: LEVEL_ELEVATION_OFFSET_A },
];
/** The longest name a level record is read with (a count over this is not a name). */
const MAX_NAME_CHARACTERS = 60;
/**
 * The shortest name a level record is read with. A search for an id matches stray bytes too, and a
 * one-character name in them ("H") with an elevation of 1e48 is one; three characters or more keeps
 * those out. This rules out a level called "L1" or "A", so it is a limit on what is read, not a
 * claim about Revit's names.
 */
const MIN_NAME_CHARACTERS = 3;
/** Elevations beyond this, in feet, are not read (about 30 km): a stray double, not a level. */
const MAX_ELEVATION_FEET = 100_000;

/** One level read from its record body. */
export interface LevelRecord {
  /** the level's ElementId, as the record holds it */
  id: number;
  name: string;
  /** the elevation in feet, as the record holds it (internal units) */
  elevation_feet: number;
  /** where the name's first character is, in the partition's bytes */
  offset: number;
  /** which of LEVEL_LAYOUTS the record reads in, or "frame" for a level read from its datum frame */
  layout: "B" | "A" | "frame";
}

/**
 * The level record whose name starts at `nameStart` in `part`, or null when the bytes there are not one in
 * either layout. `ids` are the Level records' ElementIds from the census; the record's own id must be one
 * of them. Throws nothing: a short buffer or a name that is not ASCII is null, so a bad partition is skipped.
 */
export function readLevelRecord(part: Uint8Array, nameStart: number, ids: ReadonlySet<number>): LevelRecord | null {
  const view = new DataView(part.buffer, part.byteOffset, part.byteLength);
  if (nameStart < 4) return null;
  const count = view.getUint32(nameStart - 4, true);
  if (count < MIN_NAME_CHARACTERS || count > MAX_NAME_CHARACTERS) return null;
  if (nameStart + 2 * count > part.byteLength) return null;
  let name = "";
  for (let i = 0; i < count; i++) {
    const unit = view.getUint16(nameStart + 2 * i, true);
    if (unit < 0x20 || unit > 0x7e || unit === 0x3c || unit === 0x3e) return null;
    name += String.fromCharCode(unit);
  }
  for (const layout of LEVEL_LAYOUTS) {
    if (nameStart + layout.elevation + 8 > part.byteLength || nameStart + layout.id + 4 > part.byteLength) continue;
    const id = view.getUint32(nameStart + layout.id, true);
    if (!ids.has(id)) continue;
    const elevation_feet = view.getFloat64(nameStart + layout.elevation, true);
    if (!Number.isFinite(elevation_feet) || Math.abs(elevation_feet) > MAX_ELEVATION_FEET) continue;
    return { id, name, elevation_feet, offset: nameStart, layout: layout.name };
  }
  return null;
}

/**
 * Every level record in `part` whose id is one of `ids`, found from each id's bytes: the id is searched
 * for, and the name is read from the bytes each layout puts before it. An id can match more than once
 * (other records hold it too); each match that reads as a level record is kept, and the same name at
 * the same place is not repeated. Sorted by id, then by offset.
 */
export function findLevelRecords(part: Uint8Array, ids: ReadonlySet<number>): LevelRecord[] {
  const found: LevelRecord[] = [];
  const seen = new Set<string>();
  const needle = new Uint8Array(4);
  const needleView = new DataView(needle.buffer);
  for (const id of ids) {
    needleView.setUint32(0, id, true);
    let at = indexOf(part, needle, 0);
    while (at >= 0) {
      for (const layout of LEVEL_LAYOUTS) {
        const nameStart = at - layout.id;
        const rec = readLevelRecord(part, nameStart, ids);
        if (rec && rec.id === id && rec.layout === layout.name && !seen.has(`${rec.offset}`)) {
          seen.add(`${rec.offset}`);
          found.push(rec);
        }
      }
      at = indexOf(part, needle, at + 1);
    }
  }
  return found.sort((a, b) => a.id - b.id || a.offset - b.offset);
}

/**
 * The levels of a whole file: every Level id of the census that reads, from each of the file's partitions
 * (inflated member by member, as the grids are). A level's datum frame is taken first (rvtLevelFrames.ts),
 * then the record layouts above for an id no frame reads. Each id is kept once, the first that reads for it
 * (LittleHouse holds two copies of its Level 1, which agree). `levelIds` are the census's Level ids. Sorted
 * by elevation, then id.
 */
export function levelsOfPartitions(parts: Iterable<Uint8Array>, levelIds: ReadonlySet<number>): LevelRecord[] {
  const list = [...parts];
  const byId = new Map<number, LevelRecord>();
  for (const part of list) {
    for (const f of findLevelFrames(part, levelIds)) {
      if (!byId.has(f.id)) byId.set(f.id, { id: f.id, name: f.name, elevation_feet: f.elevation_feet, offset: f.offset, layout: "frame" });
    }
  }
  for (const part of list) {
    for (const rec of findLevelRecords(part, levelIds)) if (!byId.has(rec.id)) byId.set(rec.id, rec);
  }
  return [...byId.values()].sort((a, b) => a.elevation_feet - b.elevation_feet || a.id - b.id);
}

/** The part of the rvt-rs module the level read needs: its saved-parameter reader (the census). */
export interface LevelParameterReader {
  savedParameters(bytes: Uint8Array, ids: Float64Array, limits: unknown): string;
}

/** What a file's levels read as: the census's Level records and the levels their bodies give. */
export interface LevelFile {
  /** how many Level records the census finds (every id of the Level class, named or not) */
  records: number;
  /** the levels read, by elevation */
  levels: LevelRecord[];
}

/**
 * The levels of the Revit file `bytes`: the census's Level ids from the saved-parameter reader (over ids 0 to
 * maxId), then each partition inflated (readStreams is cfb.ts's readCompoundFile) and searched for them.
 * About the cost of the grids' census again plus the inflate, on a 7 MB project a second or so.
 */
export function levelsOfFile(
  rvt: LevelParameterReader,
  bytes: Uint8Array,
  readStreams: (bytes: Uint8Array) => Map<string, () => Uint8Array>,
  maxId = 3_000_000,
): LevelFile {
  const ids = new Float64Array(maxId + 1);
  for (let i = 0; i <= maxId; i++) ids[i] = i;
  const sp = JSON.parse(rvt.savedParameters(bytes, ids, null)) as { elements?: Record<string, { source_class?: string | null }[]> };
  const levelIds = new Set<number>();
  for (const [id, params] of Object.entries(sp.elements ?? {})) if (params[0]?.source_class === "Level") levelIds.add(Number(id));
  if (!levelIds.size) return { records: 0, levels: [] };
  const parts: Uint8Array[] = [];
  for (const [name, read] of readStreams(bytes)) if (/^Partitions\//.test(name)) parts.push(inflatePartition(read()).bytes);
  return { records: levelIds.size, levels: levelsOfPartitions(parts, levelIds) };
}

/** The first index of `needle` in `hay` at or after `from`, or -1. */
function indexOf(hay: Uint8Array, needle: Uint8Array, from: number): number {
  const first = needle[0];
  const last = hay.length - needle.length;
  for (let i = from; i <= last; i++) {
    if (hay[i] !== first) continue;
    let k = 1;
    while (k < needle.length && hay[i + k] === needle[k]) k++;
    if (k === needle.length) return i;
  }
  return -1;
}
