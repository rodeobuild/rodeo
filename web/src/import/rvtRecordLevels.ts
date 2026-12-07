// Reads a Revit level's name and elevation from its record body in a model partition (Partitions/n,
// inflated). The record is laid out as follows, from the first character of the name (measured on
// Autodesk's rst_basic 2024 sample, Level 1 and Level 2):
//   - the name is a counted UTF-16 string: a u32 character count 4 bytes before the first character;
//   - the level's own ElementId is a u32 68 bytes after the first character;
//   - its elevation is a little-endian double, in feet, 132 bytes after the first character (Level 1 is
//     0; Level 2 is 10.170604 ft, 3100 mm, consistent with rst 2024's UB columns starting 200 mm below it,
//     at 9.514436 ft).
// The same offsets hold for Level 1 on rst 2025, 2026 and 2027. The 2016 to 2023 samples and the 2015
// sample lay out their level records differently, so this finds none there (see docs/formats/rvt.md).
//
// The names are ASCII here; a name with other characters is refused rather than read wrong. The
// reader takes the ids of the Level records from the census (rvtRecords.ts) and only accepts a record
// whose id at the right offset is one of them, so a stray "Level" string in another record is left out.

/** Where a level's own ElementId sits, in bytes, from the first character of its name. */
export const LEVEL_ID_OFFSET = 68;
/** Where a level's elevation, in feet, sits, in bytes, from the first character of its name. */
export const LEVEL_ELEVATION_OFFSET = 132;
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
}

/**
 * The level record whose name starts at `nameStart` in `part`, or null when the bytes there are not one.
 * `ids` are the Level records' ElementIds from the census; the record's own id must be one of them.
 * Throws nothing: a short buffer or a name that is not ASCII is null, so a bad partition is skipped.
 */
export function readLevelRecord(part: Uint8Array, nameStart: number, ids: ReadonlySet<number>): LevelRecord | null {
  const view = new DataView(part.buffer, part.byteOffset, part.byteLength);
  if (nameStart < 4 || nameStart + LEVEL_ELEVATION_OFFSET + 8 > part.byteLength) return null;
  const count = view.getUint32(nameStart - 4, true);
  if (count < MIN_NAME_CHARACTERS || count > MAX_NAME_CHARACTERS) return null;
  let name = "";
  for (let i = 0; i < count; i++) {
    const unit = view.getUint16(nameStart + 2 * i, true);
    if (unit < 0x20 || unit > 0x7e) return null;
    name += String.fromCharCode(unit);
  }
  const id = view.getUint32(nameStart + LEVEL_ID_OFFSET, true);
  if (!ids.has(id)) return null;
  const elevation_feet = view.getFloat64(nameStart + LEVEL_ELEVATION_OFFSET, true);
  if (!Number.isFinite(elevation_feet) || Math.abs(elevation_feet) > MAX_ELEVATION_FEET) return null;
  return { id, name, elevation_feet, offset: nameStart };
}

/**
 * Every level record in `part` whose id is one of `ids`, found from each id's bytes: the id is searched
 * for, and the name is read from the bytes LEVEL_ID_OFFSET before it. An id can match more than once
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
      const nameStart = at - LEVEL_ID_OFFSET;
      const rec = readLevelRecord(part, nameStart, ids);
      if (rec && rec.id === id && !seen.has(`${rec.offset}`)) {
        seen.add(`${rec.offset}`);
        found.push(rec);
      }
      at = indexOf(part, needle, at + 1);
    }
  }
  return found.sort((a, b) => a.id - b.id || a.offset - b.offset);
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
