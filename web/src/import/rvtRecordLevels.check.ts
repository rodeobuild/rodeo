// Checks the Revit level records read from their bodies in the model partition. Run from web/:
//   npx tsx src/import/rvtRecordLevels.check.ts
// Without a file: a level record built in the check (its name, its id 68 bytes on and its elevation 132
// bytes on, as measured on rst 2024) is read back; a record whose id is not a census id is left out;
// a name with a character outside ASCII is refused; a short buffer is refused.
// With RVT_SAMPLES set to a flat folder of Revit projects (the names as rvtRecords.check.ts takes them,
// "2024-rst_basic_2024.rvt"), each rst 2024 to 2027 file's partitions are inflated (gzip members sharing
// the previous 32 KiB as their dictionary, as Partitions/n is written; a few members do not inflate and
// are counted) and the census's Level ids are searched for. On 2024 the census's Level 1 (id 311) must
// read as "Level 1" at 0 ft and Level 2 (id 245423) as "Level 2" at 3100 mm (10.170604 ft); on 2025 to
// 2027 Level 1 must read as "Level 1" at 0 ft.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import * as rvt from "../../vendor/rvt-rs/rvt.js";
import { readCompoundFile } from "./cfb.ts";
import { findLevelRecords, LEVEL_ELEVATION_OFFSET, LEVEL_ID_OFFSET, readLevelRecord, type LevelRecord } from "./rvtRecordLevels.ts";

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
check(readLevelRecord(levelBytes("Level 2", 245423, 1e30), 4, ids) === null, "an elevation of 1e30 ft is a stray double, not read");

const found = findLevelRecords(built, new Set([245423]));
check(found.length === 1 && found[0].name === "Level 2" && found[0].offset === built4, `the search finds the record in a partition holding it (${found.length} found)`);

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
    .filter((n) => /^20(2[4-7])-.*\.rvt$/i.test(n))
    .sort();
  check(names.length > 0, `RVT_SAMPLES holds rst 2024 to 2027 projects (${names.length})`);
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
      check(level1 !== undefined && level1.name === "Level 1" && level1.elevation_feet === 0, `${name}: Level 1 (311) reads as "Level 1" at 0 ft`);
      if (name.startsWith("2024-")) {
        const level2 = all.find((r) => r.id === 245423);
        check(level2 !== undefined && level2.name === "Level 2" && Math.abs(level2.elevation_feet - 10.170603674540683) < 1e-9, `${name}: Level 2 (245423) reads as "Level 2" at 3100 mm`);
      }
    } catch (err) {
      check(false, `${name}: level records (${err instanceof Error ? err.message : String(err)})`);
    }
  }
}

console.log(failures ? `\n${failures} failed` : "\nall ok");
if (failures) process.exit(1);
