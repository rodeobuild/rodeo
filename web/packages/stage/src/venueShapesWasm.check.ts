// Checks stage.wasm (the Rust in ../rust/src/venue_shapes.rs, module 46, op 4601) against venueShapes.ts's venuePartsTs,
// on seeded made-up venues: every kind, stage and house sizes from a small room to a large one, rows and seats from none
// to forty, fractional counts (rounded as the TypeScript rounds them), apron, wing and door from none to wide, and bad
// numbers (NaN, negative, zero). Venues of more than 1,000 rows, and an infinite row count, are refused: both bodies must
// throw the same RangeError. Compares the routed export with the TypeScript body, the same to the bit (every point, every
// text's string, height and justification, the objects' keys in order), and counts the module's answers and its
// hand-offs (through wasm.call). Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/venueShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { DEFAULT_VENUE, VENUE_KINDS, venueParts, venuePartsTs, type VenueSpec } from "./venueShapes.ts";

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
let handed = 0;
const realCall = wasm.call.bind(wasm);
(wasm as unknown as { call: unknown }).call = (op: number, args: unknown[]) => {
  moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
  const out = realCall(op, args as never);
  if (out === NO_WASM) handed++;
  return out;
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

const rnd = prng(46001);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const chance = (p: number): boolean => rnd() < p;
const num = (lo: number, hi: number): number => lo + rnd() * (hi - lo);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const TARGET = 1500;

type Case = { spec: VenueSpec; label: number; valid: boolean; refused: boolean };

function venueCase(): Case {
  const valid = chance(0.9);
  const refused = !valid && chance(0.2);
  const spec: VenueSpec = {
    kind: pick(VENUE_KINDS).value,
    stageWidthMm: num(3000, 30000),
    stageDepthMm: num(2000, 25000),
    prosWidthMm: num(2000, 20000),
    prosHeightMm: num(2000, 10000),
    apronMm: chance(0.15) ? 0 : num(0, 2500),
    wingMm: chance(0.1) ? 0 : num(0, 6000),
    gridHeightMm: num(4000, 30000),
    houseDepthMm: num(4000, 40000),
    rows: chance(0.2) ? num(0, 40) : int(0, 40),
    seatsPerRow: chance(0.2) ? num(0, 30) : int(0, 30),
    rowSpacingMm: num(300, 1500),
    doorWidthMm: chance(0.1) ? 0 : num(600, 3000),
    doorHeightMm: num(1800, 3000),
    ironUpMm: chance(0.2) ? 0 : num(0, 800),
  };
  if (refused) {
    (spec as { rows: number }).rows = pick([Infinity, 1001, 5000]);
  } else if (!valid) {
    const field = pick(["stageWidthMm", "stageDepthMm", "prosWidthMm", "apronMm", "wingMm", "houseDepthMm", "rowSpacingMm", "doorWidthMm", "ironUpMm", "seatsPerRow"] as const);
    (spec as unknown as Record<string, number>)[field] = pick([NaN, -1000, 0]);
  }
  const label = chance(0.05) ? pick([0, NaN]) : num(80, 600);
  return { spec, label, valid, refused };
}

/** The TypeScript's or the routed venue's answer, or the error it throws. */
function answer(f: (v: VenueSpec, l: number) => unknown, c: Case): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: f(c.spec, c.label) };
  } catch (e) {
    return { ok: false, error: e instanceof RangeError ? e.message : String(e) };
  }
}

let cases = 0;
let validCompared = 0;
let withSeats = 0;
let withNotes = 0;
let refusedCompared = 0;
for (let n = 0; n < 60000 && (cases < TARGET || validCompared < 1000); n++) {
  const c = venueCase();
  cases++;
  const before = moduleCalls.get(4601) ?? 0;
  const ts = answer(venuePartsTs, c);
  const routed = answer(venueParts, c);
  if (c.refused) {
    check(!ts.ok && !routed.ok && ts.error === routed.error, `refused venue, both bodies throw the same (${JSON.stringify(c.spec.rows)})`);
    refusedCompared++;
    continue;
  }
  check(ts.ok && routed.ok && same(routed.value, ts.value), `venueParts ${JSON.stringify([c.spec, c.label])}`);
  if (c.valid && ts.ok && routed.ok) {
    check((moduleCalls.get(4601) ?? 0) === before + 1, "venueParts went to the module");
    validCompared++;
    const parts = ts.value as { walls: { filled: unknown[] }; seating: { lines: unknown[] }; notes: { texts: unknown[] } };
    if (parts.seating.lines.length > 0) withSeats++;
    if (parts.notes.texts.length > 0) withNotes++;
  }
}

// the module is called once per routed venue (the TypeScript body never calls it)
const typicalSpec = DEFAULT_VENUE;
const reps = 2000;
function timeOf(f: () => unknown): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const tsTime = timeOf(() => venuePartsTs(typicalSpec, 300));
const wasmTime = timeOf(() => venueParts(typicalSpec, 300));
check(same(venueParts(typicalSpec, 300), venuePartsTs(typicalSpec, 300)), "the default venue agrees");
check(same(venueParts({ ...typicalSpec, kind: "arena", rows: 12 }, 250), venuePartsTs({ ...typicalSpec, kind: "arena", rows: 12 }, 250)), "an arena of twelve rows agrees");
console.log(`cases ${cases}, valid compared ${validCompared} (with seats ${withSeats}, with labels ${withNotes}), refused compared ${refusedCompared}, module handed ${handed} of ${moduleCalls.get(4601) ?? 0} calls`);
console.log(`timing, venueParts default proscenium (10 rows of 14): ${(tsTime * 1000).toFixed(2)} µs TypeScript, ${(wasmTime * 1000).toFixed(2)} µs module (routed)`);
console.log(failures === 0 ? "all checks passed" : `${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
