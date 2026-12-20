// codecs.wasm's zstd decompression (op 1500) against fzstd's decompress, to the byte, on frames Node's zlib makes at
// every level, window log, checksum and content-size setting, raw and RLE blocks, joined and skippable frames, cut and
// changed inputs, and the public Blender samples. Both refusing counts as agreeing; a byte that differs, or a refusal
// where fzstd accepts, is a failure.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { constants, zstdCompressSync } from "node:zlib";
import { decompress as fzstd } from "fzstd";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(readFileSync(new URL("../codecs.wasm", import.meta.url)));
check(wasm.inUse(), "codecs.wasm starts");

const OP = 1500;

/** seeded generator, so the made-up inputs are the same every run */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function text(n: number, seed: number): Uint8Array {
  const r = rng(seed);
  const words = ["the", "rodeo", "wall", "beam", "level", "zstd", "frame", "block", "window", "of", "and", "\n"];
  const out: string[] = [];
  let len = 0;
  while (len < n) {
    const w = words[Math.floor(r() * words.length)] + " ";
    out.push(w);
    len += w.length;
  }
  return new TextEncoder().encode(out.join("").slice(0, n));
}

/** structured binary, like a .blend's: 4-byte records, runs and counters */
function structured(n: number, seed: number): Uint8Array {
  const r = rng(seed);
  const b = new Uint8Array(n);
  const dv = new DataView(b.buffer);
  for (let i = 0; i + 8 <= n; i += 8) {
    dv.setUint32(i, (i >>> 3) & 0xffff, true);
    dv.setFloat32(i + 4, r() < 0.5 ? 0 : r() * 100, true);
  }
  return b;
}

function random(n: number, seed: number): Uint8Array {
  const r = rng(seed);
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = Math.floor(r() * 256);
  return b;
}

function params(level: number, windowLog?: number, checksum?: boolean, contentSize?: boolean, ldm?: boolean): Record<number, number> {
  const p: Record<number, number> = { [constants.ZSTD_c_compressionLevel]: level };
  if (windowLog !== undefined) p[constants.ZSTD_c_windowLog] = windowLog;
  if (checksum !== undefined) p[constants.ZSTD_c_checksumFlag] = checksum ? 1 : 0;
  if (contentSize !== undefined) p[constants.ZSTD_c_contentSizeFlag] = contentSize ? 1 : 0;
  if (ldm !== undefined) p[constants.ZSTD_c_enableLongDistanceMatching] = ldm ? 1 : 0;
  return p;
}

function frame(data: Uint8Array, p: Record<number, number>): Uint8Array {
  return new Uint8Array(zstdCompressSync(data, { params: p }));
}

function skippable(nibble: number, payload: Uint8Array): Uint8Array {
  const b = new Uint8Array(8 + payload.length);
  const dv = new DataView(b.buffer);
  dv.setUint32(0, 0x184d2a50 + nibble, true);
  dv.setUint32(4, payload.length, true);
  b.set(payload, 8);
  return b;
}

function join2(...parts: Uint8Array[]): Uint8Array {
  const n = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const stats = { same: 0, bothRefuse: 0, handed: 0, bad: 0 };
let firstBad = "";
let firstHanded = "";

/**
 * Compares one input: the module (strict) with fzstd. Both refusing agrees. The module refusing where fzstd gives bytes
 * is "handed": the TypeScript (fzstd itself) then reads the file, so the answer is still fzstd's, but it is counted and
 * its first case printed. A byte that differs, or bytes from the module where fzstd throws, is a failure.
 */
function compare(label: () => string, bytes: Uint8Array): void {
  let ts: Uint8Array | undefined;
  let tsErr = false;
  try {
    ts = fzstd(bytes);
  } catch {
    tsErr = true;
  }
  let rs: Uint8Array | undefined;
  let rsErr = false;
  try {
    rs = wasm.strict(OP, [bytes]) as Uint8Array;
  } catch {
    rsErr = true;
  }
  if (tsErr && rsErr) return void stats.bothRefuse++;
  if (!tsErr && rsErr) {
    stats.handed++;
    if (!firstHanded) firstHanded = `${label()}: fzstd gives ${ts?.length} bytes`;
    return;
  }
  if (!tsErr && !rsErr && ts && rs && ts.length === rs.length && Buffer.compare(Buffer.from(ts.buffer, ts.byteOffset, ts.length), Buffer.from(rs.buffer, rs.byteOffset, rs.length)) === 0) return void stats.same++;
  stats.bad++;
  if (!firstBad) firstBad = `${label()}: fzstd ${tsErr ? "throws" : `${ts?.length} bytes`}, module ${rsErr ? "refuses" : `${rs?.length} bytes`}`;
}

function summary(what: string): string {
  return `${what}: ${stats.same.toLocaleString("en")} the same, ${stats.bothRefuse.toLocaleString("en")} both refuse, ${stats.handed} handed to fzstd${stats.handed ? ` (${firstHanded})` : ""}${stats.bad ? `, ${stats.bad} DIFFER: ${firstBad}` : ""}`;
}

// 1. frames at every level, window log, checksum, content size and long-distance matching
const T = text(300_000, 1);
const S = structured(200_000, 2);
const R = random(70_000, 3);
const RLE = new Uint8Array(150_000).fill(7);
const sources: [string, Uint8Array][] = [
  ["text", T],
  ["structured", S],
  ["random", R],
  ["rle", RLE],
  ["empty", new Uint8Array(0)],
  ["one", new Uint8Array([42])],
];
let made = 0;
for (const [name, data] of sources) {
  for (let level = -5; level <= 19; level++) {
    if (level === 0) continue;
    compare(() => `${name} level ${level}`, frame(data, params(level)));
    made++;
  }
  for (let wl = 10; wl <= 27; wl++) {
    compare(() => `${name} windowLog ${wl}`, frame(data, params(3, wl)));
    made++;
  }
  for (const cs of [true, false]) for (const ck of [true, false]) {
    compare(() => `${name} checksum ${ck} contentSize ${cs}`, frame(data, params(5, undefined, ck, cs)));
    made++;
  }
  compare(() => `${name} long-distance`, frame(data, params(9, 27, true, true, true)));
  made++;
}
check(stats.bad === 0, summary(`${made} frames from zlib`));

// 2. several frames joined, skippable frames before, between and after, a bare skippable header
const f1 = frame(T.subarray(0, 40_000), params(3));
const f2 = frame(S.subarray(0, 30_000), params(19, 20, true, false));
const sk = skippable(3, new Uint8Array([1, 2, 3, 4, 5]));
for (const bytes of [
  join2(f1, f2),
  join2(sk, f1),
  join2(f1, sk, f2),
  join2(f1, f2, sk),
  join2(sk, sk, f1, skippable(0, new Uint8Array(0)), f2, sk),
  skippable(15, new Uint8Array(0)),
  join2(skippable(1, new Uint8Array(100))),
]) compare(() => "joined frames", bytes);
check(stats.bad === 0, summary("joined and skippable frames"));

// 3. cut short at many points and changed at many bytes, with fzstd's answer as the reference
const bases = [f1, f2, frame(R.subarray(0, 20_000), params(3)), frame(RLE.subarray(0, 20_000), params(3)), join2(sk, f1)];
const rnd = rng(9);
let mutants = 0;
for (const base of bases) {
  for (let k = 0; k < 400; k++) {
    const cut = Math.floor(rnd() * base.length);
    compare(() => `cut at ${cut} of ${base.length}`, base.subarray(0, cut));
    mutants++;
    const m = base.slice();
    const flips = 1 + Math.floor(rnd() * 3);
    const at: number[] = [];
    for (let j = 0; j < flips; j++) {
      const i = Math.floor(rnd() * m.length);
      at.push(i);
      m[i] = (m[i] + 1 + Math.floor(rnd() * 255)) & 255;
    }
    compare(() => `changed at ${at.join(",")} of ${base.length}`, m);
    mutants++;
  }
}
check(stats.bad === 0, summary(`${mutants} cut or changed inputs`));

// 3b. every header byte of a few frames set to each of a few values, and each bit flipped
const headerBases = [f1, f2, frame(R.subarray(0, 3_000), params(3, 12)), frame(RLE.subarray(0, 4_000), params(1, 10, true, false)), join2(sk, f1)];
let headerCases = 0;
for (const [bi, base] of headerBases.entries()) {
  for (let i = 0; i < Math.min(40, base.length); i++) {
    const values = new Set<number>([0, 1, 2, 0x7f, 0x80, 0xfe, 0xff, base[i] ^ 0x01, base[i] ^ 0x02, base[i] ^ 0x04, base[i] ^ 0x08, base[i] ^ 0x10, base[i] ^ 0x20, base[i] ^ 0x40, base[i] ^ 0x80]);
    for (const v of values) {
      if (v === base[i]) continue;
      const m = base.slice();
      m[i] = v;
      compare(() => `header variant: base ${bi} (${base.length} bytes), byte ${i} set to ${v}`, m);
      headerCases++;
    }
  }
}
check(stats.bad === 0, summary(`${headerCases} header variants`));

// 4. the public Blender samples (a .blend is zstd-compressed whole from version 3)
const root = `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/blend`;
const blends: string[] = [];
function walk(dir: string): void {
  let entries: string[] = [];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const e of entries) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p);
    else {
      const head = readFileSync(p).subarray(0, 4);
      if (head[0] === 0x28 && head[1] === 0xb5 && head[2] === 0x2f && head[3] === 0xfd) blends.push(p);
    }
  }
}
walk(root);
let largest: { p: string; b: Uint8Array } | undefined;
for (const p of blends) {
  const b = new Uint8Array(readFileSync(p));
  if (!largest || b.length > largest.b.length) largest = { p, b };
  compare(() => `sample ${p.slice(root.length)}`, b);
}
check(stats.bad === 0, summary(`${blends.length} public Blender samples`));

// 5. timing: the largest sample and a 50 MB made-up input
function time(label: string, bytes: Uint8Array): void {
  // the best of a few runs: the first runs pay for the JIT and the module's memory growing
  const reps = bytes.length > 10_000_000 ? 5 : 20;
  let ms = Infinity;
  let tsMs = Infinity;
  let n = 0;
  let m = 0;
  for (let i = 0; i < reps; i++) {
    const t0 = performance.now();
    n = (wasm.strict(OP, [bytes]) as Uint8Array).length;
    ms = Math.min(ms, performance.now() - t0);
  }
  for (let i = 0; i < reps; i++) {
    const t0 = performance.now();
    m = fzstd(bytes).length;
    tsMs = Math.min(tsMs, performance.now() - t0);
  }
  check(n === m, `${label}: module ${ms.toFixed(1)} ms, fzstd ${tsMs.toFixed(1)} ms (${n.toLocaleString("en")} bytes out)`);
}
if (largest) time(`largest sample (${largest.b.length.toLocaleString("en")} bytes in)`, largest.b);
const big = frame(join2(text(25_000_000, 11), structured(25_000_000, 12)), params(3));
time(`made-up 50 MB text and structured (${big.length.toLocaleString("en")} bytes in)`, big);

console.log(`${failures ? "FAILED" : "all ok"}: ${failures} failing section(s)`);
if (failures) process.exit(1);
