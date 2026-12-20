// Checks building.wasm's op 3001 (rust/src/ramp.rs, module 30) against rampShapes.ts's TypeScript body (rampGeometryTs): the same parts (every
// face, to the bit, in order) and the same plan outline (in order, to the bit), on seeded made-up ramps: lengths from a few hundred mm to
// 20 m, rises from none to half the length, solid and open slabs, landings on and off, kerbs on and off, both rails, the lower rail, post
// spacings from the floor of 100 to 2 m. Then times the TypeScript against the module on a typical ramp (3.6 m, 300 rise, both rails) and
// on a long one (20 m, 100 mm posts). Run from web/:
//   npx tsx packages/building/src/rampWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { rampGeometryTs, rampGeometryWasm, type RampInput } from "./rampShapes.ts";

let failures = 0;
let cases = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../building.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `building.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** Two values the same to the bit (NaN and -0 included), arrays and objects with the same keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** A made-up ramp, mostly valid: every switch in and out, lengths, rises, widths and posts across their range. */
function randomRamp(r: () => number): RampInput {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const length = Math.round(f(300, 20000) / 10) * 10;
  return {
    length,
    rise: r() < 0.05 ? 0 : Math.round(f(0, length / 2) / 5) * 5,
    width: Math.round(f(600, 3000) / 10) * 10,
    thickness: Math.round(f(50, 300) / 5) * 5,
    solid: r() < 0.5,
    landingBottom: r() < 0.4 ? 0 : Math.round(f(100, 2000)),
    landingTop: r() < 0.3 ? 0 : Math.round(f(100, 2000)),
    kerb: r() < 0.4 ? 0 : Math.round(f(30, 200)),
    kerbWidth: Math.round(f(30, 200)),
    railLeft: r() < 0.8,
    railRight: r() < 0.8,
    railHeight: Math.round(f(500, 1200)),
    railSize: Math.round(f(30, 80)),
    postSpacing: r() < 0.1 ? f(0, 99) : Math.round(f(100, 2000)),
    lowRail: r() < 0.6,
  };
}

function compare(i: RampInput, what: string): void {
  cases++;
  let wire;
  try {
    wire = rampGeometryWasm(i);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    check(false, `${what}: the module threw (${String(e).slice(0, 120)})`);
    return;
  }
  const ts = rampGeometryTs(i);
  check(same(ts, wire), `${what}: the module and TypeScript differ`);
}

const N = 1500;
const r = prng(0x2a3b4c);
for (let k = 0; k < N; k++) compare(randomRamp(r), `seed ramp ${k}`);
check(cases >= 1000, `at least 1000 valid ramps compared (${cases - handed} compared)`);
console.log(`compared ${cases - handed} ramps, handed ${handed}, failures ${failures}`);

const typical: RampInput = {
  length: 3600,
  rise: 300,
  width: 1200,
  thickness: 150,
  solid: true,
  landingBottom: 0,
  landingTop: 1200,
  kerb: 100,
  kerbWidth: 100,
  railLeft: true,
  railRight: true,
  railHeight: 900,
  railSize: 45,
  postSpacing: 1200,
  lowRail: true,
};
const long: RampInput = { ...typical, length: 20000, rise: 1100, postSpacing: 100 };
compare(typical, "typical ramp");
compare(long, "long ramp");

function time(label: string, input: RampInput): void {
  const calls = 300;
  let tsBest = Infinity;
  let wasmBest = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    let t0 = performance.now();
    for (let c = 0; c < calls; c++) rampGeometryTs(input);
    tsBest = Math.min(tsBest, (performance.now() - t0) / calls);
    t0 = performance.now();
    for (let c = 0; c < calls; c++) rampGeometryWasm(input);
    wasmBest = Math.min(wasmBest, (performance.now() - t0) / calls);
  }
  console.log(`${label}: TypeScript ${tsBest.toFixed(3)} ms, module ${wasmBest.toFixed(3)} ms (best of 3 x ${calls})`);
}
time("typical ramp", typical);
time("long ramp (100 mm posts)", long);

console.log(`failures: ${failures}`);
if (failures) process.exitCode = 1;
