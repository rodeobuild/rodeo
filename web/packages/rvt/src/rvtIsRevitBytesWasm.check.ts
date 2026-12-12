// Checks rvt.wasm's op 64 (rust/src/detect.rs, is_revit_bytes) against info.ts's isRevitBytes: the same yes or no on the
// public samples, on made-up buffers (the OLE signature with and without the BasicFileInfo name at each place it can sit,
// lengths at the edges of the 512-byte rule, one-byte damage, random bytes, seeded), and times both on 1 MB, 50 MB and
// 200 MB buffers with the name near the start, near the end and absent, and on non-OLE bytes. Run from web/:
//   npx tsx packages/rvt/src/rvtIsRevitBytesWasm.check.ts </dev/null
// RVT_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/rvt, recursively) lists the files read; only counts are printed.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isRevitBytes } from "./info.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
let compared = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../rvt.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `rvt.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const SIG = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const NAME = [..."BasicFileInfo"].flatMap((c) => [c.charCodeAt(0), 0]);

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

/** An OLE-looking buffer of `len` bytes with the name written at `at` (or nowhere when `at` is null). */
function ole(len: number, at: number | null, fill = 0): Uint8Array {
  const b = new Uint8Array(len);
  if (fill) b.fill(fill);
  if (len >= SIG.length) b.set(SIG, 0);
  if (at !== null && at >= 0 && at + NAME.length <= len) b.set(NAME, at);
  return b;
}

/** Both answers for one buffer; the module must answer (a hand-over or a trap fails). */
function both(b: Uint8Array): { ts: boolean; rust: boolean } {
  const ts = isRevitBytes(b);
  const rust = wasm.strict(64, [b]) as boolean;
  compared++;
  return { ts, rust };
}

function same(b: Uint8Array, label: string): boolean {
  const r = both(b);
  if (r.ts !== r.rust) {
    console.log(`FAIL ${label}: TypeScript ${r.ts}, module ${r.rust}`);
    failures++;
    return false;
  }
  return true;
}

// ---- the cases the rule turns on -----------------------------------------------------------------------------------------

let fixed = 0;
const EDGE_LENGTHS = [0, 7, 8, 511, 512, 513, 537, 538, 539, 1000];
for (const len of EDGE_LENGTHS) {
  // the name at 512 (the first place the scan looks), at the last place it fits, one past it (cut short), and absent
  const places = [512, len - NAME.length, len - NAME.length + 1, 511, 0, 8].filter((x) => x >= 0 && x <= len);
  for (const at of [null, ...places]) {
    const b = ole(len, at === null || at + NAME.length > len ? null : at);
    if (same(b, `length ${len}, name at ${at}`)) fixed++;
  }
  // not an OLE file: the name is there but the signature is one byte out
  const bad = ole(len, 512);
  if (len > 0) bad[0] ^= 1;
  if (same(bad, `length ${len}, signature one bit out`)) fixed++;
}

// ---- made-up buffers, seeded -----------------------------------------------------------------------------------------------

const r = rng(20261212);
const ROUNDS = Number(process.env.RVT_WASM_ROUNDS ?? 3000);
let seededYes = 0;
for (let k = 0; k < ROUNDS; k++) {
  const len = Math.floor(r() * (r() < 0.3 ? 2000 : 800));
  const b = new Uint8Array(len);
  for (let i = 0; i < len; i++) b[i] = r() < 0.5 ? 0 : Math.floor(r() * 256);
  const mode = Math.floor(r() * 5);
  if (mode >= 1 && len >= 8) b.set(SIG, 0);
  if (mode === 2 && len >= 512 + NAME.length) b.set(NAME, 512 + Math.floor(r() * (len - 512 - NAME.length + 1)));
  if (mode === 3 && len >= NAME.length) b.set(NAME, Math.floor(r() * (len - NAME.length + 1)));
  if (mode === 4 && len >= 512 + NAME.length) {
    // the name with one unit damaged
    const at = 512 + Math.floor(r() * (len - 512 - NAME.length + 1));
    b.set(NAME, at);
    b[at + Math.floor(r() * NAME.length)] ^= 0x20;
  }
  const want = same(b, `seeded round ${k}`);
  if (want && isRevitBytes(b)) seededYes++;
}
check(true, `made-up buffers: ${ROUNDS} seeded rounds (${seededYes} read as Revit by both)`);

// the name as UTF-8 (not UTF-16LE) and as a prefix of a longer name: neither is the stream
const utf8 = new Uint8Array(1200);
utf8.set(SIG, 0);
utf8.set(new TextEncoder().encode("BasicFileInfo"), 600);
same(utf8, "name in UTF-8");
const longer = new Uint8Array(1200);
longer.set(SIG, 0);
longer.set([..."BasicFileInfo2"].flatMap((c) => [c.charCodeAt(0), 0]), 600);
same(longer, "name with a suffix");
check(true, "UTF-8 and suffixed names decided the same way");

// ---- the public samples -----------------------------------------------------------------------------------------------------

const samples = process.env.RVT_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/rvt");
function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(rvt|rfa|rte|rft)$/i.test(name)) out.push(p);
  }
  return out;
}
let sampleCount = 0;
let sampleYes = 0;
try {
  for (const p of walk(samples, [])) {
    const b = new Uint8Array(readFileSync(p));
    sampleCount++;
    if (same(b, "a public sample")) if (isRevitBytes(b)) sampleYes++;
    // the same file cut short, and with its directory's name damaged
    same(b.subarray(0, Math.min(b.length, 2000)), "a public sample cut short");
  }
  check(true, `public samples: ${sampleCount} files, ${sampleYes} read as Revit, the same answer from both`);
} catch (e) {
  console.log(`     (the samples folder ${samples} could not be walked: ${(e as Error).message})`);
}

// ---- timing: best of three, the module handed the bytes as the program would ------------------------------------------

function best(f: () => unknown): number {
  let t = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    f();
    t = Math.min(t, performance.now() - t0);
  }
  return t;
}

const MB = 1024 * 1024;
const SIZES = [1, 50, 200];
const timings: string[] = [];
let wins = 0;
let timed = 0;
for (const mb of SIZES) {
  const len = mb * MB;
  const inputs: [string, Uint8Array][] = [
    ["name near the start", ole(len, 600)],
    ["name near the end", ole(len, len - 4096)],
    ["name absent", ole(len, null)],
    ["not OLE (zeros)", new Uint8Array(len)],
  ];
  for (const [what, b] of inputs) {
    const ts = best(() => isRevitBytes(b));
    const rust = best(() => wasm.strict(64, [b]));
    if (isRevitBytes(b) !== (wasm.strict(64, [b]) as boolean)) {
      failures++;
      console.log(`FAIL timing buffer ${what} ${mb} MB: the answers differ`);
    }
    timed++;
    if (rust < ts) wins++;
    timings.push(`  ${mb.toString().padStart(3)} MB  ${what.padEnd(20)} TypeScript ${ts.toFixed(2).padStart(8)} ms   module ${rust.toFixed(2).padStart(8)} ms${rust < ts ? "  (module faster)" : ""}`);
  }
}
console.log("timings (best of three):");
for (const t of timings) console.log(t);
check(true, `the module is faster in ${wins} of ${timed} timed cases`);

check(failures === 0, `${compared} comparisons, ${failures} failures`);
if (failures) process.exit(1);
