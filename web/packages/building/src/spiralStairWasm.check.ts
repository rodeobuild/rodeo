// Checks building.wasm's op 2901 (rust/src/spiral_stair.rs, module 29) against spiralStairShapes.ts's TypeScript body (spiralStairGeometryTs):
// the same parts (every face, to the bit, in order) and the same plan (in order, to the bit) and the UP anchor, on seeded made-up stairs:
// diameters and columns, heights and maximum risers, tread angles from 15 to 60 degrees, open and closed risers, landing on and off,
// clockwise on and off, spindles from none to three and brackets, arrows on and off, cut heights below and above the treads, scales.
// Then the stairs of more than 1000 risers are refused by both bodies (the TypeScript throws, the module hands over). Then times the
// TypeScript against the module on a typical stair (1800 wide, 2700 high, 200 risers) and on a tall one (12 m, 150 risers). Run from web/:
//   npx tsx packages/building/src/spiralStairWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { SPIRAL_MAX_RISERS, spiralStairGeometryTs, spiralStairGeometryWasm, type SpiralInput } from "./spiralStairShapes.ts";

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

/** The editor's derived numbers for a stair (kinds/spiralStair.ts's geometry), from its settings. */
function derived(s: { diameter: number; columnDia: number; height: number; riserMax: number; treadAngle: number; railHeight: number; railSize: number; landing: boolean; clockwise: boolean; openRisers: boolean; treadThk: number; spindles: number; spindleSize: number; cutHeight: number; showArrow: boolean; scale: number }): SpiralInput {
  const R = s.diameter / 2;
  const colR = s.columnDia / 2;
  const H = s.height;
  const n = Math.max(1, Math.ceil(H / s.riserMax - 1e-9));
  const rh = H / n;
  const TA = s.treadAngle;
  const RS = R - Math.max(30, s.railSize / 2 + 8);
  const aN = (n - 1) * TA;
  const turnEnd = aN + (s.landing ? 90 : TA);
  const rw = (2 / 3) * R;
  return {
    R,
    colR,
    H,
    n,
    rh,
    TA,
    RR: s.railHeight,
    RS,
    aN,
    turnEnd,
    rw,
    landing: s.landing,
    clockwise: s.clockwise,
    openRisers: s.openRisers,
    treadThk: s.treadThk,
    spindles: s.spindles,
    spindleSize: s.spindleSize,
    railSize: s.railSize,
    cutHeight: s.cutHeight,
    showArrow: s.showArrow,
    scale: s.scale,
  };
}

/** A made-up stair, mostly valid: every switch, spindles from none to three, cut heights either side of the treads. */
function randomStair(r: () => number) {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const i = (lo: number, hi: number): number => Math.floor(lo + (hi - lo + 1) * r());
  const diameter = Math.round(f(900, 4000) / 10) * 10;
  return {
    diameter,
    columnDia: Math.round(f(60, diameter * 0.4)),
    height: Math.round(f(300, 6000) / 10) * 10,
    riserMax: Math.round(f(150, 260)),
    treadAngle: f(15, 60),
    railHeight: Math.round(f(800, 1100)),
    railSize: Math.round(f(25, 60)),
    landing: r() < 0.6,
    clockwise: r() < 0.5,
    openRisers: r() < 0.5,
    treadThk: Math.round(f(20, 60)),
    spindles: i(0, 3),
    spindleSize: Math.round(f(8, 30)),
    cutHeight: r() < 0.3 ? 0 : Math.round(f(300, 3000)),
    showArrow: r() < 0.7,
    scale: f(0.5, 2),
  };
}

function compare(input: SpiralInput, what: string): void {
  cases++;
  let wire;
  try {
    wire = spiralStairGeometryWasm(input);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    check(false, `${what}: the module threw (${String(e).slice(0, 120)})`);
    return;
  }
  const ts = spiralStairGeometryTs(input);
  check(same(ts, wire), `${what}: the module and TypeScript differ`);
}

const N = 1500;
const r = prng(0x5b1a1e);
for (let k = 0; k < N; k++) {
  const s = randomStair(r);
  const input = derived(s);
  if (input.n > SPIRAL_MAX_RISERS) continue;
  compare(input, `seed stair ${k}`);
}
check(cases >= 1000, `at least 1000 valid stairs compared (${cases - handed} compared)`);

// the refusal: more than the bound of risers, refused by both bodies
{
  const big = derived({ diameter: 1800, columnDia: 120, height: 2000 * 10, riserMax: 15, treadAngle: 30, railHeight: 1000, railSize: 42, landing: true, clockwise: false, openRisers: true, treadThk: 40, spindles: 2, spindleSize: 16, cutHeight: 1200, showArrow: true, scale: 1 });
  check(big.n > SPIRAL_MAX_RISERS, "the refusal case has more than the bound of risers");
  let tsThrew = false;
  try {
    spiralStairGeometryTs(big);
  } catch {
    tsThrew = true;
  }
  let wasmHanded = false;
  try {
    spiralStairGeometryWasm(big);
  } catch (e) {
    wasmHanded = e instanceof HandedToTypeScript;
  }
  check(tsThrew, "the TypeScript refuses a stair of more than the bound of risers");
  check(wasmHanded, "the module hands a stair of more than the bound of risers to the TypeScript");
  cases++;
  handed++;
}
console.log(`compared ${cases - handed} stairs, refused or handed ${handed}, failures ${failures}`);

const typical = derived({ diameter: 1800, columnDia: 120, height: 2700, riserMax: 200, treadAngle: 30, railHeight: 1000, railSize: 42, landing: true, clockwise: false, openRisers: true, treadThk: 40, spindles: 2, spindleSize: 16, cutHeight: 1200, showArrow: true, scale: 1 });
const tall = derived({ diameter: 2400, columnDia: 150, height: 12000, riserMax: 150, treadAngle: 25, railHeight: 1000, railSize: 50, landing: true, clockwise: true, openRisers: false, treadThk: 40, spindles: 0, spindleSize: 16, cutHeight: 1200, showArrow: true, scale: 1 });
compare(typical, "typical stair");
compare(tall, "tall stair");

function time(label: string, input: SpiralInput): void {
  const calls = 300;
  let tsBest = Infinity;
  let wasmBest = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    let t0 = performance.now();
    for (let c = 0; c < calls; c++) spiralStairGeometryTs(input);
    tsBest = Math.min(tsBest, (performance.now() - t0) / calls);
    t0 = performance.now();
    for (let c = 0; c < calls; c++) spiralStairGeometryWasm(input);
    wasmBest = Math.min(wasmBest, (performance.now() - t0) / calls);
  }
  console.log(`${label} (${input.n} risers): TypeScript ${tsBest.toFixed(3)} ms, module ${wasmBest.toFixed(3)} ms (best of 3 x ${calls})`);
}
time("typical stair", typical);
time("tall stair", tall);

console.log(`failures: ${failures}`);
if (failures) process.exitCode = 1;
