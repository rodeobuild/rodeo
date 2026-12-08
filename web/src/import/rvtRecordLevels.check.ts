// Checks the Revit level records read from their bodies in the model partition. Run from web/:
//   npx tsx src/import/rvtRecordLevels.check.ts
// Without a file: a layout-B record built in the check (its name, its id 68 bytes on and its elevation 132
// bytes on, as measured on rst 2024) is read back; a layout-A record (id 152 bytes on, elevation 60 bytes
// on, as measured on rst 2016 to 2023) is read back too; a record whose id is not a census id is left out;
// a name with a character outside ASCII, or with angle brackets, is refused; a short buffer is refused;
// a partition holding both layouts gives both levels, each id once.
// With RVT_SAMPLES set to a flat folder of Revit projects (the names as rvtRecords.check.ts takes them,
// "2024-rst_basic_2024.rvt"), each file's partitions are inflated (gzip members sharing the previous 32 KiB
// as their dictionary, as Partitions/n is written; a few members do not inflate and are counted) and the
// census's Level ids are searched for. Level 1 (id 311) reads as "Level 1" at 0 ft on every rst 2016 to 2027
// file that reads it; Level 2 (id 245423) as "Level 2" at 3100 mm (10.170604 ft) on rst 2016 to 2024 (and
// 2022): that is the layouts' double, while Level 2's datum frame gives 3000 mm and the import takes the frame
// (rvtLevelFrames.ts). Level 1 is not read on rst 2019 and Level 2 not on rst 2025 to 2027 (their records are not in the
// layouts yet; docs/formats/rvt.md), so those rows check only what is read.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import * as rvt from "../../vendor/rvt-rs/rvt.js";
import { readCompoundFile } from "@rodeo.build/codecs";
import { findLevelRecords, findLevelsNamedBefore, LEVEL_ELEVATION_OFFSET, LEVEL_ELEVATION_OFFSET_A, LEVEL_ID_OFFSET, LEVEL_ID_OFFSET_A, levelsOfPartitions, readLevelRecord, type LevelRecord } from "@rodeo.build/rvt/rvtRecordLevels";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

rvt.initSync({ module: readFileSync(new URL("../../vendor/rvt-rs/rvt_bg.wasm", import.meta.url)) });

// ---- a level record built here ----------------------------------------------------------------------

/** Bytes of a level record: the count, the name, then zeros with the id and the elevation where they belong. */
function levelBytes(name: string, id: number, elevation: number): Uint8Array {
  // the name's first character is at 4, after its count
  const out = new Uint8Array(4 + LEVEL_ELEVATION_OFFSET + 8 + 16);
  const view = new DataView(out.buffer);
  view.setUint32(0, name.length, true);
  for (let i = 0; i < name.length; i++) view.setUint16(4 + 2 * i, name.charCodeAt(i), true);
  view.setUint32(4 + LEVEL_ID_OFFSET, id, true);
  view.setFloat64(4 + LEVEL_ELEVATION_OFFSET, elevation, true);
  return out;
}

const built = levelBytes("Level 2", 245423, 10.170603674540683);
const built4 = 4;
const ids = new Set([245423, 311]);
const read = readLevelRecord(built, built4, ids);
check(read !== null && read.name === "Level 2" && read.id === 245423, "a built level record reads back its name and id");
check(read !== null && Math.abs(read.elevation_feet * 304.8 - 3100) < 1e-6, `its elevation is 3100 mm (${read?.elevation_feet} ft)`);
check(readLevelRecord(built, built4, new Set([311])) === null, "a record whose id is not a census Level id is left out");
const nonAscii = levelBytes("Level 2", 245423, 0);
new DataView(nonAscii.buffer).setUint16(4, 0x00e9, true);
check(readLevelRecord(nonAscii, built4, ids) === null, "a name with a character outside ASCII is refused, not misread");
check(readLevelRecord(new Uint8Array(8), 4, ids) === null, "a buffer too short for the record is refused");
check(readLevelRecord(levelBytes("H", 245423, 0), 4, ids) === null, "a one-character name is not read (stray bytes match ids too)");
check(readLevelRecord(levelBytes("<default tray>", 245423, 0), 4, ids) === null, "a name in angle brackets is Revit's own mark, not a level");

// layout A: the elevation 60 bytes on and the id 152 bytes on (rst 2016 to 2023)
function levelBytesA(name: string, id: number, elevation: number): Uint8Array {
  const out = new Uint8Array(4 + LEVEL_ID_OFFSET_A + 8);
  const view = new DataView(out.buffer);
  view.setUint32(0, name.length, true);
  for (let i = 0; i < name.length; i++) view.setUint16(4 + 2 * i, name.charCodeAt(i), true);
  view.setFloat64(4 + LEVEL_ELEVATION_OFFSET_A, elevation, true);
  view.setUint32(4 + LEVEL_ID_OFFSET_A, id, true);
  return out;
}
const readA = readLevelRecord(levelBytesA("Level 2", 245423, 10.170603674540683), 4, ids);
check(readA !== null && readA.layout === "A" && readA.name === "Level 2" && readA.id === 245423, "a layout-A record reads back its name and id (id 152 bytes on)");
check(readA !== null && Math.abs(readA.elevation_feet * 304.8 - 3100) < 1e-6, "its elevation (60 bytes on) is 3100 mm");
check(readLevelRecord(levelBytesA("Level 2", 245423, 0), 4, new Set([311])) === null, "a layout-A record whose id is not a census id is left out");
check(readLevelRecord(levelBytes("Level 2", 245423, 1e30), 4, ids) === null, "an elevation of 1e30 ft is a stray double, not read");

const found = findLevelRecords(built, new Set([245423]));
check(found.length === 1 && found[0].name === "Level 2" && found[0].offset === built4 && found[0].layout === "B", `the search finds the record in a partition holding it (${found.length} found)`);
// one partition with a layout-A and a layout-B level: each is read once, A and B both
const both = new Uint8Array(400);
both.set(levelBytesA("Level 1", 311, 0).subarray(0, 4 + LEVEL_ID_OFFSET_A + 4), 0);
both.set(levelBytes("Level 2", 245423, 10.170603674540683), 200);
const twoLayouts = levelsOfPartitions([both], new Set([311, 245423]));
check(twoLayouts.length === 2 && twoLayouts[0].id === 311 && twoLayouts[0].layout === "A" && twoLayouts[1].id === 245423 && twoLayouts[1].layout === "B", `a partition holding both layouts gives both levels once (${twoLayouts.map((r) => r.name + ":" + r.layout).join(", ")})`);

// layout C: the name first, the census id 166 bytes after it, and the elevation double 247 bytes before it
function levelBytesC(name: string, id: number, elevationFeet: number, idAfter = 166): Uint8Array {
  const out = new Uint8Array(480);
  const view = new DataView(out.buffer);
  const at = 260;
  view.setUint32(at - 4, name.length, true);
  for (let i = 0; i < name.length; i++) view.setUint16(at + 2 * i, name.charCodeAt(i), true);
  view.setUint32(at + idAfter, id, true);
  view.setFloat64(at - 247, elevationFeet, true);
  return out;
}
const SIX_THOUSAND_MM = 6000 / 304.8;
const c = findLevelsNamedBefore(levelBytesC("Top of Parapet", 196629, SIX_THOUSAND_MM), new Set([196629]));
check(c.length === 1 && c[0].layout === "C" && c[0].name === "Top of Parapet" && c[0].offset === 260 && Math.abs(c[0].elevation_feet * 304.8 - 6000) < 1e-6, `layout C reads a name before its id, 166 bytes on, with the elevation 247 bytes before it (${c.map((r) => r.name + " " + r.layout).join(", ")})`);
check(findLevelsNamedBefore(levelBytesC("Top of Parapet", 196629, SIX_THOUSAND_MM, 150), new Set([196629])).length === 1, "layout C: the id 150 bytes after the name is read");
check(findLevelsNamedBefore(levelBytesC("Top of Parapet", 196629, SIX_THOUSAND_MM, 170), new Set([196629])).length === 1, "layout C: the id 170 bytes after the name is read");
check(findLevelsNamedBefore(levelBytesC("Top of Parapet", 196629, SIX_THOUSAND_MM, 149), new Set([196629])).length === 0, "layout C: an id 149 bytes after the name is not this layout");
check(findLevelsNamedBefore(levelBytesC("Top of Parapet", 196629, SIX_THOUSAND_MM, 171), new Set([196629])).length === 0, "layout C: an id 171 bytes after the name is not this layout");
check(findLevelsNamedBefore(levelBytesC("Top of Parapet", 196629, SIX_THOUSAND_MM), new Set([311])).length === 0, "layout C: a record whose id is not a census Level id is left out");
check(findLevelsNamedBefore(levelBytesC("Foundation", 511122, 0), new Set([511122])).length === 0, "layout C: an elevation of zero is not read (on rst 2016 it is another field)");
check(findLevelsNamedBefore(levelBytesC("Level 2", 245423, 3000.5 / 304.8), new Set([245423])).length === 0, "layout C: an elevation that is not a whole number of mm is not read");
check(findLevelsNamedBefore(levelBytesC("Level 2", 245423, 1e-12), new Set([245423])).length === 0, "layout C: a tiny double near zero is not read");
const cAlone = levelsOfPartitions([levelBytesC("Ref Beam system", 1300863, 2439 / 304.8, 168)], new Set([1300863]));
check(cAlone.length === 1 && cAlone[0].layout === "C" && Math.abs(cAlone[0].elevation_feet * 304.8 - 2439) < 1e-6, `levelsOfPartitions takes a layout-C level no frame reads (${cAlone.map((r) => r.name + " " + r.layout).join(", ")})`);

// ---- inflating a Partitions stream ------------------------------------------------------------------

/**
 * The inflated members of a Partitions stream. Each member is a gzip member (1F 8B 08) whose deflate
 * data may refer back to the output before it, so each is inflated with the previous 32 KiB as its
 * dictionary. A member that does not inflate is counted and skipped.
 */
function inflatePartition(stream: Uint8Array): { bytes: Uint8Array; members: number; failed: number } {
  const starts: number[] = [];
  for (let i = 0; i + 2 < stream.length; i++) if (stream[i] === 0x1f && stream[i + 1] === 0x8b && stream[i + 2] === 0x08) starts.push(i);
  const pieces: Buffer[] = [];
  let window = Buffer.alloc(0);
  let failed = 0;
  starts.forEach((s, k) => {
    const end = k + 1 < starts.length ? starts[k + 1] : stream.length;
    const flags = stream[s + 3];
    let p = s + 10;
    if (flags & 4) p += 2 + (stream[p] | (stream[p + 1] << 8));
    if (flags & 8) p = stream.indexOf(0, p) + 1;
    if (flags & 16) p = stream.indexOf(0, p) + 1;
    if (flags & 2) p += 2;
    try {
      const body = inflateRawSync(Buffer.from(stream.subarray(p, end)), window.length ? { dictionary: window } : {});
      pieces.push(body);
      window = Buffer.concat([window, body]).subarray(-32768);
    } catch {
      failed++;
    }
  });
  return { bytes: new Uint8Array(Buffer.concat(pieces)), members: starts.length, failed };
}

// ---- Revit's own projects ---------------------------------------------------------------------------

const samples = process.env.RVT_SAMPLES;
if (samples) {
  const names = readdirSync(samples)
    .filter((n) => /^20(1[6-9]|2[0-7])-rst_basic_.*\.rvt$/i.test(n))
    .sort();
  check(names.length > 0, `RVT_SAMPLES holds rst 2016 to 2027 projects (${names.length})`);
  for (const name of names) {
    try {
      const bytes = new Uint8Array(readFileSync(join(samples, name)));
      const cfb = readCompoundFile(bytes);
      // the census's Level ids: the records rvt-rs's saved-parameter reader gives a Level class to
      const censusIds = new Set<number>();
      const sp = JSON.parse(rvt.savedParameters(bytes, Float64Array.from({ length: 3_000_001 }, (_, i) => i), null)) as {
        elements?: Record<string, { source_class?: string | null }[]>;
      };
      for (const [id, params] of Object.entries(sp.elements ?? {})) if (params[0]?.source_class === "Level") censusIds.add(Number(id));
      const parts = [...cfb.keys()].filter((k) => /^Partitions\//.test(k));
      const all: LevelRecord[] = [];
      let members = 0;
      let failed = 0;
      for (const p of parts) {
        const r = inflatePartition(cfb.get(p)!());
        members += r.members;
        failed += r.failed;
        all.push(...findLevelRecords(r.bytes, censusIds));
      }
      const row = all.map((r) => `${r.name} (${r.id}) ${(r.elevation_feet * 304.8).toFixed(1)} mm`).join("; ");
      console.log(`     ${name}: ${censusIds.size} Level ids; ${members} members, ${failed} not inflated; read ${all.length}: ${row}`);
      const level1 = all.find((r) => r.id === 311);
      const level2 = all.find((r) => r.id === 245423);
      const year = Number(name.slice(0, 4));
      // Level 1 reads at zero on every rst 2016 to 2027 file except rst 2019, where its record is not in the layouts yet
      if (year !== 2019) check(level1 !== undefined && level1.name === "Level 1" && level1.elevation_feet === 0, `${name}: Level 1 (311) reads as "Level 1" at 0 ft`);
      // Level 2 at 3100 mm on rst 2016 to 2024, the same level in every year
      if (year >= 2016 && year <= 2024) {
        check(level2 !== undefined && level2.name === "Level 2" && Math.abs(level2.elevation_feet - 10.170603674540683) < 1e-9, `${name}: Level 2 (245423) reads as "Level 2" at 3100 mm`);
      }
      if (year >= 2016 && year <= 2023 && name.includes("rst_basic")) check(level2?.layout === "A" && (level1 === undefined || level1.layout === "A"), `${name}: its levels read in layout A`);
      if (year >= 2024) check(level1?.layout === "B" && (year !== 2024 || level2?.layout === "B"), `${name}: its levels read in layout B`);
    } catch (err) {
      check(false, `${name}: level records (${err instanceof Error ? err.message : String(err)})`);
    }
  }
}

// The levels the import reads, per sample (levelsOfPartitions: the datum frame, then layout C, then layouts A and B),
// with each name and its elevation in mm, as read on 2026-12-08. A sample not listed here is not checked. 2015 has
// 41 Level ids, most of them "Level 1" records at zero, so only its count is pinned here (its four named levels are
// pinned in rvtLevelFrames.check.ts).
const IMPORT_TABLE: Record<string, Record<number, [string, number]> | "count"> = {
  "2015-rst_basic_2015.rvt": "count",
  "2016-rst_basic_2016.rvt": { 311: ["Level 1", 0], 245423: ["Level 2", 3000], 1300863: ["Ref Beam system", 2439], 1351691: ["FOUNDATION-2700", -2700], 196629: ["Top of Parapet", 6000], 417275: ["Roof Level", 9000] },
  "2017-rst_basic_2017.rvt": { 311: ["Level 1", 0], 245423: ["Level 2", 3000], 1300863: ["Ref Beam system", 2439], 1351691: ["FOUNDATION-2700", -2700], 511122: ["Foundation", -1200], 196629: ["Top of Parapet", 6000], 417275: ["Roof Level", 9000] },
  "2018-rst_basic_2018.rvt": { 311: ["Level 1", 0], 245423: ["Level 2", 3000], 1351691: ["FOUNDATION-2700", -2700], 196629: ["Top of Parapet", 6000] },
  "2019-rst_basic_2019.rvt": { 311: ["Level 1", 0], 245423: ["Level 2", 3000], 1351691: ["FOUNDATION-2700", -2700], 515270: ["Level Lower", -550], 1300863: ["Ref Beam system", 2439], 196629: ["Top of Parapet", 6000], 417275: ["Roof Level", 9000] },
  "2020-rst_basic_2020.rvt": { 311: ["Level 1", 0], 245423: ["Level 2", 3000], 1351691: ["FOUNDATION-2700", -2700], 511122: ["Foundation", -1200], 1300863: ["Ref Beam system", 2439], 196629: ["Top of Parapet", 6000], 417275: ["Roof Level", 9000] },
  "2021-rst_basic_2021.rvt": { 311: ["Level 1", 0], 245423: ["Level 2", 3000], 1351691: ["FOUNDATION-2700", -2700], 515270: ["Level Lower", -550], 1300863: ["Ref Beam system", 2439], 196629: ["Top of Parapet", 6000], 417275: ["Roof Level", 9000] },
  "2022-rst_basic_2022.rvt": { 311: ["Level 1", 0], 245423: ["Level 2", 3000], 511122: ["Foundation", -1200], 515270: ["Level Lower", -550], 196629: ["Top of Parapet", 6000], 417275: ["Roof Level", 9000] },
  "2023-rst_basic_2023.rvt": { 311: ["Level 1", 0], 245423: ["Level 2", 3000], 196629: ["Top of Parapet", 6000] },
  "2024-rst_basic_2024.rvt": { 311: ["Level 1", 0], 245423: ["Level 2", 3000], 1351691: ["FOUNDATION-2700", -2700], 511122: ["Foundation", -1200], 515270: ["Level Lower", -550], 1300863: ["Ref Beam system", 2439], 196629: ["Top of Parapet", 6000], 417275: ["Roof Level", 9000] },
  "2025-rst_basic_2025.rvt": { 311: ["Level 1", 0], 245423: ["Level 2", 3000], 515270: ["Level Lower", -550], 196629: ["Top of Parapet", 6000] },
  "2026-rst_basic_2026.rvt": { 311: ["Level 1", 0] },
  "2027-rst_basic_2027.rvt": { 311: ["Level 1", 0], 1351691: ["FOUNDATION-2700", -2700], 515270: ["Level Lower", -550] },
  "2022-LittleHouse.rvt": { 13071: ["Level 1", 0], 15913: ["Level 2", 4000] },
  "2022-ModelCreation.rvt": { 311: ["Level 1", 0], 3388: ["Ground floor", 0], 694: ["Level 2", 4000] },
};
if (samples) {
  for (const [name, want] of Object.entries(IMPORT_TABLE)) {
    try {
      const bytes = new Uint8Array(readFileSync(join(samples, name)));
      const cfb = readCompoundFile(bytes);
      const sp = JSON.parse(rvt.savedParameters(bytes, Float64Array.from({ length: 3_000_001 }, (_, i) => i), null)) as {
        elements?: Record<string, { source_class?: string | null }[]>;
      };
      const levelIds = new Set<number>();
      for (const [id, params] of Object.entries(sp.elements ?? {})) if (params[0]?.source_class === "Level") levelIds.add(Number(id));
      const parts = [...cfb.keys()].filter((k) => /^Partitions\//.test(k)).map((p) => inflatePartition(cfb.get(p)!()).bytes);
      const levels = levelsOfPartitions(parts, levelIds);
      const got = new Map(levels.map((r) => [r.id, r]));
      console.log(`     ${name}: ${levels.length} levels: ${levels.map((r) => `${r.name} (${r.id}) ${(r.elevation_feet * 304.8).toFixed(1)} mm ${r.layout}`).join("; ")}`);
      if (want === "count") {
        check(levels.length === 33 && got.get(118974)?.name === "02 - Floor" && Math.abs((got.get(118974)?.elevation_feet ?? NaN) * 304.8 - 3800) < 0.01, `${name}: 33 levels, 02 - Floor at 3800 mm (from its copy 258 bytes on)`);
        continue;
      }
      const ok = Object.keys(want).length === levels.length && Object.entries(want).every(([id, [nm, mm]]) => {
        const r = got.get(Number(id));
        return r !== undefined && r.name === nm && Math.abs(r.elevation_feet * 304.8 - mm) < 0.01;
      });
      check(ok, `${name}: exactly the levels in the table, with their names and elevations`);
    } catch (err) {
      check(false, `${name}: levels (${err instanceof Error ? err.message : String(err)})`);
    }
  }
}

console.log(failures ? `\n${failures} failed` : "\nall ok");
if (failures) process.exit(1);
