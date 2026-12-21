// Checks geom.wasm (rust/src/render_build.rs, module 86, op 8605 firstRuns) against the TypeScript body (renderBuild.ts:
// firstRunsTs), and both against the scene builder's per-triangle owner loop as it was (the reference below: a Map of
// runs numbered at their first triangle, -1 for no run). Seeded made-up run lists: empty, one triangle, all no run, all one
// run, many runs in every order, runs far apart (the top index is what sizes the module's table), negative values other
// than -1. Each answer is compared number by number. The owner numbering is compared through a stub ownerOf that hands out
// numbers in the order it is first asked, as the scene builder's does. Then times the TypeScript and the module on a
// 300,000-triangle list. Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/geom/src/firstRunsWasm.check.ts
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { firstRuns, firstRunsTs } from "./renderBuild.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "geom.wasm starts");
console.log(`geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 8605 && wasm.inUse()) {
    moduleCalls++;
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = prng(20261226);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];

/** The scene builder's loop as it was: a Map numbering each run's object at its first triangle. */
function reference(run: Int32Array, objectOf: (r: number) => string | null): { owners: number[]; asked: (string | null)[] } {
  const owners: string[] = [];
  const ownerNumbers = new Map<string, number>();
  const asked: (string | null)[] = [];
  const ownerOf = (id: string | null): number => {
    asked.push(id);
    if (id === null) return -1;
    let n = ownerNumbers.get(id);
    if (n === undefined) {
      n = owners.length;
      owners.push(id);
      ownerNumbers.set(id, n);
    }
    return n;
  };
  const numbers = new Map<number, number>();
  const out: number[] = [];
  for (let t = 0; t < run.length; t++) {
    const r = run[t] as number;
    if (r < 0) {
      out.push(ownerOf(null));
      continue;
    }
    let n = numbers.get(r);
    if (n === undefined) {
      n = ownerOf(objectOf(r));
      numbers.set(r, n);
    }
    out.push(n);
  }
  return { owners: out, asked };
}

/** The new owner loop: firstRuns, numbered in its order, then each triangle's slot. */
function viaFirstRuns(run: Int32Array, objectOf: (r: number) => string | null, firstRunsFn: (r: Int32Array) => { uniq: Int32Array; slot: Int32Array }): number[] {
  const owners: string[] = [];
  const ownerNumbers = new Map<string, number>();
  const ownerOf = (id: string | null): number => {
    if (id === null) return -1;
    let n = ownerNumbers.get(id);
    if (n === undefined) {
      n = owners.length;
      owners.push(id);
      ownerNumbers.set(id, n);
    }
    return n;
  };
  const { uniq, slot } = firstRunsFn(run);
  const numbers = Int32Array.from(uniq, (r) => (r < 0 ? ownerOf(null) : ownerOf(objectOf(r))));
  return Array.from(slot.map((s) => numbers[s] as number));
}

let cases = 0;
let triangles = 0;
for (let c = 0; c < 3000; c++) {
  const len = pick([0, 1, 2, 5, 40, 500, 3000]);
  const runCount = pick([0, 1, 2, 4, 30, 400]);
  const run = new Int32Array(len);
  for (let t = 0; t < len; t++) {
    const kind = rnd();
    if (kind < 0.15) run[t] = -1;
    else if (kind < 0.16) run[t] = pick([-2, -7, -1000]);
    else if (runCount === 0) run[t] = -1;
    else if (kind < 0.5) run[t] = Math.min(t % runCount, runCount - 1);
    else run[t] = int(0, Math.max(0, runCount - 1));
  }
  if (c % 97 === 0 && len > 0) run[len - 1] = 100000;
  const objectOf = (r: number): string | null => (r % 11 === 10 ? null : `object-${r % 7}-${r}`);

  const want = reference(run, objectOf).owners;
  const beforeCalls = moduleCalls;
  const got = viaFirstRuns(run, objectOf, firstRuns);
  const tsGot = viaFirstRuns(run, objectOf, firstRunsTs);
  check(moduleCalls === beforeCalls + 1, `case ${c} reaches the module`);
  check(got.length === want.length && got.every((v, i) => Object.is(v, want[i])), `case ${c}: module numbering differs from the scene builder's loop`);
  check(tsGot.length === want.length && tsGot.every((v, i) => Object.is(v, want[i])), `case ${c}: TypeScript numbering differs from the scene builder's loop`);
  const a = firstRuns(run);
  const b = firstRunsTs(run);
  check(a.uniq.length === b.uniq.length && a.uniq.every((v, i) => Object.is(v, b.uniq[i])), `case ${c}: distinct runs differ`);
  check(a.slot.length === b.slot.length && a.slot.every((v, i) => Object.is(v, b.slot[i])), `case ${c}: slots differ`);
  cases++;
  triangles += len;
}
console.log(`firstRuns: ${cases} run lists compared, ${triangles.toLocaleString("en")} triangles`);

// timing
const big = new Int32Array(300000);
for (let t = 0; t < big.length; t++) big[t] = t % 17 === 0 ? -1 : Math.floor(t / 900) % 400;
function time(f: () => unknown): number {
  for (let i = 0; i < 5; i++) f();
  const runs: number[] = [];
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    for (let i = 0; i < 5; i++) f();
    runs.push((performance.now() - t0) / 5);
  }
  return Math.min(...runs);
}
console.log(`timing, warm, best of five (ms): firstRuns 300,000 triangles TS ${time(() => firstRunsTs(big)).toFixed(3)}, module ${time(() => firstRuns(big)).toFixed(3)}`);

check(failures === 0, "first runs: no differences");
console.log(failures === 0 ? "firstRunsWasm: 0 differences" : `firstRunsWasm: ${failures} differences`);
if (failures > 0) process.exitCode = 1;
