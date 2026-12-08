// Checks the Revit levels read from their datum frames (rvtLevelFrames.ts). Run from web/:
//   npx tsx src/import/rvtLevelFrames.check.ts
// Without a file: a level record built here in the 2024 shape (its census id 71 bytes before its name, a
// horizontal datum frame 440 bytes after the name with the origin's z at -2700 mm, and the copy 153 bytes on)
// is read back with its name and elevation; the same bytes with a vertical frame (a grid's), with no copy, with
// a two-character name, or with the id left out of the census are not read; a record with the id 39 bytes before
// its name (the 2019 distance) is read too.
// With RVT_SAMPLES set to a flat folder of Revit projects, the levels each file gives are printed and checked
// against the table below: the names and elevations the frames give on the Autodesk samples. These are the
// levels the import takes (levelsOfPartitions in rvtRecordLevels.ts), where rvt-rs gives no storeys.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as rvt from "../../vendor/rvt-rs/rvt.js";
import { readCompoundFile } from "@rodeo.build/codecs";
import { inflatePartition } from "@rodeo.build/rvt/rvtRecordGrids";
import { findLevelFrames, placesOf, readLevelFrame, type LevelFrame } from "@rodeo.build/rvt/rvtLevelFrames";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

rvt.initSync({ module: readFileSync(new URL("../../vendor/rvt-rs/rvt_bg.wasm", import.meta.url)) });

const FEET = 304.8;
const FOUNDATION_2700 = 1351691;

/**
 * A level record in the 2024 shape: the id 71 bytes before the name, the name's count 4 bytes before it, the
 * frame 440 bytes after the name (origin, then X and Y: X = (0, -1, 0), Y = (1, 0, 0), origin z = -2700 mm), and
 * the copy of its nine doubles 153 bytes after the first. `vertical` puts Y = (0, 0, 1) as a grid's frame has.
 */
function levelBytes(name: string, id: number, idGap: number, opts: { vertical?: boolean; noCopy?: boolean; copyGap?: number } = {}): Uint8Array {
  const out = new Uint8Array(1200);
  const dv = new DataView(out.buffer);
  const n = 200;
  dv.setUint32(n - 4, name.length, true);
  for (let i = 0; i < name.length; i++) dv.setUint16(n + 2 * i, name.charCodeAt(i), true);
  dv.setUint32(n - idGap, id, true);
  const frame = n + 440;
  const block = [-16.5, 13.25, -8.858267717];
  // a vertical frame is tilted in plan (X = (0.6, -0.8, 0)) so that no shifted pair of its doubles is a
  // horizontal unit frame; with axis-aligned X the doubles of a vertical frame alias into one (a shift of one double)
  const x = opts.vertical ? [0.6, -0.8, 0] : [0, -1, 0];
  const y = opts.vertical ? [0, 0, 1] : [1, 0, 0];
  const write = (at: number): void => {
    block.forEach((v, i) => dv.setFloat64(at - 24 + 8 * i, v, true));
    x.forEach((v, i) => dv.setFloat64(at + 8 * i, v, true));
    y.forEach((v, i) => dv.setFloat64(at + 24 + 8 * i, v, true));
  };
  write(frame);
  if (!opts.noCopy) write(frame + (opts.copyGap ?? 153));
  return out;
}

const census = new Set([FOUNDATION_2700, 311]);
const built = findLevelFrames(levelBytes("FOUNDATION-2700", FOUNDATION_2700, 71), census);
check(built.length === 1 && built[0].name === "FOUNDATION-2700" && built[0].delta === 71, `a level in the 2024 shape reads back its name and id distance (${built.map((r) => r.name + " " + r.delta).join(", ")})`);
if (built.length === 1) check(Math.abs(built[0].elevation_feet * FEET + 2700) < 1e-6, `its elevation is the frame origin's z, -2700 mm (${(built[0].elevation_feet * FEET).toFixed(3)} mm)`);
const at39 = findLevelFrames(levelBytes("Level 1", 311, 39), census);
check(at39.length === 1 && at39[0].name === "Level 1" && at39[0].delta === 39, "a level whose id is 39 bytes before its name (the 2019 distance) is read");
check(findLevelFrames(levelBytes("FOUNDATION-2700", FOUNDATION_2700, 71, { vertical: true }), census).length === 0, "a vertical frame (a grid's Y axis) is not a level's datum");
check(findLevelFrames(levelBytes("FOUNDATION-2700", FOUNDATION_2700, 71, { noCopy: true }), census).length === 0, "a frame with no copy 150 to 170 bytes on is not read");
const late = findLevelFrames(levelBytes("Floor 2", FOUNDATION_2700, 71, { copyGap: 258 }), census);
check(late.length === 1 && late[0].name === "Floor 2" && Math.abs(late[0].elevation_feet * FEET + 2700) < 1e-6, "a frame whose copy sits 258 bytes on (2015’s 02 - Floor) is read, as the 2015 sample has it");
check(findLevelFrames(levelBytes("FOUNDATION-2700", FOUNDATION_2700, 71, { copyGap: 300 }), census).length === 0, "a copy 300 bytes on is not a copy: the frame is not read");
check(findLevelFrames(levelBytes("FOUNDATION-2700", FOUNDATION_2700, 71), new Set([311])).length === 0, "a record whose id is not a census Level id is left out");
check(findLevelFrames(levelBytes("L2", FOUNDATION_2700, 71), census).length === 0, "a name of two characters is not read");
check(readLevelFrame(new Uint8Array(64), 4) === null, "a buffer too short for a frame gives none");

// placesOf finds each id's places in one pass; a search for each id's four bytes, one at a time, must give the same
// places, overlapping ones included (an id 0x01010101 sits at 0, 1, 2 and 3 of five 01 bytes)
{
  const hay = new Uint8Array(4096);
  let seed = 7;
  for (let i = 0; i < hay.length; i++) { seed = (seed * 1103515245 + 12345) >>> 0; hay[i] = (seed >>> 16) & 0x07; }
  const planted = [0x01010101, 0x00000003, 0x07070707];
  for (const at of [10, 11, 12, 13, 14, 1000, 1001, 4000]) new DataView(hay.buffer).setUint32(at, 0x01010101, true);
  new DataView(hay.buffer).setUint32(2000, 3, true);
  new DataView(hay.buffer).setUint32(2100, 0x07070707, true);
  const ids = new Set<number>(planted);
  const naive = new Map<number, number[]>();
  for (const id of ids) {
    const needle = new Uint8Array(4);
    new DataView(needle.buffer).setUint32(0, id, true);
    const at: number[] = [];
    for (let i = 0; i + 4 <= hay.length; i++) if (needle.every((b, k) => hay[i + k] === b)) at.push(i);
    if (at.length) naive.set(id, at);
  }
  const fast = placesOf(hay, ids);
  const same = fast.size === naive.size && [...naive].every(([id, at]) => JSON.stringify(fast.get(id)) === JSON.stringify(at));
  check(same, `placesOf finds every id's places as a search for each does (${[...naive].map(([, at]) => at.length).join(", ")} places, overlaps included)`);
  check((fast.get(0x01010101) ?? []).slice(0, 5).join(",") === "10,11,12,13,14", "overlapping matches are each kept");
  check(placesOf(new Uint8Array(3), ids).size === 0, "a partition shorter than an id gives no places");
}

// ---- Revit's own projects ----------------------------------------------------------------------------

/** The levels each sample must give (id -> name and elevation in mm), as read on 2026-12-07: exactly these. */
const EXPECT: Record<string, Record<number, [string, number]>> = {
  "2016-rst_basic_2016.rvt": { 311: ["Level 1", 0], 245423: ["Level 2", 3000], 1300863: ["Ref Beam system", 2439], 1351691: ["FOUNDATION-2700", -2700] },
  "2019-rst_basic_2019.rvt": {
    311: ["Level 1", 0], 245423: ["Level 2", 3000], 196629: ["Top of Parapet", 6000], 417275: ["Roof Level", 9000],
    515270: ["Level Lower", -550], 1300863: ["Ref Beam system", 2439], 1351691: ["FOUNDATION-2700", -2700],
  },
  "2024-rst_basic_2024.rvt": {
    311: ["Level 1", 0], 245423: ["Level 2", 3000], 196629: ["Top of Parapet", 6000], 417275: ["Roof Level", 9000],
    511122: ["Foundation", -1200], 515270: ["Level Lower", -550], 1300863: ["Ref Beam system", 2439], 1351691: ["FOUNDATION-2700", -2700],
  },
  "2025-rst_basic_2025.rvt": { 311: ["Level 1", 0], 245423: ["Level 2", 3000], 196629: ["Top of Parapet", 6000], 515270: ["Level Lower", -550] },
  "2026-rst_basic_2026.rvt": { 311: ["Level 1", 0] },
  "2027-rst_basic_2027.rvt": { 311: ["Level 1", 0], 515270: ["Level Lower", -550], 1351691: ["FOUNDATION-2700", -2700] },
  "2022-LittleHouse.rvt": { 13071: ["Level 1", 0], 15913: ["Level 2", 4000] },
  "2022-ModelCreation.rvt": { 311: ["Level 1", 0], 3388: ["Ground floor", 0], 694: ["Level 2", 4000] },
};
/** rst 2015 has 41 Level ids, most of them "Level 1" records at zero; these four are the named ones (2026-12-08). */
const EXPECT_2015: Record<number, [string, number]> = { 118973: ["01 - Entry Level", 0], 118974: ["02 - Floor", 3800], 118975: ["03 - Floor", 7600], 118976: ["Roof", 11400] };
const EXPECT_2015_COUNT = 33;

const samples = process.env.RVT_SAMPLES;
if (samples) {
  for (const name of [...Object.keys(EXPECT), "2015-rst_basic_2015.rvt"]) {
    try {
      const bytes = new Uint8Array(readFileSync(join(samples, name)));
      const cfb = readCompoundFile(bytes);
      const sp = JSON.parse(rvt.savedParameters(bytes, Float64Array.from({ length: 3_000_001 }, (_, i) => i), null)) as {
        elements?: Record<string, { source_class?: string | null }[]>;
      };
      const levelIds = new Set<number>();
      for (const [id, params] of Object.entries(sp.elements ?? {})) if (params[0]?.source_class === "Level") levelIds.add(Number(id));
      const found: LevelFrame[] = [];
      for (const [p, read] of cfb) if (/^Partitions\//.test(p)) found.push(...findLevelFrames(inflatePartition(read()).bytes, levelIds));
      const got = new Map(found.map((r) => [r.id, r]));
      console.log(`     ${name}: ${levelIds.size} Level ids; read ${found.length}: ${found.map((r) => `${r.name} (${r.id}) ${(r.elevation_feet * FEET).toFixed(1)} mm`).join("; ")}`);
      if (name.startsWith("2015")) {
        // 2015 has many "Level 1" records at zero; only its four named levels and the count are pinned here
        const ok = found.length === EXPECT_2015_COUNT && Object.entries(EXPECT_2015).every(([id, [nm, mm]]) => {
          const r = got.get(Number(id));
          return r !== undefined && r.name === nm && Math.abs(r.elevation_feet * FEET - mm) < 0.01;
        });
        check(ok, `${name}: ${EXPECT_2015_COUNT} levels read by frame, its four named levels with their names and elevations (02 - Floor from a copy 258 bytes on)`);
        continue;
      }
      const want = EXPECT[name];
      const ok = Object.keys(want).length === found.length && Object.entries(want).every(([id, [nm, mm]]) => {
        const r = got.get(Number(id));
        return r !== undefined && r.name === nm && Math.abs(r.elevation_feet * FEET - mm) < 0.01;
      });
      check(ok, `${name}: exactly the levels in the table, with their names and elevations`);
    } catch (err) {
      check(false, `${name}: level frames (${err instanceof Error ? err.message : String(err)})`);
    }
  }
}

console.log(failures ? `\n${failures} failed` : "\nall ok");
if (failures) process.exit(1);
