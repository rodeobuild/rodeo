// Checks vwx.wasm's byte layer (rust/src/snappy.rs, container.rs, records.rs; ops 40 to 53) against the TypeScript
// (snappy.ts, container.ts, records.ts), to the bit, and the routed functions with and without the module. Run from web/:
//   npx tsx packages/vwx/src/vwxContainerWasm.check.ts </dev/null
//
// Every public sample under VWX_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/vwx, recursively): the whole file
// through readContainer on both sides, every chunk through decompress, the stream back through compress, deflateChunks and
// writeContainer, and the stream through splitRecords, buildTree and joinRecords. Then seeded made-up input (VWX_ROUNDS
// scales it, default 1): random bytes, the same cut short and with bytes changed (every error path), empty input, a 0-length
// chunk, a chunk of exactly 1 MiB, incompressible and all-zero data, and long repeats at every offset Snappy writes.
// Errors are compared by message. A hand-off to the TypeScript (to_typescript) is counted, not failed. A trap or any
// difference fails. Ends with timings: the TypeScript against the module, warm, on the largest sample; with VWX_MB=500
// also on a made-up stream of that many MB (off by default: it takes a few minutes).

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { blockLength, compress, decompress, decompressInto } from "./snappy.ts";
import {
  deflateChunks,
  deflateChunksTs,
  findUnits,
  hasSignature,
  inflateChunks,
  inflateChunksTs,
  readContainer,
  readContainerTs,
  readHead,
  writeContainer,
  writeContainerTs,
} from "./container.ts";
import { buildTree, joinRecords, Rec, splitRecords } from "./records.ts";
import { wasm } from "./wasm.ts";

const t0 = performance.now();
await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));

let compared = 0;
let failures = 0;
const handed = new Map<string, number>();
const shown: string[] = [];

function fail(what: string): void {
  failures++;
  if (shown.length < 15) shown.push(what);
}

function count(label: string): void {
  handed.set(label, (handed.get(label) ?? 0) + 1);
}

/** Waits (a bounded time) for the module to be in use again: a trap leaves it renewing in the background. */
async function ready(): Promise<void> {
  for (let i = 0; i < 200 && !wasm.inUse(); i++) await new Promise((r) => setTimeout(r, 50));
}

/** The TypeScript's value, or its error message. */
function outcome(f: () => unknown): { value?: unknown; error?: string } {
  try {
    return { value: f() };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** The module's result for `op` against the TypeScript's, to the bit (differ), errors by message. */
async function same(label: string, op: number, input: unknown[], ts: () => unknown): Promise<void> {
  compared++;
  if (compared % 2000 === 0) console.log(`${compared} comparisons, ${((performance.now() - t0) / 1000).toFixed(1)} s, at ${label}`);
  await ready();
  let rust: unknown;
  let rustError: string | undefined;
  try {
    rust = wasm.strict(op, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      count(`op ${op}`);
      return;
    }
    rustError = (e as Error).message;
  }
  const want = outcome(ts);
  if (rustError !== undefined || want.error !== undefined) {
    if (rustError !== want.error) fail(`${label}: the module gave ${rustError ?? "a value"}, the TypeScript ${want.error ?? "a value"}`);
    return;
  }
  const d = differ(rust, want.value);
  if (d) fail(`${label}: ${d}`);
}

// ---- seeded made-up input -----------------------------------------------------------------------------------------

/** mulberry32: a seeded generator, so a failure's seed reproduces it. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomBytes(r: () => number, n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (r() * 256) | 0;
  return out;
}

/** Data with copies in it: literal runs, then copies of earlier bytes at offsets and lengths of every kind Snappy writes. */
function copyRich(r: () => number, n: number): Uint8Array {
  const out = new Uint8Array(n);
  let p = 0;
  while (p < n) {
    if (p < 8 || r() < 0.35) {
      const run = Math.min(n - p, 1 + ((r() * 90) | 0));
      for (let k = 0; k < run; k++) out[p++] = (r() * 256) | 0;
    } else {
      const off = 1 + ((r() * Math.min(p, 70000)) | 0);
      const len = Math.min(n - p, 4 + ((r() * 300) | 0));
      for (let k = 0; k < len; k++) {
        out[p] = out[p - off];
        p++;
      }
    }
  }
  return out;
}

/** A stream of made-up records: sizes, owners, kinds, and the odd bad size (every error path of splitRecords). */
function recordStream(r: () => number, count: number): Uint8Array {
  const owners = [0, 0x1000, 0x2000, 0x3000, 0x7fffffff, 0x100000000 - 1];
  const kinds = [0, 0, 2, 3, 11, 21, 31, 94, 0x33];
  const parts: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    const roll = r();
    const size = roll < 0.03 ? (r() * 0x50) | 0 : 0x50 + ((r() * 180) | 0);
    const rec = randomBytes(r, Math.max(size, 0x50));
    const view = new DataView(rec.buffer);
    view.setBigUint64(0, BigInt(size), true);
    rec[0x19] = kinds[(r() * kinds.length) | 0];
    const owner = owners[(r() * owners.length) | 0];
    view.setUint32(0x26, owner >>> 0, true);
    view.setUint32(0x2a, r() < 0.8 ? 0 : (r() * 4) | 0, true);
    parts.push(rec.subarray(0, size));
  }
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function truncated(r: () => number, b: Uint8Array): Uint8Array {
  return b.subarray(0, (r() * (b.length + 1)) | 0);
}

function corrupted(r: () => number, b: Uint8Array): Uint8Array {
  const out = b.slice();
  const flips = 1 + ((r() * 4) | 0);
  for (let k = 0; k < flips && out.length; k++) out[(r() * out.length) | 0] = (r() * 256) | 0;
  return out;
}

const FILES: { name: string; bytes: Uint8Array }[] = [];

// ---- the public samples -------------------------------------------------------------------------------------------

const samplesDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const stride = Math.max(1, Number(process.env.VWX_STRIDE ?? 1));

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(vwx|sta)$/i.test(name)) out.push(p);
  }
  return out;
}

const sampleFiles = walk(samplesDir).filter((_, i) => i % stride === 0);
console.log(`${sampleFiles.length} public samples under ${samplesDir}`);
for (const p of sampleFiles) FILES.push({ name: p.slice(samplesDir.length + 1), bytes: new Uint8Array(readFileSync(p)) });

/** The chunks of a file (its body, from the header) as the chunk list readers see: [u32le size][block] each, whole. */
function bodyOf(bytes: Uint8Array): number | null {
  try {
    return readHead(bytes, bytes.length).body;
  } catch {
    return null;
  }
}

/** Walks a sample's chunks: each one's decompress on both sides, its compress back, and the records of the stream. */
async function checkFile(name: string, bytes: Uint8Array): Promise<void> {
  const body = bodyOf(bytes);
  await same(`${name} readHead`, 46, [bytes, bytes.length], () => readHead(bytes, bytes.length));
  // the same header on a file of about 2 GB and more, whose size it may not hold (fileSize.ts), and with a size field too small to be one
  if (body !== null) {
    const h = bytes.slice(0, body);
    for (const declared of [0, 5000, 2 ** 31 - 1, 3_000_000_000]) {
      new DataView(h.buffer).setUint32(0x54, declared);
      for (const size of [body, 900 << 20, 2 ** 31 - 1, 2 ** 31, 3_000_000_000, 2 ** 32 + 5000, 2 ** 33]) {
        await same(`${name} readHead, ${declared} of ${size} bytes`, 46, [h, size], () => readHead(h, size));
      }
    }
  }
  await same(`${name} hasSignature`, 47, [bytes], () => hasSignature(bytes));
  await same(`${name} readContainer`, 49, [bytes], () => readContainerTs(bytes));
  if (body === null) return;
  const whole = outcome(() => readContainerTs(bytes));
  if (whole.error !== undefined) return;
  const c = whole.value as { header: Uint8Array; raw: Uint8Array; units: string };
  await same(`${name} findUnits`, 48, [c.header], () => findUnits(c.header));

  // every chunk through decompress
  let pos = body;
  let n = 0;
  while (pos + 4 <= bytes.length && n < 100000) {
    const csize = new DataView(bytes.buffer, bytes.byteOffset + pos, 4).getUint32(0, true);
    const at = pos + 4;
    await same(`${name} decompress@${at}`, 40, [bytes, at], () => decompress(bytes, at));
    await same(`${name} blockLength@${at}`, 41, [bytes, at], () => blockLength(bytes, at));
    const end = at + csize;
    if (end > bytes.length || csize === 0) break;
    pos = end;
    n++;
  }

  // the stream back through compress, deflateChunks and writeContainer
  await same(`${name} compress`, 43, [c.raw.subarray(0, 1 << 20)], () => compress(c.raw.subarray(0, 1 << 20)));
  await same(`${name} deflateChunks`, 45, [c.raw], () => deflateChunksTs(c.raw));
  await same(`${name} writeContainer`, 53, [c.header, c.raw], () => writeContainerTs(c.header, c.raw));

  // the chunk run through inflateChunks
  const run = bytes.subarray(body);
  await same(`${name} inflateChunks`, 44, [run, 0, body], () => inflateChunksTs(run, 0, body));

  // the stream through the records
  await checkRecords(`${name} stream`, c.raw);
}

// ---- the records ----------------------------------------------------------------------------------------------------

/** splitRecords's sizes, buildTree's parents and joinRecords, on one stream. */
async function checkRecords(label: string, stream: Uint8Array): Promise<void> {
  await same(`${label} splitRecords`, 50, [stream], () => Float64Array.from(splitRecords(stream), (r) => r.size));
  let recs: Rec[];
  try {
    recs = splitRecords(stream);
  } catch {
    return; // the split's error is checked above
  }
  if (recs.length === 0) return;
  const lo = Uint32Array.from(recs, (r) => r.ownerLo);
  const hi = Uint32Array.from(recs, (r) => r.ownerHi);
  const kind = Uint32Array.from(recs, (r) => r.kind);
  await same(`${label} treeParents`, 51, [lo, hi, kind], () => {
    const rs = splitRecords(stream);
    buildTree(rs);
    return Int32Array.from(rs, (r) => (r.parent ? r.parent.index : -1));
  });
  const copies = recs.map((r) => r.data.slice());
  await same(`${label} joinRecords`, 52, [copies], () => joinRecords(splitRecords(stream)));
}

// ---- the made-up cases ------------------------------------------------------------------------------------------------

const ROUNDS = Math.max(1, Number(process.env.VWX_ROUNDS ?? 1));

async function madeUp(): Promise<void> {
  const seeds = 60 * ROUNDS;
  for (let seed = 1; seed <= seeds; seed++) {
    const r = rng(seed * 7919);
    // Snappy blocks: random, copy-rich, all-zero, incompressible, and sizes around the block limits
    const sizes = [0, 1, 2, 3, 4, 5, 59, 60, 61, 255, 256, 257, 1000, 4097, 65535, 65536, 65537, 1 << 20, (1 << 20) + 1];
    const n = sizes[seed % sizes.length];
    const kinds = [randomBytes(r, n), copyRich(r, n), new Uint8Array(n), copyRich(r, Math.min(n, 3000))];
    for (const raw of kinds) {
      const block = compress(raw);
      await same(`block ${seed} ${raw.length}`, 43, [raw], () => compress(raw));
      await same(`decompress ${seed} ${raw.length}`, 40, [block, 0], () => decompress(block, 0));
      await same(`blockLength ${seed}`, 41, [block, 0], () => blockLength(block, 0));
      await same(`decompressInto ${seed} ${raw.length}`, 42, [block, 0, raw.length], () => {
        const out = new Uint8Array(raw.length);
        const end = decompressInto(block, 0, out);
        return { data: out, end };
      });
      const cut = truncated(r, block);
      await same(`truncated block ${seed}`, 40, [cut, 0], () => decompress(cut, 0));
      const bad = corrupted(r, block);
      await same(`corrupt block ${seed}`, 40, [bad, 0], () => decompress(bad, 0));
    }
    // random bytes as a block: every error path of the tags
    const junk = randomBytes(r, 1 + ((r() * 300) | 0));
    await same(`junk ${seed}`, 40, [junk, 0], () => decompress(junk, 0));
    await same(`junk into ${seed}`, 42, [junk, 0, 40], () => {
      const out = new Uint8Array(40);
      const end = decompressInto(junk, 0, out);
      return { data: out, end };
    });
    await same(`junk length ${seed}`, 41, [junk, 0], () => blockLength(junk, 0));
  }

  // every offset Snappy writes a copy at, and every length: long repeats
  const offsets = [1, 2, 3, 4, 5, 7, 8, 11, 12, 63, 64, 65, 255, 256, 257, 2047, 2048, 2049, 4095, 4096, 65535, 65536];
  const lengths = [4, 5, 11, 12, 60, 64, 65, 68, 100, 1000];
  for (const off of offsets) {
    for (const len of lengths) {
      const r = rng(off * 1000 + len);
      const head = randomBytes(r, off);
      const raw = new Uint8Array(off + len * 2 + 8);
      raw.set(head, 0);
      for (let i = off; i < raw.length; i++) raw[i] = raw[i - off];
      await same(`repeat off ${off} len ${len}`, 43, [raw], () => compress(raw));
      const block = compress(raw);
      await same(`repeat decode off ${off} len ${len}`, 40, [block, 0], () => decompress(block, 0));
    }
  }

  // chunk runs: whole, cut short, changed, with the first number and offset of a file
  for (let seed = 1; seed <= 40 * ROUNDS; seed++) {
    const r = rng(seed * 104729);
    const raws = [randomBytes(r, (r() * 3000) | 0), copyRich(r, (r() * 2_500_000) | 0), new Uint8Array((1 << 20) + ((seed % 2) ? 0 : 1))];
    for (const raw of raws) {
      const chunks = deflateChunksTs(raw);
      const first = (r() * 1000) | 0;
      const at = (r() * 1e6) | 0;
      await same(`inflate ${seed}`, 44, [chunks, first, at], () => inflateChunksTs(chunks, first, at));
      await same(`deflate ${seed}`, 45, [raw], () => deflateChunksTs(raw));
      const cut = truncated(r, chunks);
      await same(`inflate cut ${seed}`, 44, [cut, first, at], () => inflateChunksTs(cut, first, at));
      const bad = corrupted(r, chunks);
      await same(`inflate corrupt ${seed}`, 44, [bad, first, at], () => inflateChunksTs(bad, first, at));
    }
  }

  // the chunk edge cases by hand: empty input, a 0-length chunk, a chunk whose block is empty, a chunk with a truncated size
  const edges: Uint8Array[] = [
    new Uint8Array(0),
    Uint8Array.of(0, 0, 0, 0),
    Uint8Array.of(1, 0, 0, 0, 0),
    Uint8Array.of(2, 0, 0, 0, 0, 0),
    Uint8Array.of(3, 0, 0, 0, 1),
    Uint8Array.of(1, 0),
    Uint8Array.of(9, 0, 0, 0, 0x80),
    Uint8Array.of(5, 0, 0, 0, 0x04, 0x00, 0x00, 0x00, 0x00),
  ];
  for (const e of edges) {
    await same(`edge inflate ${e.length}`, 44, [e, 0, 0], () => inflateChunksTs(e, 0, 0));
    await same(`edge deflate ${e.length}`, 45, [e], () => deflateChunksTs(e));
  }
  await same("deflate empty", 45, [new Uint8Array(0)], () => deflateChunksTs(new Uint8Array(0)));

  // record streams: made up, cut short and changed
  for (let seed = 1; seed <= 40 * ROUNDS; seed++) {
    const r = rng(seed * 15485863);
    const stream = recordStream(r, (r() * 120) | 0);
    await checkRecords(`records ${seed}`, stream);
    await checkRecords(`records cut ${seed}`, truncated(r, stream));
    await checkRecords(`records bad ${seed}`, corrupted(r, stream));
  }
  // joinRecords on records shorter than their size field (the TypeScript refuses them)
  await same("join short record", 52, [[Uint8Array.of(1, 2, 3)]], () => joinRecords([new Rec(Uint8Array.of(1, 2, 3))]));

  // made-up files: a real header with made-up chunks (the sizes it declares are right), then cut and changed
  let fileCases = 0;
  for (const f of FILES.slice(0, 13)) {
    const body = bodyOf(f.bytes);
    if (body === null) continue;
    for (let seed = 1; seed <= 4 * ROUNDS; seed++) {
      const r = rng(seed * 31337 + fileCases);
      fileCases++;
      const header = f.bytes.slice(0, body);
      const raw = seed % 2 ? copyRich(r, (r() * 200000) | 0) : randomBytes(r, (r() * 5000) | 0);
      const file = writeContainerTs(header, raw);
      await same(`made-up file ${seed}`, 49, [file], () => readContainerTs(file));
      const cut = truncated(r, file);
      await same(`made-up file cut ${seed}`, 49, [cut], () => readContainerTs(cut));
      const bad = corrupted(r, file);
      await same(`made-up file corrupt ${seed}`, 49, [bad], () => readContainerTs(bad));
    }
  }
  // headers: a made-up one, and cut short
  for (let seed = 1; seed <= 30 * ROUNDS; seed++) {
    const r = rng(seed * 2654435761 >>> 0);
    const h = randomBytes(r, (r() * 0x200) | 0);
    await same(`readHead junk ${seed}`, 46, [h, h.length], () => readHead(h, h.length));
    await same(`readHead size ${seed}`, 46, [h, (r() * 1e6) | 0], () => readHead(h, (r() * 1e6) | 0));
    await same(`hasSignature junk ${seed}`, 47, [h], () => hasSignature(h));
    await same(`findUnits junk ${seed}`, 48, [h], () => findUnits(h));
  }
}

// ---- the routed functions, with the module and without it ------------------------------------------------------------

/** container.ts's functions give the same bytes with the module in use and with the TypeScript alone. */
async function routedAgree(label: string, bytes: Uint8Array, call: (b: Uint8Array) => unknown, ts: (b: Uint8Array) => unknown): Promise<void> {
  await ready();
  const withModule = outcome(() => call(bytes));
  const plain = outcome(() => ts(bytes));
  if (withModule.error !== plain.error) fail(`${label}: routed error ${withModule.error} is not ${plain.error}`);
  else if (withModule.error === undefined) {
    const d = differ(withModule.value, plain.value);
    if (d) fail(`${label} routed: ${d}`);
  }
  // with the module taken away: the routed function is the TypeScript's
  const mod = readFileSync(new URL("../vwx.wasm", import.meta.url));
  await wasm.use(null);
  const without = outcome(() => call(bytes));
  await wasm.use(mod);
  await ready();
  if (without.error !== plain.error) fail(`${label}: without the module ${without.error} is not ${plain.error}`);
  else if (without.error === undefined) {
    const d = differ(without.value, plain.value);
    if (d) fail(`${label} without the module: ${d}`);
  }
}

async function routed(): Promise<void> {
  const r = rng(99);
  const raw = copyRich(r, 2_500_000);
  const chunks = deflateChunksTs(raw);
  await routedAgree("inflateChunks", chunks, (b) => inflateChunks(b, 0, 0), (b) => inflateChunksTs(b, 0, 0));
  await routedAgree("deflateChunks", raw, (b) => deflateChunks(b), (b) => deflateChunksTs(b));
  await routedAgree("inflateChunks corrupt", corrupted(r, chunks), (b) => inflateChunks(b, 0, 0), (b) => inflateChunksTs(b, 0, 0));
  const sample = FILES[0];
  if (sample) {
    await routedAgree(`readContainer ${sample.name}`, sample.bytes, (b) => readContainer(b), (b) => readContainerTs(b));
    const body = bodyOf(sample.bytes);
    if (body !== null) {
      const c = readContainerTs(sample.bytes);
      await routedAgree(`writeContainer ${sample.name}`, c.raw, (b) => writeContainer(c.header, b), (b) => writeContainerTs(c.header, b));
    }
  }
}

// ---- timings --------------------------------------------------------------------------------------------------------

/** Two runs, the second kept: warm. */
function warm(f: () => unknown): number {
  f();
  const a = performance.now();
  f();
  return performance.now() - a;
}

function timeAgainst(label: string, ts: () => unknown, module: () => unknown): void {
  const tsMs = warm(ts);
  const modMs = warm(module);
  console.log(`${label}: TypeScript ${tsMs.toFixed(0)} ms, module ${modMs.toFixed(0)} ms`);
}

function timings(): void {
  // the largest sample whose body is Snappy chunks (an older layout is converted, not chunked)
  const snappy = [...FILES]
    .filter((f) => {
      const o = outcome(() => readContainerTs(f.bytes));
      return o.error === undefined && (o.value as { converted: unknown }).converted === null;
    })
    .sort((a, b) => b.bytes.length - a.bytes.length);
  const largest = snappy[0];
  if (!largest) return;
  const bytes = largest.bytes;
  const body = bodyOf(bytes);
  if (body === null) return;
  console.log(`largest sample: ${largest.name}, ${(bytes.length / 1048576).toFixed(1)} MB`);
  const run = bytes.subarray(body);
  const raw = readContainerTs(bytes).raw;
  const header = bytes.slice(0, body);
  timeAgainst("readContainer (whole file)", () => readContainerTs(bytes), () => readContainer(bytes));
  timeAgainst("inflateChunks (chunk run)", () => inflateChunksTs(run, 0, body), () => inflateChunks(run, 0, body));
  timeAgainst("deflateChunks (stream)", () => deflateChunksTs(raw), () => deflateChunks(raw));
  timeAgainst("writeContainer", () => writeContainerTs(header, raw), () => writeContainer(header, raw));
  // routed as it would be: the module gives the sizes, the TypeScript makes the Rec objects from them
  timeAgainst(
    "splitRecords (module sizes, TypeScript records)",
    () => splitRecords(raw).length,
    () => {
      const sizes = wasm.call(50, [raw]) as Float64Array;
      const out: Rec[] = [];
      let pos = 0;
      for (const s of sizes) {
        out.push(new Rec(raw.slice(pos, pos + s), out.length));
        pos += s;
      }
      return out.length;
    },
  );
  // the record pieces alone, on the records already cut: joinRecords, and buildTree's stack walk (the module's parents,
  // with the TypeScript's loop that hangs each record on its parent; the children lists are the TypeScript's either way)
  const recs = splitRecords(raw);
  const copies = recs.map((r) => r.data.slice());
  timeAgainst(
    "joinRecords alone",
    () => joinRecords(recs),
    () => wasm.call(52, [copies]),
  );
  const lo = Uint32Array.from(recs, (r) => r.ownerLo);
  const hi = Uint32Array.from(recs, (r) => r.ownerHi);
  const kind = Uint32Array.from(recs, (r) => r.kind);
  timeAgainst(
    "buildTree alone",
    () => buildTree(recs),
    () => {
      const p = wasm.call(51, [lo, hi, kind]) as Int32Array;
      for (let i = 0; i < recs.length; i++) recs[i].parent = p[i] >= 0 ? recs[p[i]] : null;
      return p;
    },
  );
}

/** A made-up stream of `mb` megabytes: copy-rich, the way records repeat, then deflated both ways. */
function bigTiming(mb: number): void {
  const r = rng(500);
  const raw = copyRich(r, mb << 20);
  console.log(`made-up stream: ${mb} MB`);
  const chunks = deflateChunksTs(raw);
  // the bytes, both ways, before the timing counts
  const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && Buffer.compare(a, b) === 0;
  compared += 2;
  if (!sameBytes(deflateChunks(raw), chunks)) fail(`deflateChunks ${mb} MB: the module's bytes differ`);
  if (!sameBytes(inflateChunks(chunks, 0, 0), raw)) fail(`inflateChunks ${mb} MB: the module's bytes differ`);
  timeAgainst(`deflateChunks ${mb} MB`, () => deflateChunksTs(raw), () => deflateChunks(raw));
  timeAgainst(`inflateChunks ${mb} MB`, () => inflateChunksTs(chunks, 0, 0), () => inflateChunks(chunks, 0, 0));
}

// ---- run ------------------------------------------------------------------------------------------------------------

for (const f of FILES) await checkFile(f.name, f.bytes);
await madeUp();
await routed();
const bigMb = Number(process.env.VWX_MB ?? 0);
if (failures === 0) timings();
if (bigMb > 0 && failures === 0) bigTiming(bigMb);

console.log(`${compared} comparisons, ${failures} differences`);
if (handed.size) console.log(`handed to the TypeScript: ${[...handed].map(([k, v]) => `${k} ${v}`).join(", ")}`);
for (const s of shown) console.log(`  ${s}`);
console.log(failures === 0 ? `ok, ${((performance.now() - t0) / 1000).toFixed(1)} s` : `FAIL, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
if (failures) process.exit(1);
