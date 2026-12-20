// Checks stage.wasm (the Rust in ../rust/src/sightline_coverage.rs, module 41, op 4101) against sightlineCoverage.ts's
// coverageGridTs, on seeded made-up maps: seats from a few to over MAX_SEATS (so they are sampled), grids from 1 by 1 to 24 by
// 12, occluders of every direction, degenerate and touching walls, and bad numbers (NaN and infinite counts, which the
// TypeScript answers with no cells). Compares the routed export with the TypeScript body, the same to the bit (Float32 scores
// and percents included), and counts the module's answers (through wasm.call). Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/sightlineCoverageWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { coverageGrid, coverageGridTs, type StageRect, type Wall } from "./sightlineCoverage.ts";
import type { Seat } from "./sightlineSeats.ts";
import type { StagePoint } from "./stageFrame.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const moduleCalls = new Map<number, number>();
const realCall = wasm.call.bind(wasm);
(wasm as unknown as { call: unknown }).call = (op: number, args: unknown[]) => {
  moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
  return realCall(op, args as never);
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

/** Two values the same to the bit (NaN and -0 included), arrays, typed arrays and objects with the same keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    if (a.constructor !== b.constructor) return false;
    const x = a as unknown as ArrayLike<number>;
    const y = b as unknown as ArrayLike<number>;
    return x.length === y.length && Array.from(x).every((v, i) => Object.is(v, y[i]));
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const rnd = prng(41001);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const chance = (p: number): boolean => rnd() < p;
const between = (lo: number, hi: number): number => lo + rnd() * (hi - lo);
const TARGET = 1500;

function point(valid: boolean): StagePoint {
  if (!valid && chance(0.5)) return { across: pick([NaN, 0]), up: pick([NaN, 300]) };
  return { across: Math.round(between(-4000, 4000)), up: Math.round(between(-3000, 9000)) };
}

function wallCase(valid: boolean): Wall {
  const a = point(valid);
  // a wall that touches its own start, or runs along another's line, now and then
  const b = valid && chance(0.1) ? { across: a.across, up: a.up } : point(valid);
  return { a, b };
}

function rectCase(valid: boolean): StageRect {
  const a0 = Math.round(between(-3000, 2000));
  const u0 = Math.round(between(-1000, 4000));
  if (!valid) return { across0: pick([NaN, a0]), across1: pick([NaN, a0 + 1500]), up0: u0, up1: pick([NaN, u0 + 800]) };
  return { across0: a0, across1: a0 + Math.round(between(200, 6000)), up0: u0, up1: u0 + Math.round(between(200, 5000)) };
}

function seatCase(): Seat[] {
  const count = pick([0, 1, 5, 40, 120, 299, 300, 301, 450]);
  const out: Seat[] = [];
  for (let i = 0; i < count; i++) {
    out.push({
      block: "B",
      row: 1 + (i % 12),
      seat: 1 + (i % 20),
      across: Math.round(between(-3000, 3000)),
      up: Math.round(between(-6000, 2000)),
      eyeMm: 1000,
    });
  }
  return out;
}

let cases = 0;
let drawn = 0;
let validCompared = 0;
let cellTotal = 0;
for (let n = 0; n < 60000 && (cases < TARGET || validCompared < 1000); n++) {
  const valid = chance(0.9);
  const seats = seatCase();
  const rect = rectCase(valid);
  const occluders: Wall[] = [];
  const nWalls = pick([0, 1, 3, 8, 12, 25]);
  for (let k = 0; k < nWalls; k++) occluders.push(wallCase(valid || chance(0.7)));
  const cols = valid ? pick([1, 2, 6, 12, 24, 3.7]) : pick([NaN, Infinity, 0, -4, 2.5]);
  const rows = valid ? pick([1, 2, 4, 8, 12]) : pick([NaN, -Infinity, 0, 5]);
  cases++;
  const before = moduleCalls.get(4101) ?? 0;
  const ts = coverageGridTs(seats, rect, cols, rows, occluders);
  const routed = coverageGrid(seats, rect, cols, rows, occluders);
  check(same(routed, ts), `coverageGrid ${JSON.stringify([seats.length, rect, cols, rows, occluders.length])}`);
  check((moduleCalls.get(4101) ?? 0) === before + 1, "coverageGrid went to the module");
  drawn++;
  cellTotal += ts.percent.length;
  if ([rect.across0, rect.across1, rect.up0, rect.up1, cols, rows].every(Number.isFinite) && occluders.every((w) => [w.a.across, w.a.up, w.b.across, w.b.up].every(Number.isFinite))) validCompared++;
}

// the typical map: 120 seats, a 24 by 12 grid, twelve walls (the proscenium, the masking and a box)
const typicalSeats: Seat[] = Array.from({ length: 120 }, (_, i) => ({ block: "Stalls", row: 1 + (i % 10), seat: 1 + (i % 12), across: -2400 + (i % 12) * 400, up: -1000 - Math.floor(i / 12) * 900, eyeMm: 900 }));
const typicalRect: StageRect = { across0: -3000, across1: 3000, up0: 0, up1: 4800 };
const typicalWalls: Wall[] = Array.from({ length: 12 }, (_, i) => ({ a: { across: -3000 + i * 500, up: 6000 }, b: { across: -2500 + i * 500, up: 5200 + (i % 3) * 300 } }));
const reps = 60;
function timeOf(f: () => unknown): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const tsTime = timeOf(() => coverageGridTs(typicalSeats, typicalRect, 24, 12, typicalWalls));
const wasmTime = timeOf(() => coverageGrid(typicalSeats, typicalRect, 24, 12, typicalWalls));
check(same(coverageGrid(typicalSeats, typicalRect, 24, 12, typicalWalls), coverageGridTs(typicalSeats, typicalRect, 24, 12, typicalWalls)), "the typical map agrees");
console.log(`cases ${cases}, maps drawn ${drawn}, valid compared ${validCompared}, cells compared ${cellTotal}`);
console.log(`timing, coverageGrid typical (120 seats, 24 by 12 cells, 12 walls): ${(tsTime * 1000).toFixed(2)} µs TypeScript, ${(wasmTime * 1000).toFixed(2)} µs module (routed)`);
console.log(failures === 0 ? "all checks passed" : `${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
