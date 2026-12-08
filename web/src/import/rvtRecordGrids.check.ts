// Checks the Revit grids read from their record bodies in the model partition. Run from web/:
//   npx tsx src/import/rvtRecordGrids.check.ts
// Without a file: a grid record built here, in the 2024 layout (its name 71 bytes after its ElementId, the
// datum frame 408 bytes after the name, the block's copy 153 bytes after the block), is read back with its
// name and both ends; the same bytes with the census id left out, with a non-vertical Y axis, with no copy of
// the block, or with a name that is not ASCII are left out; two grids sharing one delta are both read.
// With RVT_SAMPLES set to a folder of Revit projects (one folder per release, or flat), each
// rst 2016 to 2027 project's partitions are inflated (gzip members sharing the previous 32 KiB as their
// dictionary, as Partitions/n is written; a few members do not inflate and are counted) and the census's
// Grid ids are read. The rst 2024 project must give all 16 grids, with the lines measured there (the table
// below); every grid read from any rst 2016 to 2027 project must give the same name and the same line as
// that table. The counts per project are printed: they say how many of the 16 each layout gives, and a
// project the probe finds fewer on is not a failure (see docs/formats/rvt.md).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import * as rvt from "../../vendor/rvt-rs/rvt.js";
import { readCompoundFile } from "@rodeo.build/codecs";
import { inflateRaw } from "@rodeo.build/codecs";
import { findGridLines, gridsOfFile, inflatePartition, type GridLine } from "@rodeo.build/rvt/rvtRecordGrids";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

rvt.initSync({ module: readFileSync(new URL("../../vendor/rvt-rs/rvt_bg.wasm", import.meta.url)) });

// ---- a grid record built here ------------------------------------------------------------------------

const FEET = 304.8;
const X_OF_ORIGIN_FRAME = 408;

/**
 * Bytes of a grid record in the 2024 layout: the name "2" (its count 4 bytes before it), the ElementId 71
 * bytes before the name, and the datum frame 408 bytes after it, with the values measured on rst 2024 for
 * grid 2. `edit` may change the bytes before they are read (to break one thing at a time).
 */
function gridBytes(edit?: (dv: DataView, name: number) => void, name = "2", id = 195169): Uint8Array {
  const out = new Uint8Array(1200);
  const dv = new DataView(out.buffer);
  const n = 200;
  dv.setUint32(n - 4, name.length, true);
  for (let i = 0; i < name.length; i++) dv.setUint16(n + 2 * i, name.charCodeAt(i), true);
  dv.setUint32(n - 71, id, true);
  const f = n + X_OF_ORIGIN_FRAME;
  const block = [-36.017687, -23.213329, 13.574545, 41.982719];
  block.forEach((v, i) => dv.setFloat64(f - 57 + 8 * i, v, true));
  [-16.201012, -10.503917, 3.937008].forEach((v, i) => dv.setFloat64(f - 24 + 8 * i, v, true));
  [0, -1, 0].forEach((v, i) => dv.setFloat64(f + 8 * i, v, true));
  [0, 0, 1].forEach((v, i) => dv.setFloat64(f + 24 + 8 * i, v, true));
  block.forEach((v, i) => dv.setFloat64(f - 57 + 153 + 8 * i, v, true));
  edit?.(dv, n);
  return out;
}

const ID = 195169;
const built = findGridLines(gridBytes(), new Set([ID]));
check(built.length === 1 && built[0].name === "2" && built[0].id === ID, "a grid record built in the 2024 layout reads back its name and ElementId");
if (built.length === 1) {
  const g = built[0];
  check(Math.abs(g.start[0] * FEET + 4938.07) < 0.5 && Math.abs(g.end[0] * FEET + 4938.07) < 0.5, `its line is at x = -4938 mm (${(g.start[0] * FEET).toFixed(1)} mm)`);
  check(Math.abs(g.start[1] * FEET - 7776.6) < 0.5 && Math.abs(g.end[1] * FEET + 7339.1) < 0.5, `it runs from y = 7776.6 mm to -7339.1 mm (${(g.start[1] * FEET).toFixed(1)} to ${(g.end[1] * FEET).toFixed(1)})`);
  check(g.direction[0] === 0 && g.direction[1] === -1, "its direction is -y, the frame's X axis");
  check(Math.abs(g.z_feet[0] * FEET + 5875.4) < 0.5 && Math.abs(g.z_feet[1] * FEET - 13996.3) < 0.5, `its vertical extent is -5875 to 13996 mm (${(g.z_feet[0] * FEET).toFixed(1)} to ${(g.z_feet[1] * FEET).toFixed(1)})`);
}
check(findGridLines(gridBytes(), new Set([123])).length === 0, "a record whose id is not a census Grid id is left out");
check(findGridLines(gridBytes((dv, n) => dv.setFloat64(n + X_OF_ORIGIN_FRAME + 24 + 8, 0.5, true)), new Set([ID])).length === 0, "a frame whose Y axis is not vertical is left out");
check(findGridLines(gridBytes((dv, n) => dv.setFloat64(n + X_OF_ORIGIN_FRAME - 57 + 153, 1, true)), new Set([ID])).length === 0, "a block with no copy 150 to 160 bytes on is left out");
check(findGridLines(gridBytes(undefined, "é"), new Set([ID])).length === 0, "a name with a character outside ASCII is left out");
check(findGridLines(gridBytes(undefined, "A B C D"), new Set([ID])).length === 0, "a name longer than three characters is left out");
check(findGridLines(new Uint8Array(64), new Set([ID])).length === 0, "a partition too short to hold a grid gives none");

// two grids, both named, sharing one delta: each is read, with its own line
{
  const two = new Uint8Array(2400);
  const a = gridBytes(undefined, "2", 195169);
  const b = gridBytes(undefined, "3", 195239);
  two.set(a, 0);
  two.set(b, 1200);
  const found = findGridLines(two, new Set([195169, 195239]));
  check(found.length === 2 && found[0].name === "2" && found[1].name === "3", `two grids in one partition are both read (${found.map((g) => g.name).join(", ")})`);
}

// A grid in the 2026 layout, built here: the same record as the 2024 one but with the datum frame 400 bytes after the
// name (not 408) and the block's copy 157 bytes after the block (not 153), the numbers of rst 2026's grid 6 (its
// name 71 bytes after its ElementId, its second copy of the id 131 bytes before the name). It is read back with
// its name and its line, so the layout's distances are proved by a case, not only by the probe on the sample.
{
  const out = new Uint8Array(1200);
  const dv = new DataView(out.buffer);
  const n = 200;
  const id = 195257;
  const name = "6";
  dv.setUint32(n - 4, name.length, true);
  for (let i = 0; i < name.length; i++) dv.setUint16(n + 2 * i, name.charCodeAt(i), true);
  dv.setUint32(n - 71, id, true);
  dv.setUint32(n - 131, id, true);
  const f = n + 400;
  const block = [-36.01768705, -23.21332903, 52.86145808, 41.98271857];
  block.forEach((v, i) => dv.setFloat64(f - 57 + 8 * i, v, true));
  [23.16906666, -10.50391725, 3.937007874].forEach((v, i) => dv.setFloat64(f - 24 + 8 * i, v, true));
  [0, -1, 0].forEach((v, i) => dv.setFloat64(f + 8 * i, v, true));
  [0, 0, 1].forEach((v, i) => dv.setFloat64(f + 24 + 8 * i, v, true));
  block.forEach((v, i) => dv.setFloat64(f - 57 + 157 + 8 * i, v, true));
  const g = findGridLines(out, new Set([id]));
  check(g.length === 1 && g[0].name === "6" && g[0].id === id, "a grid in the 2026 layout (frame 400 bytes after its name, copy 157 on) reads back its name and ElementId");
  if (g.length === 1) {
    check(Math.abs(g[0].start[0] * FEET - 7061.9) < 0.5 && Math.abs(g[0].end[1] * FEET + 19313.8) < 0.5, `its line is at x = 7061.9 mm and ends at y = -19313.8 mm (${(g[0].start[0] * FEET).toFixed(1)}, ${(g[0].end[1] * FEET).toFixed(1)})`);
  }
}

// ---- inflating a Partitions stream ------------------------------------------------------------------

// The pure-TypeScript inflate (inflateRaw of @rodeo.build/codecs) against Node's zlib: the reference the module is checked
// with. Random bytes with repeats and a preset dictionary, both ways.
{
  let seed = 12345;
  const rand = (): number => ((seed = (seed * 1103515245 + 12345) >>> 0) >>> 16) & 0xff;
  const dictionary = Uint8Array.from({ length: 5000 }, rand);
  const body = Uint8Array.from({ length: 40000 }, (_, i) => (i % 97 < 40 ? rand() : dictionary[(i * 7) % dictionary.length]));
  for (const [label, dict] of [["no dictionary", new Uint8Array(0)], ["a dictionary", dictionary]] as const) {
    const packed = deflateRawSync(body, dict.length ? { dictionary: dict } : {});
    const got = inflateRaw(new Uint8Array(packed), dict);
    check(got.length === body.length && Buffer.compare(Buffer.from(got), Buffer.from(body)) === 0, `the pure inflate gives zlib's bytes back, ${label} (${body.length} bytes)`);
  }
  const stored = deflateRawSync(Buffer.from("grid"), { level: 0 });
  check(Buffer.from(inflateRaw(new Uint8Array(stored))).toString() === "grid", "a stored block is read");
  let refused = false;
  try {
    inflateRaw(new Uint8Array([0x07, 0x00]));
  } catch {
    refused = true;
  }
  check(refused, "a stream with the reserved block type is refused with an error, not guessed");
}

/** The inflated members of a Partitions stream, by Node's zlib: the reference inflatePartition is checked against. */
function inflatePartitionZlib(stream: Uint8Array): { bytes: Uint8Array; members: number; failed: number } {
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

/** The lines measured on rst 2024 (feet are as the record holds them; mm for the table): name -> [start, end] in mm. */
const RST_2024: Record<string, [[number, number], [number, number]]> = {
  "2": [[-4938.1, 7776.6], [-4938.1, -7339.1]],
  "3": [[-1938.1, 7776.6], [-1938.1, -7339.1]],
  "4": [[1061.9, 7776.6], [1061.9, -7339.1]],
  "5": [[4061.9, 7776.6], [4061.9, -7339.1]],
  "6": [[7061.9, 7776.6], [7061.9, -19313.8]],
  "7": [[10061.9, 7776.6], [10061.9, -19313.8]],
  "8": [[13061.9, 7776.6], [13061.9, -19313.8]],
  I: [[-6438.1, 7776.6], [-6438.1, -7339.1]],
  A: [[-13352.9, 2798.7], [15661.7, 2798.7]],
  B: [[-13352.9, -201.6], [15661.7, -201.6]],
  C: [[-13352.9, -3201.6], [15661.7, -3201.6]],
  D: [[15661.7, -6201.6], [6130.5, -6201.6]],
  E: [[15661.7, -9201.6], [6130.5, -9201.6]],
  G: [[15661.7, -15201.6], [6130.5, -15201.6]],
  H: [[15661.7, -18201.6], [6130.5, -18201.6]],
  F: [[15661.7, -12201.6], [6130.5, -12201.6]],
};

/** The line of a grid read in mm, for the table's comparison. */
function mm(g: GridLine): [[number, number], [number, number]] {
  return [
    [g.start[0] * FEET, g.start[1] * FEET],
    [g.end[0] * FEET, g.end[1] * FEET],
  ];
}

/** Whether a grid read from a file gives the table's line for its name, within half a millimetre per end. */
function sameAs2024(g: GridLine): boolean {
  const ref = RST_2024[g.name];
  if (!ref) return false;
  const line = mm(g);
  return line.every((pt, i) => pt.every((v, k) => Math.abs(v - ref[i][k]) < 0.5));
}

const samples = process.env.RVT_SAMPLES;
if (samples) {
  // the projects sit in one folder per release (2014/rst_basic_2014.rvt, ...) or flat; both are read
  const files: { name: string; path: string }[] = [];
  for (const entry of readdirSync(samples).sort()) {
    const path = join(samples, entry);
    if (/\.rvt$/i.test(entry)) files.push({ name: entry, path });
    else if (statSync(path).isDirectory()) {
      for (const inner of readdirSync(path).sort()) if (/\.rvt$/i.test(inner)) files.push({ name: `${entry}/${inner}`, path: join(path, inner) });
    }
  }
  check(files.length > 0, `RVT_SAMPLES holds Revit projects (${files.length})`);
  for (const { name, path } of files) {
    try {
      const bytes = new Uint8Array(readFileSync(path));
      // the module's inflate gives zlib's bytes for every partition member; the file-level read is gridsOfFile
      const cfb = readCompoundFile(bytes);
      let parts = 0;
      let members = 0;
      let differ = 0;
      for (const p of [...cfb.keys()].filter((k) => /^Partitions\//.test(k))) {
        const stream = cfb.get(p)!();
        const got = inflatePartition(stream);
        const ref = inflatePartitionZlib(stream);
        parts++;
        members += got.members;
        if (got.members !== ref.members || got.failed !== ref.failed || Buffer.compare(Buffer.from(got.bytes), Buffer.from(ref.bytes)) !== 0) differ++;
      }
      check(differ === 0, `${name}: the pure inflate gives zlib's bytes for all ${members} members of ${parts} partitions`);
      const file = gridsOfFile(rvt, bytes, readCompoundFile);
      const read: GridLine[] = file.lines;
      const row = read
        .map((g) => `${g.name} ${(g.start[0] * FEET).toFixed(1)},${(g.start[1] * FEET).toFixed(1)}..${(g.end[0] * FEET).toFixed(1)},${(g.end[1] * FEET).toFixed(1)}`)
        .join("; ");
      console.log(`     ${name}: ${file.ids.length} Grid ids; ${file.failed} members not inflated; read ${read.length}, ${file.complete ? "complete" : "incomplete"}: ${row}`);
      // rst 2016 to 2027 share one project, so their grids must all be on the table's lines
      const rst = /rst_basic_(\d{4})\.rvt$/i.exec(name);
      if (rst && Number(rst[1]) >= 2016) check(read.every(sameAs2024), `${name}: every grid read gives the rst 2024 line for its name`);
      if (rst && rst[1] === "2024") check(read.length === 16 && read.every(sameAs2024), `${name}: all 16 grids read, each on its rst 2024 line`);
      // a drawing shows the grids only when the read gives all of them
      if (rst && Number(rst[1]) >= 2016) {
        const all = file.ids.length === 16 && read.length === 16 && file.complete;
        const expectComplete = ["2019", "2022", "2024"].includes(rst[1]);
        check(file.complete === expectComplete, `${name}: its grids are ${expectComplete ? "all read, so drawn" : "not all read, so none drawn"} (${read.length} of ${file.ids.length})`);
        if (expectComplete) check(all, `${name}: 16 of 16 grids, complete`);
      }
    } catch (err) {
      check(false, `${name}: grids (${err instanceof Error ? err.message : String(err)})`);
    }
  }
}

console.log(failures ? `\n${failures} failed` : "\nall ok");
if (failures) process.exit(1);
