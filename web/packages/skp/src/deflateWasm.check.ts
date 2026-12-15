// Checks skp.wasm's deflate (rust/src/deflate.rs, operation 9) against fflate's deflateSync with the same level, to the bit.
// Run from web/ (inside a 120 s limit):
//   node --expose-gc --import tsx packages/skp/src/deflateWasm.check.ts
// The inputs: the boundary sizes (0 B to 8 MB around every block cut and window edge), then seeded random buffers of mixed
// entropy (uniform bytes, a few symbols, words, repeated blocks with changes, long runs and mixtures of those), sizes from
// 0 B to 8 MB (log-uniform), at levels 0, 1, 6 and 9 (the levels openskp's zip uses are 0, 1 and 9). SKP_DEFLATE_N sets the
// random count (default 1000). Every byte must match; the first difference is printed.

import { readFileSync } from "node:fs";
import { deflateSync } from "fflate";
import { wasm } from "./wasm.ts";
import { deflateRust } from "./zipRust.ts";
import { NO_WASM } from "@rodeo.build/format";

const N = Number(process.env.SKP_DEFLATE_N ?? 1000);
const MAX = 8 * 1024 * 1024;

/** a seeded generator (mulberry32): the same inputs every run */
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

const WORDS = ["the", "wall", "level", "door", "window", "beam", "roof", "slab", "stair", "column", "grid", "axis", "plan", "\n", "1200", "0.25", "ÿ"];

/** one buffer of the given kind and size */
function make(kind: number, size: number, r: () => number): Uint8Array {
  const out = new Uint8Array(size);
  switch (kind) {
    case 0: // uniform bytes
      for (let i = 0; i < size; i++) out[i] = (r() * 256) | 0;
      break;
    case 1: { // a few symbols
      const k = 2 + ((r() * 14) | 0);
      const alpha = Uint8Array.from({ length: k }, () => (r() * 256) | 0);
      for (let i = 0; i < size; i++) out[i] = alpha[(r() * k) | 0];
      break;
    }
    case 2: { // words
      let at = 0;
      while (at < size) {
        const w = new TextEncoder().encode(WORDS[(r() * WORDS.length) | 0] + " ");
        for (let i = 0; i < w.length && at < size; i++) out[at++] = w[i];
      }
      break;
    }
    case 3: { // a block repeated with changes
      const blk = Math.max(1, Math.min(size, 1 + ((r() * 5000) | 0)));
      const base = make(0, blk, r);
      for (let i = 0; i < size; i++) out[i] = r() < 0.02 ? (r() * 256) | 0 : base[i % blk];
      break;
    }
    case 4: // long runs of one byte, changed now and then
      for (let i = 0; i < size; ) {
        const run = 1 + ((r() * 2000) | 0);
        const v = (r() * 256) | 0;
        for (let j = 0; j < run && i < size; j++) out[i++] = v;
      }
      break;
    default: { // mixture of the above, in segments
      let at = 0;
      while (at < size) {
        const seg = Math.min(size - at, 1 + ((r() * size) / 3) | 0);
        out.set(make(((r() * 4) | 0), seg, r), at);
        at += seg;
      }
    }
  }
  return out;
}

let failures = 0;
let total = 0;
let fallbacks = 0;

async function waitInUse(): Promise<void> {
  // a trapped instance restarts in the background (format's wasm.ts): wait for it before the next call
  for (let i = 0; i < 1000 && !wasm.inUse(); i++) await new Promise((r) => setTimeout(r, 10));
}

async function compare(data: Uint8Array, level: number, label: string): Promise<void> {
  total++;
  await waitInUse();
  const want = deflateSync(data, { level: level as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 });
  const got = deflateRust(data, level);
  if (got === NO_WASM) {
    fallbacks++;
    failures++;
    console.log(`FAIL ${label}: the module handed back (level ${level}, ${data.length} bytes)`);
    return;
  }
  let same = want.length === got.length;
  let at = -1;
  if (same) {
    for (let i = 0; i < want.length; i++) {
      if (want[i] !== got[i]) {
        at = i;
        same = false;
        break;
      }
    }
  }
  if (!same) {
    failures++;
    console.log(`FAIL ${label}: level ${level}, ${data.length} bytes: fflate ${want.length} bytes, module ${got.length} bytes${at >= 0 ? `, first difference at byte ${at}` : ""}`);
  }
}

async function main(): Promise<void> {
  await wasm.use(readFileSync(new URL("../skp.wasm", import.meta.url)));
  if (!wasm.inUse()) throw new Error("skp.wasm is not in use");
  const t0 = Date.now();

  // the boundaries: block cuts (7000 matches, 24576 symbols, 65535 stored), the window (32768), the hash sizes (plvl steps)
  const edges = [0, 1, 2, 3, 4, 5, 257, 258, 259, 260, 1000, 4096, 6999, 7000, 7001, 32767, 32768, 32769, 65534, 65535, 65536, 65537, 131070, 200000, 524287, 1 << 20, 3 << 20, MAX];
  for (const size of edges) {
    for (const level of [0, 1, 6, 9]) {
      for (const kind of [0, 1, 2, 3, 4, 5]) {
        const r = rng(size * 31 + level * 7 + kind);
        await compare(make(kind, size, r), level, `edge kind ${kind} size ${size}`);
      }
    }
  }
  const boundaryDone = Date.now();

  // the random buffers: log-uniform sizes from 1 B to 8 MB (about one in twenty empty), mixed kinds and levels
  const levels = [0, 1, 6, 9];
  for (let n = 0; n < N; n++) {
    const r = rng(1000 + n);
    const size = r() < 0.05 ? 0 : Math.min(MAX, Math.floor(Math.exp(r() * Math.log(MAX))));
    const kind = (r() * 6) | 0;
    const level = levels[(r() * levels.length) | 0];
    await compare(make(kind, size, r), level, `random ${n} kind ${kind}`);
  }
  const ms = Date.now() - t0;
  console.log(`edges ${(boundaryDone - t0)} ms; ${N} random buffers; ${total} compared, ${failures} failures, ${fallbacks} handed back, ${ms} ms`);
  if (failures > 0) process.exitCode = 1;
  else console.log("ok: every byte of every buffer equals fflate's deflateSync");
}

await main();
