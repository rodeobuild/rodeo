// Checks psd.wasm's hashWords (rust/src/hash.rs, operation 16) against hashPairTs and against the plug-in host's hashWords
// as it was (features/plugins/meshes.ts, the text digest): the same two hashes and the same base-36 text, for made-up word
// lists (empty, one word, odd lengths, edge words 0, 0x80000000, 0xffffffff, random), seeds 0 and 1. The module is called
// directly, so a hand-off is a failure. Then 4,000,000 words are timed both ways, warm, best of three. Run from web/:
//   node --expose-gc --import tsx packages/psd/src/hashWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { hashPair, hashPairTs, hashWords } from "./hash.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(await WebAssembly.compile(readFileSync(new URL("../psd.wasm", import.meta.url))));
check(wasm.inUse(), "psd.wasm starts");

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

/** The plug-in host's hashWords as it was, the reference for the text. */
function referenceText(words: Uint32Array, seed: number): string {
  let a = 0x811c9dc5 ^ seed;
  let b = Math.imul(0x9747b28c ^ words.length, 0x5bd1e995) ^ seed;
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    a = Math.imul(a ^ w, 0x01000193);
    b = Math.imul(b ^ w, 0x5bd1e995);
    b ^= b >>> 13;
  }
  return (a >>> 0).toString(36) + "." + (b >>> 0).toString(36);
}

const edge = [0, 1, 0x80000000, 0xffffffff, 0x7fffffff, 0x9747b28c, 0x5bd1e995];
let cases = 0;
let differences = 0;
for (let seed = 1; seed <= 600; seed++) {
  const rand = rng(seed);
  const n = seed < 10 ? seed - 1 : Math.floor(rand() * 300);
  const words = new Uint32Array(n);
  for (let i = 0; i < n; i++) words[i] = rand() < 0.2 ? edge[Math.floor(rand() * edge.length)]! : Math.floor(rand() * 4294967296);
  for (const s of [0, 1]) {
    cases++;
    const ts = hashPairTs(words, s);
    const raw = wasm.call(16, [new Uint8Array(words.buffer, words.byteOffset, words.byteLength), s]);
    check(raw !== NO_WASM, `${n} words, seed ${s}: answered by the module`);
    if (raw === NO_WASM) continue;
    const got = raw as Float64Array;
    const text = referenceText(words, s);
    const routed = hashPair(words, s);
    const same = got[0] === ts[0] && got[1] === ts[1] && routed[0] === ts[0] && routed[1] === ts[1] && hashWords(words, s) === text;
    if (!same) {
      differences++;
      check(false, `${n} words, seed ${s}: module ${got[0]},${got[1]} TypeScript ${ts[0]},${ts[1]} reference ${text}`);
    }
  }
}
check(differences === 0, `${cases} word lists (both seeds), ${differences} differences from the hashWords digest`);

function time(f: () => unknown): number {
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    f();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}
const big = new Uint32Array(4_000_000);
for (let i = 0; i < big.length; i++) big[i] = (i * 2654435761) >>> 0;
const tsMs = time(() => hashPairTs(big, 0));
const modMs = time(() => hashPair(big, 0));
console.log(`time 4,000,000 words: TypeScript ${tsMs.toFixed(1)} ms, module (routed) ${modMs.toFixed(1)} ms (warm, best of 3)`);

if (failures > 0) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("all ok");
