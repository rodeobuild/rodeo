// Checks rvt.wasm (the Rust in ../rust) against the TypeScript readers of a Revit file's partitions: the same values to the
// bit, or the same error. The routed readers (inflatePartition, findGridLines, levelsOfPartitions) are compared as the
// program calls them, with the module in use; every probe (placesOf, findLevelFrames, findLevelsNamedBefore,
// findLevelRecords, readLevelRecord, readLevelFrame, the grids' search bounds) is compared straight from the module.
// Run from web/:
//   npx tsx packages/rvt/src/rvtWasm.check.ts </dev/null
// On made-up partitions (level records in every layout, grid records, datum frames with their copies, gzip members with
// every header field and the window's dictionary, junk between members, cut short and with bytes changed), on the public
// samples under RVT_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/rvt, recursively; the census ids are stood in
// for by the ids a partition repeats most), and on a 16 MB made-up partition, timed. RVT_WASM_ROUNDS sets the made-up
// rounds (default 300), RVT_SAMPLE_LIMIT the samples read and RVT_SAMPLE_STRIDE every how many (10 reads 70 files across every version in about 6 minutes). `npx tsx scripts/rust.ts check` makes sure rvt.wasm was built
// from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { isCompoundFile, readCompoundFile } from "@rodeo.build/codecs";
import { differ, NO_WASM } from "@rodeo.build/format";
import { findGridLines, findGridLinesTs, inflatePartition, inflatePartitionTs } from "./rvtRecordGrids.ts";
import { findLevelFrames, placesOf, readLevelFrame } from "./rvtLevelFrames.ts";
import { findLevelRecords, findLevelsNamedBefore, levelsOfFile, levelsOfPartitions, levelsOfPartitionsTs, readLevelRecord } from "./rvtRecordLevels.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
let handed = 0;
let compared = 0;
let firstDiff = "";

function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const wasmBytes = readFileSync(new URL("../rvt.wasm", import.meta.url));
await wasm.use(wasmBytes);
check(wasm.inUse(), `rvt.wasm starts (${wasmBytes.length.toLocaleString("en")} bytes)`);

/** A result or an error as a plain value; a trap is its own kind. */
function run(f: () => unknown): { value?: unknown; error?: string; trap?: string } {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e as Error).message };
  }
}

function record(label: string, got: unknown, want: unknown): void {
  compared++;
  const d = differ(got, want);
  if (d) {
    failures++;
    if (!firstDiff) firstDiff = `${label}: ${d}`;
    console.log(`FAIL ${label}: ${d}`);
  }
}

/** A probe: the module's operation against the TypeScript function, from the module straight. */
function probe(label: string, ts: () => unknown, op: number, input: unknown[]): void {
  const want = run(ts);
  const got = run(() => wasm.strict(op, input));
  record(label, got, want);
}

/**
 * A routed reader, as the program calls it (module in use), against the TypeScript function. A call that falls back to
 * the TypeScript (NO_WASM: the module trapped, or handed over) is a failure here, since the check would pass on the fallback.
 */
function routed(label: string, routedFn: () => unknown, tsFn: () => unknown): void {
  const original = wasm.call;
  let fellBack = false;
  wasm.call = (op: number, input: unknown) => {
    const v = original.call(wasm, op, input);
    if (v === NO_WASM) fellBack = true;
    return v;
  };
  try {
    record(label, run(routedFn), run(tsFn));
  } finally {
    wasm.call = original;
  }
  if (fellBack) {
    failures++;
    console.log(`FAIL ${label}: the module gave NO_WASM`);
  }
}

// ---- made-up bytes -------------------------------------------------------------------------------------------------

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const view = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength);
const putU32 = (b: Uint8Array, at: number, v: number): void => view(b).setUint32(at, v, true);
const putF64 = (b: Uint8Array, at: number, v: number): void => view(b).setFloat64(at, v, true);
const getF64 = (b: Uint8Array, at: number): number => view(b).getFloat64(at, true);
const putName = (b: Uint8Array, at: number, s: string): void => {
  putU32(b, at - 4, s.length);
  for (let i = 0; i < s.length; i++) view(b).setUint16(at + 2 * i, s.charCodeAt(i), true);
};
const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const randInt = (r: () => number, lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));

/** The census ids the planted records use: whole numbers the records repeat. */
function idPool(r: () => number): number[] {
  const pool = [311, 245423, 2000, 3000000];
  for (let i = 0; i < 24; i++) pool.push(randInt(r, 1, 2_999_999));
  return pool;
}

/**
 * A partition of `size` bytes (at least 1600): noise with level records (layouts B, A and C), datum-frame levels and grid
 * records planted in it, each id from `pool`. Some plants are damaged (a missing copy, a non-unit axis); the rest read.
 */
function partitionOf(r: () => number, size: number, plants: number, pool: number[]): Uint8Array {
  const b = new Uint8Array(size);
  for (let i = 0; i < size; i++) b[i] = r() < 0.2 ? 0 : Math.floor(r() * 256);
  for (let k = 0; k < plants; k++) {
    const kind = pick(r, ["B", "A", "C", "frame", "grid", "grid", "frame"]);
    const id = pick(r, pool);
    const damaged = r() < 0.15;
    const p = randInt(r, 320, size - 1200);
    const count = kind === "grid" ? randInt(r, 1, 3) : randInt(r, 3, 12);
    const name = Array.from({ length: count }, () => String.fromCharCode(randInt(r, kind === "grid" ? 0x41 : 0x20, 0x7e))).join("");
    const safe = name.replace(/[<>]/g, "L");
    if (kind === "B" || kind === "A") {
      putName(b, p, safe);
      putU32(b, p + (kind === "B" ? 68 : 152), id);
      putF64(b, p + (kind === "B" ? 132 : 60), damaged ? 1e300 : randInt(r, -30000, 30000) / 304.8);
    } else if (kind === "C") {
      if (p < 260) continue;
      putName(b, p, safe);
      putU32(b, p + randInt(r, 150, 170), id);
      putF64(b, p - 247, damaged ? 1.5 : (randInt(r, 1, 9000) * 1000) / 304.8);
    } else if (kind === "frame") {
      putName(b, p, safe);
      const q = p + randInt(r, 300, 600);
      if (q + 48 > size || q - 24 < 0) continue;
      const t = r() * 6.283;
      putF64(b, q - 24, randInt(r, -50, 50));
      putF64(b, q - 16, randInt(r, -50, 50));
      putF64(b, q - 8, damaged ? 3.3 : randInt(r, -2000, 2000) / 10);
      putF64(b, q, Math.cos(t));
      putF64(b, q + 8, Math.sin(t));
      putF64(b, q + 16, 0);
      putF64(b, q + 24, damaged ? Math.cos(t) : -Math.sin(t));
      putF64(b, q + 32, damaged ? 0.5 : Math.cos(t));
      putF64(b, q + 40, 0);
      if (!damaged) {
        const shift = r() < 0.5 ? randInt(r, 150, 170) : randInt(r, 250, 265);
        const block = q - 24;
        if (block + shift + 72 <= size) for (let i = 0; i < 9; i++) putF64(b, block + shift + 8 * i, getF64(b, block + 8 * i));
      }
      if (p >= 80) putU32(b, p - randInt(r, 20, 150), id);
    } else {
      putName(b, p, safe);
      putU32(b, Math.max(0, p + randInt(r, -400, 400)), id);
      const q = p + randInt(r, 0, 1000);
      if (q < 57 || q + 48 > size) continue;
      const t = r() * 6.283;
      putF64(b, q, Math.cos(t));
      putF64(b, q + 8, Math.sin(t));
      putF64(b, q + 16, 0);
      putF64(b, q + 24, 0);
      putF64(b, q + 32, 0);
      putF64(b, q + 40, damaged ? 0.9 : 1);
      const block = q - 57;
      for (let i = 0; i < 4; i++) putF64(b, block + 8 * i, randInt(r, -5000, 5000) / 10);
      putF64(b, q - 24, randInt(r, -50, 50));
      putF64(b, q - 16, randInt(r, -50, 50));
      putF64(b, q - 8, randInt(r, 0, 900) / 10);
      if (!damaged) {
        const shift = randInt(r, 150, 160);
        if (block + shift + 32 <= size) for (let i = 0; i < 4; i++) putF64(b, block + shift + 8 * i, getF64(b, block + 8 * i));
      }
    }
  }
  return b;
}

/** Gzip members of `data` (1 to `members` of them), each with its own header fields, the window before it as dictionary. */
function gzipped(r: () => number, data: Uint8Array, members: number): Uint8Array {
  const parts: Uint8Array[] = [];
  let window = new Uint8Array(0);
  const cuts = Array.from({ length: members - 1 }, () => randInt(r, 0, data.length)).sort((a, b) => a - b);
  const bounds = [0, ...cuts, data.length];
  for (let k = 0; k < members; k++) {
    const piece = data.subarray(bounds[k], bounds[k + 1]);
    const flags = pick(r, [0, 0, 2, 4, 8, 16, 4 | 8 | 16 | 2]);
    const head: number[] = [0x1f, 0x8b, 0x08, flags, 0, 0, 0, 0, 0, 0xff];
    if (flags & 4) head.push(3, 0, 0x61, 0x62, 0x63);
    if (flags & 8) head.push(0x6e, 0x61, 0x6d, 0x65, 0);
    if (flags & 16) head.push(0x63, 0x6d, 0x74, 0);
    if (flags & 2) head.push(0x12, 0x34);
    const raw = deflateRawSync(piece, window.length ? { dictionary: window } : {});
    parts.push(Uint8Array.from(head), new Uint8Array(raw));
    if (r() < 0.3) parts.push(Uint8Array.from([0x1f, 0x8b, 0, 0]).subarray(0, randInt(r, 0, 4)));
    const joined = new Uint8Array(window.length + piece.length);
    joined.set(window);
    joined.set(piece, window.length);
    window = joined.subarray(Math.max(0, joined.length - 32768));
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Two shifts of a stream: cut short, and with four bytes changed. */
function variants(r: () => number, stream: Uint8Array): Uint8Array[] {
  const changed = stream.slice();
  for (let i = 0; i < 4 && changed.length; i++) changed[randInt(r, 0, changed.length - 1)] = randInt(r, 0, 255);
  return [stream.subarray(0, randInt(r, 0, stream.length)), changed];
}

/** The ids a partition repeats most, as the census would give them: whole numbers under 3,000,000 found 2 to 40 times. */
function repeatedIds(part: Uint8Array, want: number): number[] {
  const counts = new Uint32Array(3_000_000);
  const dv = view(part);
  for (let i = 0; i + 4 <= part.length; i++) {
    const v = dv.getUint32(i, true);
    if (v < 3_000_000) counts[v]++;
  }
  const out: [number, number][] = [];
  for (let v = 0; v < counts.length; v++) if (counts[v] >= 2 && counts[v] <= 40) out.push([v, counts[v]]);
  return out
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, want)
    .map(([v]) => v);
}

// ---- the readers, against the TypeScript on one partition and its ids ----------------------------------------------

/** Every reader and probe on one partition with one set of ids. */
function partitionChecks(label: string, part: Uint8Array, ids: number[]): void {
  const set = new Set(ids);
  probe(`${label} placesOf`, () => placesOf(part, set), 20, [part, ids]);
  probe(`${label} findLevelFrames`, () => findLevelFrames(part, set), 21, [part, ids]);
  probe(`${label} findLevelsNamedBefore`, () => findLevelsNamedBefore(part, set), 22, [part, ids]);
  probe(`${label} findLevelRecords`, () => findLevelRecords(part, set), 23, [part, ids]);
  routed(`${label} findGridLines`, () => findGridLines(part, set), () => findGridLinesTs(part, set));
  routed(`${label} levelsOfPartitions`, () => levelsOfPartitions([part], set), () => levelsOfPartitionsTs([part], set));
  const search = { name: 120, frameMin: -20, frameMax: 300 };
  probe(`${label} findGridLines search`, () => findGridLinesTs(part, set, search), 3, [part, ids, search]);
  // the record and frame readers at the places the ids sit (and a few around them, past the ends and before the start)
  const places = [...placesOf(part, set).values()].flat().slice(0, 6);
  for (const at of places) {
    for (const start of [at - 68, at - 152, at - 20, at + 4]) {
      probe(`${label} readLevelRecord ${start}`, () => readLevelRecord(part, start, set), 24, [part, start, ids]);
      probe(`${label} readLevelFrame ${start}`, () => readLevelFrame(part, start), 25, [part, start]);
    }
  }
}

// ---- made-up partitions ---------------------------------------------------------------------------------------------

const rounds = Number(process.env.RVT_WASM_ROUNDS ?? 300);
let plantedGrids = 0;
let plantedLevels = 0;
let members = 0;
for (let round = 0; round < rounds; round++) {
  const r = rng(1000 + round);
  const size = pick(r, [1600, 4096, 9000, 20000]) + randInt(r, 0, 60);
  const pool = idPool(r);
  const part = partitionOf(r, size, randInt(r, 0, 40), pool);
  const ids = pool.filter(() => r() < 0.7);
  partitionChecks(`made-up ${round}`, part, ids);
  for (const v of variants(r, part)) partitionChecks(`made-up ${round} variant`, v, ids);
  plantedGrids += findGridLinesTs(part, new Set(ids)).length;
  plantedLevels += levelsOfPartitionsTs([part], new Set(ids)).length;

  // the stream the partitions come in: gzip members, junk between them, every header field
  const stream = gzipped(r, part, randInt(r, 1, 5));
  members += inflatePartitionTs(stream).members;
  routed(`made-up ${round} inflatePartition`, () => inflatePartition(stream), () => inflatePartitionTs(stream));
  probe(`made-up ${round} inflatePartition op`, () => inflatePartitionTs(stream), 2, [stream]);
  for (const v of variants(r, stream)) {
    probe(`made-up ${round} stream variant`, () => inflatePartitionTs(v), 2, [v]);
  }
}
console.log(`made-up partitions: ${rounds} rounds, ${members} gzip members, ${plantedGrids} grid lines and ${plantedLevels} levels read in TypeScript`);

// the accidents the TypeScript had: a member whose name field has no zero after it; a grid frame under 57 bytes in
{
  const unterminated = Uint8Array.from([0x1f, 0x8b, 0x08, 0x08, 0, 0, 0, 0, 0, 0xff, 0x61, 0x62, 0x63, 0x64]);
  routed("a member with an unterminated name field", () => inflatePartition(unterminated), () => inflatePartitionTs(unterminated));
  const none = Uint8Array.from([1, 2, 3, 4, 5]);
  routed("a stream with no member", () => inflatePartition(none), () => inflatePartitionTs(none));
  const near = new Uint8Array(400);
  partitionChecks("a partition of zeros", near, [1, 2]);
  const small = new Uint8Array(120);
  putF64(small, 8, 1);
  putF64(small, 24, 1);
  putF64(small, 40, 1);
  putF64(small, 56, 1);
  partitionChecks("frames under 57 bytes in", small, [1, 2, 3]);
  routed("frames under 57 bytes in, grids", () => findGridLines(small, new Set([1, 2, 3])), () => findGridLinesTs(small, new Set([1, 2, 3])));
}

// ---- the public samples -----------------------------------------------------------------------------------------------

const sampleRoot = process.env.RVT_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/rvt");
const limit = Number(process.env.RVT_SAMPLE_LIMIT ?? 1_000_000);
// every nth sample (RVT_SAMPLE_STRIDE, default 1): a stride of 10 reads about 70 files across every version in a few minutes
const stride = Math.max(1, Number(process.env.RVT_SAMPLE_STRIDE ?? 1));
const samples: string[] = [];
function walk(dir: string): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(rvt|rfa|rte|rft)$/i.test(name)) samples.push(p);
  }
}
walk(sampleRoot);
samples.sort();
let sampleParts = 0;
let sampleBytes = 0;
let sampleFiles = 0;
const t0 = Date.now();
for (const path of samples.filter((_, i) => i % stride === 0).slice(0, limit)) {
  const bytes = new Uint8Array(readFileSync(path));
  if (!isCompoundFile(bytes)) continue;
  sampleFiles++;
  const name = path.split("/").pop();
  const streams = readCompoundFile(bytes);
  const ids = new Set<number>();
  const parts: Uint8Array[] = [];
  for (const [streamName, read] of streams) {
    if (!/^Partitions\//.test(streamName)) continue;
    let stream: Uint8Array;
    try {
      stream = read();
    } catch {
      continue;
    }
    const inflated = inflatePartitionTs(stream);
    probe(`${name} ${streamName} inflatePartition`, () => inflatePartitionTs(stream), 2, [stream]);
    parts.push(inflated.bytes);
    sampleParts++;
    sampleBytes += inflated.bytes.length;
    if (inflated.bytes.length > 40_000_000) continue;
    const want = repeatedIds(inflated.bytes, 120);
    for (const id of want) ids.add(id);
    partitionChecks(`${name} ${streamName}`, inflated.bytes, want);
  }
  if (parts.length && ids.size) {
    routed(`${name} levelsOfPartitions`, () => levelsOfPartitions(parts, ids), () => levelsOfPartitionsTs(parts, ids));
    // the whole file in the module (op 6, levelsOfFile, with the census given) against the levels read partition by partition
    // in TypeScript (the same ids as above)
    const census = { Level: [...ids] };
    routed(`${name} levelsOfFile`, () => levelsOfFile(undefined as never, bytes, readCompoundFile, undefined, census), () => ({ records: ids.size, levels: levelsOfPartitionsTs(parts, ids) }));
  }
}
console.log(`samples: ${sampleFiles} Revit files and ${sampleParts} partitions (${(sampleBytes / 1e6).toFixed(0)} MB inflated), ${((Date.now() - t0) / 1000).toFixed(1)} s`);

// ---- timing: the largest sample, and a big made-up partition -----------------------------------------------------------

function timed(label: string, ts: () => unknown, rust: () => unknown): void {
  const a = performance.now();
  const want = ts();
  const tsMs = performance.now() - a;
  const b = performance.now();
  const got = rust();
  const rustMs = performance.now() - b;
  record(`${label} (timed)`, got, want);
  console.log(`time ${label}: TypeScript ${tsMs.toFixed(0)} ms, rvt.wasm ${rustMs.toFixed(0)} ms`);
}

let largest = "";
let largestSize = 0;
for (const p of samples) {
  const s = statSync(p).size;
  if (s > largestSize) {
    largestSize = s;
    largest = p;
  }
}
if (largest) {
  const streams = readCompoundFile(new Uint8Array(readFileSync(largest)));
  for (const [streamName, read] of streams) {
    if (!/^Partitions\//.test(streamName)) continue;
    const stream = read();
    const part = inflatePartitionTs(stream).bytes;
    const ids = repeatedIds(part, 120);
    const name = `largest sample ${largest.split("/").pop()} ${streamName}`;
    timed(`${name} inflate (${(stream.length / 1e6).toFixed(1)} MB)`, () => inflatePartitionTs(stream), () => inflatePartition(stream));
    timed(`${name} findGridLines`, () => findGridLinesTs(part, new Set(ids)), () => findGridLines(part, new Set(ids)));
    timed(`${name} levelsOfPartitions`, () => levelsOfPartitionsTs([part], new Set(ids)), () => levelsOfPartitions([part], new Set(ids)));
    break;
  }
}
{
  const r = rng(7);
  const pool = idPool(r);
  const big = partitionOf(r, 16_000_000, 60_000, pool);
  const stream = gzipped(r, big, 40);
  timed("made-up 16 MB inflate", () => inflatePartitionTs(stream), () => inflatePartition(stream));
  timed("made-up 16 MB findGridLines", () => findGridLinesTs(big, new Set(pool)), () => findGridLines(big, new Set(pool)));
  timed("made-up 16 MB levelsOfPartitions", () => levelsOfPartitionsTs([big], new Set(pool)), () => levelsOfPartitions([big], new Set(pool)));
}

// with the module handed back, the routed readers are the TypeScript's
await wasm.use(null);
check(!wasm.inUse(), "the module handed back: the slot is the TypeScript's");
{
  const part = partitionOf(rng(9), 6000, 30, idPool(rng(9)));
  const ids = [311, 245423, 2000];
  check(run(() => findGridLines(part, new Set(ids))).value !== undefined && JSON.stringify(findGridLines(part, new Set(ids))) === JSON.stringify(findGridLinesTs(part, new Set(ids))), "without the module: findGridLines is the TypeScript's");
  check(JSON.stringify(levelsOfPartitions([part], new Set(ids))) === JSON.stringify(levelsOfPartitionsTs([part], new Set(ids))), "without the module: levelsOfPartitions is the TypeScript's");
}
await wasm.use(wasmBytes);

check(failures === 0, `${compared} comparisons, ${failures} failures, ${handed} handed to the TypeScript${firstDiff ? `; first difference ${firstDiff}` : ""}`);
if (failures) process.exit(1);
