// Reads a Revit level's name and elevation from its datum frame in a model partition (Partitions/n,
// inflated), the first source of a level's elevation (rvtRecordLevels.ts's record layouts are the fallback).
// Found on Autodesk's rst_basic 2024 sample (2026-12-07), where four named levels with no layout A or B read
// have the same shape as a grid record (rvtRecordGrids.ts), only horizontal:
//   - the level's ElementId (a census Level id) stands a fixed distance before its name: 71 bytes on
//     2024 to 2027, 39 on 2019 (the distance is searched for, as the grids' is);
//   - a datum frame stands after the name, 440 to 456 bytes on (412 to 422 on 2019): the plane's X and
//     Y axes, two horizontal unit vectors at right angles (their z is 0), then the plane's origin, whose
//     z is the level's elevation in feet (the origin's third double, 8 bytes before the frame's X: frame - 8 + 24 - 24);
//   - a second copy of the nine doubles (the origin and both axes) sits 150 to 170 bytes after the first; on
//     2015 the copy of "02 - Floor" sits 258 bytes after it (its nine doubles equal, 2026-12-08), so the copy
//     may sit 250 to 265 bytes on.
// The elevations agree with the names where a name says a height ("FOUNDATION-2700" at -2700 mm) and with the
// elements placed on each level, as rvt-rs reads them on rst 2024: walls from -2700 mm (FOUNDATION-2700) and
// -1200 mm (Foundation), columns from -1200 mm and up to 2439 mm (Ref Beam system) and 6000 mm (Top of Parapet),
// slabs down to -550 mm (Level Lower), beams up to 9000 mm (Roof Level). On the 2022 LittleHouse project the
// frame gives Level 2 at 4000 mm, as rvt-rs's own storeys do. Level 2 of the rst samples reads 3000 mm here and
// 3100 mm at the offset rvtRecordLevels.ts's layouts read; the frame is taken (that file says why), and those
// layouts only for a level whose frame does not read (levelsOfPartitions).

// The module (rvt.wasm, ../rust: levels.rs's find_level_frames and read_level_frame, grids.rs's places_of) reads these
// when it is in use; the TypeScript below is the fallback and what the module is checked against (rvtFileWasm.check.ts).

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** How far after a census id the level's name may sit, in bytes (the id-to-name distance, searched). */
const NAME_AFTER_ID_MIN = 20;
const NAME_AFTER_ID_MAX = 150;
/** Where the datum frame's X axis sits after the name's first character, in bytes. */
const FRAME_MIN = 300;
const FRAME_MAX = 600;
/** The copy of the nine doubles (origin, X and Y) sits this many bytes after the first copy. */
const COPY_MIN_SHIFT = 150;
const COPY_MAX_SHIFT = 170;
/** The copy may also sit this far after the first (2015's "02 - Floor", 258 bytes). */
const COPY_LATE_MIN_SHIFT = 250;
const COPY_LATE_MAX_SHIFT = 265;
/** The shortest and longest names read (a counted UTF-16 string of printable ASCII, no angle brackets). */
const MIN_NAME_CHARACTERS = 3;
const MAX_NAME_CHARACTERS = 60;

/** One level read from its datum frame. Elevations are feet, as the record holds them. */
export interface LevelFrame {
  id: number;
  name: string;
  /** the elevation in feet: the frame origin's z */
  elevation_feet: number;
  /** where the name's first character is, in the partition's bytes */
  offset: number;
  /** the name's place minus the id's place, in bytes (the file's distance, see the header) */
  delta: number;
  /** where the frame's X axis is, in the partition's bytes */
  frame: number;
}

/** Whether a horizontal datum frame has its X axis at `q`: two unit vectors in plan at right angles. */
function horizontalFrameAt(dv: DataView, q: number): boolean {
  if (q < 24 || q + 48 > dv.byteLength) return false;
  const x = [0, 1, 2].map((k) => dv.getFloat64(q + 8 * k, true));
  const y = [0, 1, 2].map((k) => dv.getFloat64(q + 24 + 8 * k, true));
  if (!x.concat(y).every(Number.isFinite)) return false;
  return (
    Math.abs(Math.hypot(x[0], x[1], x[2]) - 1) < 1e-9 &&
    Math.abs(Math.hypot(y[0], y[1], y[2]) - 1) < 1e-9 &&
    Math.abs(x[0] * y[0] + x[1] * y[1] + x[2] * y[2]) < 1e-9 &&
    Math.abs(x[2]) < 1e-9 &&
    Math.abs(y[2]) < 1e-9
  );
}

/** Whether the nine doubles from 24 bytes before the frame (origin, X, Y) come again 150 to 170, or 250 to 265, bytes on. */
function copyAgrees(dv: DataView, q: number): boolean {
  const block = q - 24;
  for (const [min, max] of [[COPY_MIN_SHIFT, COPY_MAX_SHIFT], [COPY_LATE_MIN_SHIFT, COPY_LATE_MAX_SHIFT]]) {
    for (let shift = min; shift <= max; shift++) {
      const copy = block + shift;
      if (copy < 0 || copy + 72 > dv.byteLength) continue;
      let same = true;
      for (let i = 0; i < 9 && same; i++) same = dv.getFloat64(copy + 8 * i, true) === dv.getFloat64(block + 8 * i, true);
      if (same) return true;
    }
  }
  return false;
}

/** The counted ASCII name whose first character is at `p`, or null. */
function nameAt(dv: DataView, p: number): string | null {
  if (p < 4 || p + 2 > dv.byteLength) return null;
  const count = dv.getUint32(p - 4, true);
  if (count < MIN_NAME_CHARACTERS || count > MAX_NAME_CHARACTERS || p + 2 * count > dv.byteLength) return null;
  let name = "";
  for (let i = 0; i < count; i++) {
    const unit = dv.getUint16(p + 2 * i, true);
    if (unit < 0x20 || unit > 0x7e || unit === 0x3c || unit === 0x3e) return null;
    name += String.fromCharCode(unit);
  }
  return name;
}

/**
 * Every place each id sits in `part` as a little-endian 32-bit number, in ascending order, found in one pass over
 * the bytes (a byte is only read as an id when it is the low byte of one of them). Overlapping matches count, as
 * a search for each id's four bytes would find them. Searching for each id in turn scans the whole partition once
 * per id: on the Core Interior (185 MB of partitions, 74 Level ids) that was 12 s per pass.
 */
export function placesOf(part: Uint8Array, ids: ReadonlySet<number>): Map<number, number[]> {
  // not routed: the module (probe op 20) is slower on a 69 MB partition (1294 ms against 923 ms), so this is the TypeScript
  return placesOfTs(part, ids);
}

/** placesOf in TypeScript (the module's fallback, and what it is checked against). */
export function placesOfTs(part: Uint8Array, ids: ReadonlySet<number>): Map<number, number[]> {
  const places = new Map<number, number[]>();
  if (!ids.size || part.length < 4) return places;
  const dv = new DataView(part.buffer, part.byteOffset, part.byteLength);
  const low = new Uint8Array(256);
  for (const id of ids) low[id & 0xff] = 1;
  const last = part.length - 4;
  for (let i = 0; i <= last; i++) {
    if (!low[part[i]]) continue;
    const v = dv.getUint32(i, true);
    if (!ids.has(v)) continue;
    const at = places.get(v);
    if (at) at.push(i);
    else places.set(v, [i]);
  }
  return places;
}

/**
 * The level read from the name at `nameStart` in `part` by its datum frame, or null. The frame must follow the
 * name (300 to 600 bytes on) with its copy 150 to 170 (or 250 to 265) bytes after it. Nothing checks the id here: the caller
 * finds the name from a census id (findLevelFrames).
 */
export function readLevelFrame(part: Uint8Array, nameStart: number): { name: string; elevation_feet: number; frame: number } | null {
  // not routed: a per-element helper, probe op 25 only
  return readLevelFrameTs(part, nameStart);
}

/** readLevelFrame in TypeScript (the module's fallback, and what it is checked against). */
export function readLevelFrameTs(part: Uint8Array, nameStart: number): { name: string; elevation_feet: number; frame: number } | null {
  const dv = new DataView(part.buffer, part.byteOffset, part.byteLength);
  const name = nameAt(dv, nameStart);
  if (name === null) return null;
  for (let f = FRAME_MIN; f <= FRAME_MAX; f++) {
    const q = nameStart + f;
    if (horizontalFrameAt(dv, q) && copyAgrees(dv, q)) {
      const elevation_feet = dv.getFloat64(q - 8, true);
      if (!Number.isFinite(elevation_feet) || Math.abs(elevation_feet) > 100_000) return null;
      return { name, elevation_feet, frame: q };
    }
  }
  return null;
}

/**
 * Every level in `part` found from the census ids: each id's bytes are searched for, and a name a distance after
 * it (20 to 150 bytes) with a datum frame that reads is a candidate. The file's distance is the one most ids give
 * (ties, the nearer one); each id keeps its first candidate at that distance. Sorted by elevation, then id.
 */
export function findLevelFrames(part: Uint8Array, ids: ReadonlySet<number>, places?: Map<number, number[]>): LevelFrame[] {
  // the module searches the partition for the ids itself, so it is used only when no search is handed in
  if (places === undefined) {
    const out = wasm.call(21, [part, [...ids]]);
    if (out !== NO_WASM) return out as LevelFrame[];
  }
  return findLevelFramesTs(part, ids, places);
}

/** findLevelFrames in TypeScript (the module's fallback, and what it is checked against). `places` is placesOf(part, ids). */
export function findLevelFramesTs(part: Uint8Array, ids: ReadonlySet<number>, places: Map<number, number[]> = placesOfTs(part, ids)): LevelFrame[] {
  const candidates: LevelFrame[] = [];
  for (const id of ids) {
    for (const at of places.get(id) ?? []) {
      for (let delta = NAME_AFTER_ID_MIN; delta <= NAME_AFTER_ID_MAX; delta++) {
        const r = readLevelFrameTs(part, at + delta);
        if (r) candidates.push({ id, name: r.name, elevation_feet: r.elevation_feet, offset: at + delta, delta, frame: r.frame });
      }
    }
  }
  const idsByDelta = new Map<number, Set<number>>();
  for (const c of candidates) (idsByDelta.get(c.delta) ?? idsByDelta.set(c.delta, new Set()).get(c.delta)!).add(c.id);
  const best = [...idsByDelta.entries()].sort((a, b) => b[1].size - a[1].size || a[0] - b[0])[0];
  if (!best) return [];
  const byId = new Map<number, LevelFrame>();
  for (const c of candidates) if (c.delta === best[0] && !byId.has(c.id)) byId.set(c.id, c);
  return [...byId.values()].sort((a, b) => a.elevation_feet - b.elevation_feet || a.id - b.id);
}
