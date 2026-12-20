// Checks stage.wasm (the Rust in ../rust/src/sightline_seats.rs, module 40, op 4001) against sightlineSeats.ts's seatsOfTs,
// on seeded made-up audiences: straight and curved blocks, one to four blocks, counts from 0 to 12 rows and up to 20 seats a
// row, fractional counts, and bad numbers (NaN and infinite counts, handed to the TypeScript, which gives no seats for those
// blocks). Compares the routed export with the TypeScript body, the same to the bit, and counts the module's answers (through
// wasm.call). Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/sightlineSeatsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { seatsOf, seatsOfTs, type Seat } from "./sightlineSeats.ts";
import type { Audience, SeatBlock } from "./showTypes.ts";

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

const rnd = prng(40001);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const chance = (p: number): boolean => rnd() < p;
const between = (lo: number, hi: number): number => lo + rnd() * (hi - lo);

const BAD = [NaN, Infinity, -Infinity, -3, -0.5];
const TARGET = 1500;

function blockCase(n: number): SeatBlock {
  const valid = chance(0.9);
  const curved = chance(0.4);
  return {
    name: `B${n}`,
    rows: valid ? pick([0, 1, 2, 3, 5, 8, 12, 4.7]) : pick(BAD),
    seatsPerRow: valid ? pick([0, 1, 2, 4, 7, 12, 20, 9.5]) : pick(BAD),
    acrossMm: Math.round(between(-3000, 3000)),
    downMm: Math.round(between(0, 8000)),
    curveUpMm: curved ? pick([-9000, -4000, -1200.5, 1000, 3000, 6500]) : 0,
    eyeMm: Math.round(between(0, 1500)),
    riseMm: pick([0, 80, 150.5, 300, 400]),
    rowSpacingMm: pick([300, 500, 750.5, 1200]),
    seatWidthMm: pick([300, 450, 500, 620.25]),
  };
}

function audienceCase(): Audience {
  const count = pick([0, 1, 2, 3, 4]);
  const blocks: SeatBlock[] = [];
  for (let n = 0; n < count; n++) blocks.push(blockCase(n));
  return { blocks } as unknown as Audience;
}

let cases = 0;
let drawn = 0;
let validCompared = 0;
let seatTotal = 0;
for (let n = 0; n < 60000 && (cases < TARGET || validCompared < 1000); n++) {
  const a = audienceCase();
  cases++;
  const before = moduleCalls.get(4001) ?? 0;
  const ts: Seat[] = seatsOfTs(a);
  const routed: Seat[] = seatsOf(a);
  check(same(routed, ts), `seatsOf ${JSON.stringify(a.blocks)}`);
  check((moduleCalls.get(4001) ?? 0) === before + 1, "seatsOf went to the module");
  drawn++;
  seatTotal += ts.length;
  const finite = a.blocks.every((b) => [b.rows, b.seatsPerRow, b.acrossMm, b.downMm, b.curveUpMm, b.eyeMm, b.riseMm, b.rowSpacingMm, b.seatWidthMm].every(Number.isFinite));
  if (finite) validCompared++;
}

const typical: Audience = {
  blocks: [
    { name: "Stalls", rows: 10, seatsPerRow: 20, acrossMm: 0, downMm: 2000, curveUpMm: 0, eyeMm: 900, riseMm: 150, rowSpacingMm: 900, seatWidthMm: 500 },
    { name: "Circle", rows: 8, seatsPerRow: 30, acrossMm: 0, downMm: 5000, curveUpMm: 9000, eyeMm: 4000, riseMm: 300, rowSpacingMm: 800, seatWidthMm: 500 },
    { name: "Gallery", rows: 4, seatsPerRow: 12, acrossMm: 2400, downMm: 3000, curveUpMm: 0, eyeMm: 7000, riseMm: 250, rowSpacingMm: 900, seatWidthMm: 480 },
  ],
} as unknown as Audience;
const reps = 400;
function timeOf(f: () => unknown): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const tsTime = timeOf(() => seatsOfTs(typical));
const wasmTime = timeOf(() => seatsOf(typical));
check(same(seatsOf(typical), seatsOfTs(typical)), "the typical audience agrees");
console.log(`cases ${cases}, audiences drawn ${drawn}, valid compared ${validCompared}, seats compared ${seatTotal}`);
console.log(`timing, seatsOf typical (3 blocks, 280 seats): ${(tsTime * 1000).toFixed(2)} µs TypeScript, ${(wasmTime * 1000).toFixed(2)} µs module (routed)`);
console.log(failures === 0 ? "all checks passed" : `${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
