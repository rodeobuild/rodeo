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
//   - layout C, the 2016 and 2017 rst samples (2026-12-08): the name comes first, the census id 150 to 170 bytes
//     after it (158 for Roof Level, 166 for Top of Parapet, 168 for Ref Beam system), and the elevation double
//     247 bytes before the name. On rst 2017 it gives the same heights as the datum frame for the four levels
//     both read (Top of Parapet 6000 mm, Roof Level 9000 mm, Foundation -1200 mm, FOUNDATION-2700 -2700 mm) and
//     Ref Beam system 2439 mm, which no frame reads there. Only a nonzero double that is a whole number of
//     millimetres is read: a zero at that place is some other field.
// The double is not the elevation after all, or not always: Level 2's datum frame (rvtLevelFrames.ts) puts
// it at 3000 mm, and so does the layout-B record itself, whose doubles at +288 and +304 read 300 and 600 mm
// on Level 1 and 3300 and 3600 mm on Level 2; the beams bound to Level 2 top out at 2900 mm and its columns
// start there. So levelsOfPartitions takes a level's datum frame first, then layout C, then the layouts A and B,
// each only for a level the earlier ones do not read.
// A view named after a level (a plan "Level 2") has its name near the level's id too, but 97 and 39 bytes
// before it, not 68 or 152 after it, so it is not read as a level.
//
// The names are ASCII here; a name with other characters is refused rather than read wrong. The reader
// takes the ids of the Level records from the census (rvtRecords.ts) and only accepts a record whose id at
// one of the layouts' offsets is one of them, so a stray "Level" string in another record is left out.
// Not read: the 2015 sample's four "- AM" levels (their id sits 138 bytes past the name's end, and their
// elevations at no one offset), and the levels on 2024 to 2027 whose name follows their id (see
// docs/formats/rvt.md). rvt-rs's own storeys are used wherever it gives them (2014 and 2015).

import { findLevelFrames, placesOf } from "./rvtLevelFrames.ts";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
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
/** Layout C: where the census id stands after the name, in bytes (150 to 170 on rst 2016 and 2017). */
const ID_AFTER_NAME_MIN = 150;
const ID_AFTER_NAME_MAX = 170;
/** Layout C: where the elevation double stands before the name, in bytes. */
const ELEVATION_BEFORE_NAME = 247;

/** One level read from its record body. */
export interface LevelRecord {
  /** the level's ElementId, as the record holds it */
  id: number;
  name: string;
  /** the elevation in feet, as the record holds it (internal units) */
  elevation_feet: number;
  /** where the name's first character is, in the partition's bytes */
  offset: number;
  /** which of LEVEL_LAYOUTS the record reads in, "C" for the name-first layout, or "frame" for a level read from its datum frame */
  layout: "B" | "A" | "C" | "frame";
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
export function findLevelRecords(part: Uint8Array, ids: ReadonlySet<number>, places: Map<number, number[]> = placesOf(part, ids)): LevelRecord[] {
  const found: LevelRecord[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    for (const at of places.get(id) ?? []) {
      for (const layout of LEVEL_LAYOUTS) {
        const nameStart = at - layout.id;
        const rec = readLevelRecord(part, nameStart, ids);
        if (rec && rec.id === id && rec.layout === layout.name && !seen.has(`${rec.offset}`)) {
          seen.add(`${rec.offset}`);
          found.push(rec);
        }
      }
    }
  }
  return found.sort((a, b) => a.id - b.id || a.offset - b.offset);
}

/**
 * Layout C's levels in one partition: a counted name with a census Level id 150 to 170 bytes after it, and a
 * nonzero whole-millimetre double 247 bytes before the name (see the header). Each id is kept once, the first
 * place it reads at. Sorted by id, then by offset.
 */
export function findLevelsNamedBefore(part: Uint8Array, ids: ReadonlySet<number>, places: Map<number, number[]> = placesOf(part, ids)): LevelRecord[] {
  const view = new DataView(part.buffer, part.byteOffset, part.byteLength);
  const found = new Map<number, LevelRecord>();
  for (const id of [...ids].sort((a, b) => a - b)) {
    for (const at of places.get(id) ?? []) {
      for (let after = ID_AFTER_NAME_MIN; after <= ID_AFTER_NAME_MAX && !found.has(id); after++) {
        const nameStart = at - after;
        if (nameStart < 4 + ELEVATION_BEFORE_NAME) continue;
        const count = view.getUint32(nameStart - 4, true);
        if (count < MIN_NAME_CHARACTERS || count > MAX_NAME_CHARACTERS || nameStart + 2 * count > part.byteLength) continue;
        let name = "";
        let ascii = true;
        for (let i = 0; i < count && ascii; i++) {
          const unit = view.getUint16(nameStart + 2 * i, true);
          if (unit < 0x20 || unit > 0x7e || unit === 0x3c || unit === 0x3e) ascii = false;
          else name += String.fromCharCode(unit);
        }
        if (!ascii) continue;
        const elevation_feet = view.getFloat64(nameStart - ELEVATION_BEFORE_NAME, true);
        if (!Number.isFinite(elevation_feet) || Math.abs(elevation_feet) > MAX_ELEVATION_FEET) continue;
        // a level at zero is not read here (a tiny double near zero is a field, not an elevation): at least 1 mm
        const mm = elevation_feet * 304.8;
        if (Math.abs(mm) < 1 || Math.abs(mm - Math.round(mm)) > 1e-3) continue;
        found.set(id, { id, name, elevation_feet, offset: nameStart, layout: "C" });
      }
    }
  }
  return [...found.values()].sort((a, b) => a.id - b.id || a.offset - b.offset);
}

/**
 * The levels of a whole file: every Level id of the census that reads, from each of the file's partitions
 * (inflated member by member, as the grids are). A level's datum frame is taken first (rvtLevelFrames.ts),
 * then layout C, then the record layouts above, each for an id the earlier ones do not read. Each id is kept
 * once, the first that reads for it (LittleHouse holds two copies of its Level 1, which agree). `levelIds` are
 * the census's Level ids. Sorted by elevation, then id.
 */
export function levelsOfPartitions(parts: Iterable<Uint8Array>, levelIds: ReadonlySet<number>): LevelRecord[] {
  const out = wasm.call(4, [[...parts], [...levelIds]]);
  return out === NO_WASM ? levelsOfPartitionsTs(parts, levelIds) : (out as LevelRecord[]);
}

/** levelsOfPartitions in TypeScript (the module's fallback, and what it is checked against). */
export function levelsOfPartitionsTs(parts: Iterable<Uint8Array>, levelIds: ReadonlySet<number>): LevelRecord[] {
  const list = [...parts];
  // each partition is searched for the ids once, and every reader uses that search
  const places = list.map((part) => placesOf(part, levelIds));
  const byId = new Map<number, LevelRecord>();
  list.forEach((part, k) => {
    for (const f of findLevelFrames(part, levelIds, places[k])) {
      if (!byId.has(f.id)) byId.set(f.id, { id: f.id, name: f.name, elevation_feet: f.elevation_feet, offset: f.offset, layout: "frame" });
    }
  });
  list.forEach((part, k) => {
    for (const rec of findLevelsNamedBefore(part, levelIds, places[k])) if (!byId.has(rec.id)) byId.set(rec.id, rec);
  });
  list.forEach((part, k) => {
    for (const rec of findLevelRecords(part, levelIds, places[k])) if (!byId.has(rec.id)) byId.set(rec.id, rec);
  });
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
