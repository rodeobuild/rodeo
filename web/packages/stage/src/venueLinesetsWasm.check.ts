// Checks stage.wasm (the Rust in ../rust/src/venue_linesets.rs, module 49, ops 4901 to 4903) against venueLinesets.ts's
// TypeScript bodies (linesetProblemsTs, linesetUpsTs, hangLevelsTs), on seeded made-up linesets and fixtures: linesets sharing ids (so
// "another lineset" is judged by id as the TypeScript does), names and positions with spaces, every kind (and one that
// is not listed), heights that are close, with a venue and without one, cloth that reaches below the floor, capacities
// of none, and numbers that are not finite. newLinesets: from none to fifty, a fractional count, and a count of NaN; a
// count above 10,000 is refused: both bodies must throw the same RangeError. Compares the routed exports with the
// TypeScript bodies, the same to the bit (every flag's text, every number, the objects' keys in order; the linesets' ids
// are random, so newLinesets compares its heights), and counts the module's answers and its hand-offs (through wasm.call).
// Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/venueLinesetsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { hangLevels, hangLevelsTs, LINESET_KINDS, linesetProblems, linesetProblemsTs, linesetUpsTs, newLinesets } from "./venueLinesets.ts";
import type { Lineset, LinesetKind, VenueInfo } from "./showTypes.ts";
import type { Fixture } from "./fixture.ts";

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

// the fast lane (wasm.fast / fastNumber / fastInto) counts as a module call too: the routed functions use it
const realFast = wasm.fast.bind(wasm);
const realFastNumber = wasm.fastNumber.bind(wasm);
const realFastInto = wasm.fastInto.bind(wasm);
(wasm as unknown as { fast: unknown }).fast = (op: number, input: ArrayLike<number>, strict?: boolean) => {
  moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
  const out = realFast(op, input, strict);
  if (out === NO_WASM) handed++;
  return out;
};
(wasm as unknown as { fastNumber: unknown }).fastNumber = (op: number, input: ArrayLike<number>, strict?: boolean) => {
  moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
  const out = realFastNumber(op, input, strict);
  if (out === NO_WASM) handed++;
  return out;
};
(wasm as unknown as { fastInto: unknown }).fastInto = (op: number, input: ArrayLike<number>, out: Float64Array, strict?: boolean) => {
  moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
  const n = realFastInto(op, input, out, strict);
  if (n < 0) handed++;
  return n;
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

const rnd = prng(49001);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const chance = (p: number): boolean => rnd() < p;
const num = (lo: number, hi: number): number => lo + rnd() * (hi - lo);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const TARGET = 1500;
const KINDS: LinesetKind[] = [...LINESET_KINDS.map((k) => k.value), "unlisted" as LinesetKind];

function linesetsCase(valid: boolean): { lines: Lineset[]; fixtures: Fixture[]; venue: VenueInfo | null } {
  const count = pick([0, 1, 2, 4, 8, 15, 25]);
  const ids = Array.from({ length: 20 }, (_, i) => `ls-${i}`);
  const lines: Lineset[] = [];
  for (let k = 0; k < count; k++) {
    const up = chance(0.5) ? int(0, 30) * 100 : num(0, 14000);
    lines.push({
      id: pick(ids.slice(0, Math.max(1, count - 2 + int(0, 2)))),
      name: pick([`${int(1, 30)}`, `${int(1, 9)} Electric`, `  ${int(1, 9)}  `, "Drop A"]),
      upMm: valid ? up : pick([NaN, up]),
      battenMm: num(0, 12000),
      capacityKg: chance(0.3) ? 0 : num(100, 2000),
      inTrimMm: chance(0.5) ? 6000 : num(0, 16000),
      outTrimMm: chance(0.5) ? 13000 : num(0, 16000),
      kind: pick(KINDS),
      hung: "",
      weightKg: num(0, 200),
      clothMm: chance(0.4) ? 0 : num(0, 3000),
    });
  }
  const fixtures: Fixture[] = Array.from({ length: int(0, 30) }, () => {
    const position = pick(lines.length ? lines.map((l) => (chance(0.8) ? l.name : "nowhere")) : ["1"]);
    return { id: `f${int(0, 999)}`, position, weightKg: valid ? num(0, 50) : pick([NaN, 3]) } as unknown as Fixture;
  });
  const venue: VenueInfo | null = chance(0.25)
    ? null
    : ({ stageDepthMm: num(4000, 20000), stageWidthMm: num(4000, 25000), gridHeightMm: num(6000, 20000) } as VenueInfo);
  return { lines, fixtures, venue };
}

let problemCases = 0;
let problemValid = 0;
let flagged = 0;
for (let n = 0; n < 60000 && (problemCases < TARGET || problemValid < 1000); n++) {
  const valid = chance(0.92);
  const c = linesetsCase(valid);
  problemCases++;
  const before = moduleCalls.get(4901) ?? 0;
  const ts = linesetProblemsTs(c.lines, c.fixtures, c.venue);
  const routed = linesetProblems(c.lines, c.fixtures, c.venue);
  check(same(routed, ts), `linesetProblems ${JSON.stringify([c.lines.length, c.fixtures.length, c.venue])}`);
  check((moduleCalls.get(4901) ?? 0) === before + 1, "linesetProblems went to the module");
  if (valid) problemValid++;
  if (ts.some((r) => r.flags.length > 0)) flagged++;
}

// newLinesets: the heights (the ids are random, so they are compared as heights)
let newCases = 0;
let newValid = 0;
let newRefused = 0;
for (let n = 0; n < 60000 && (newCases < TARGET || newValid < 1000); n++) {
  const refused = chance(0.02);
  const valid = !refused && chance(0.92);
  const count = refused ? 10001 : valid ? num(0, 50) : pick([NaN, 2.6, 0]);
  const firstUp = valid ? num(-2000, 9000) : pick([NaN, 0]);
  const spacing = valid ? pick([0, 300, 600, num(100, 900)]) : pick([NaN, 1]);
  newCases++;
  if (refused) {
    let a = "";
    let b = "";
    try {
      linesetUpsTs(count, firstUp, spacing);
    } catch (e) {
      a = String(e);
    }
    try {
      newLinesets(count, firstUp, spacing, 5000, 1000);
    } catch (e) {
      b = String(e);
    }
    check(a !== "" && a === b, `newLinesets refuses ${count} in both bodies`);
    newRefused++;
    continue;
  }
  const before = moduleCalls.get(4902) ?? 0;
  const ts = linesetUpsTs(count, firstUp, spacing);
  const made = newLinesets(count, firstUp, spacing, 5000, 1000, 7);
  check(same(made.map((l) => l.upMm), ts), `newLinesets heights ${JSON.stringify([count, firstUp, spacing])}`);
  check(made.every((l, i) => l.name === String(7 + i) && l.kind === "electric" && l.inTrimMm === 6000 && l.outTrimMm === 13000), "newLinesets names and defaults");
  check((moduleCalls.get(4902) ?? 0) === before + 1, "newLinesets went to the module");
  if (valid) newValid++;
}

// hangLevels: the hang plot's labels, placed in order: most close together (so they clash), some far apart, some with
// lengths of none, and some with values that are not finite
let hangCases = 0;
let hangRaised = 0;
for (let n = 0; n < TARGET; n++) {
  const rnd = prng(n + 7000);
  const count = Math.floor(rnd() * 40);
  const labels = Array.from({ length: count }, () => ({
    x: rnd() < 0.7 ? Math.round(rnd() * 300) : rnd() * 4000,
    base: rnd() < 0.8 ? -Math.round(rnd() * 12) * 20 : -rnd() * 300,
    len: rnd() < 0.02 ? 0 : rnd() < 0.02 ? NaN : 20 + rnd() * 160,
  }));
  const level = rnd() < 0.05 ? NaN : 18;
  hangCases++;
  const before = moduleCalls.get(4903) ?? 0;
  const ts = hangLevelsTs(labels, level);
  const routed = hangLevels(labels, level);
  check(same(routed, ts), `hangLevels ${n}`);
  check((moduleCalls.get(4903) ?? 0) === before + 1, `hangLevels ${n} went to the module`);
  if (ts.some((l) => l > 0)) hangRaised++;
}

// timings: a typical hang (12 linesets, 30 fixtures, a proscenium venue)
const typical = linesetsCase(true);
const typicalLines: Lineset[] = Array.from({ length: 12 }, (_, i) => ({ ...typical.lines[0]!, id: `t${i}`, name: `${i + 1}`, upMm: i * 500, kind: i % 3 === 0 ? "drop" : "electric" }));
const typicalFixtures: Fixture[] = Array.from({ length: 30 }, (_, i) => ({ id: `x${i}`, position: `${(i % 12) + 1}`, weightKg: 2.5 }) as unknown as Fixture);
const typicalVenue = { stageDepthMm: 10000, stageWidthMm: 14000, gridHeightMm: 16000 } as VenueInfo;
const reps = 2000;
function timeOf(f: () => unknown): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const tsTime = timeOf(() => linesetProblemsTs(typicalLines, typicalFixtures, typicalVenue));
const wasmTime = timeOf(() => linesetProblems(typicalLines, typicalFixtures, typicalVenue));
const tsNew = timeOf(() => linesetUpsTs(12, 6000, 500));
const wasmNew = timeOf(() => newLinesets(12, 6000, 500, 5000, 1000));
const hangTyp = Array.from({ length: 12 }, (_, i) => ({ x: i * 90, base: -(i % 4) * 60 - 7, len: 120 }));
const tsHang = timeOf(() => hangLevelsTs(hangTyp, 18));
const wasmHang = timeOf(() => hangLevels(hangTyp, 18));
console.log(`timing, hangLevels (12 labels): ${(tsHang * 1000).toFixed(2)} µs TypeScript, ${(wasmHang * 1000).toFixed(2)} µs module (routed)`);
console.log(`timing, linesetProblems (12 linesets, 30 fixtures, a venue): ${(tsTime * 1000).toFixed(2)} µs TypeScript, ${(wasmTime * 1000).toFixed(2)} µs module (routed)`);
console.log(`timing, newLinesets heights (12): ${(tsNew * 1000).toFixed(2)} µs TypeScript, ${(wasmNew * 1000).toFixed(2)} µs module (routed; the ids are made in TypeScript both ways)`);
console.log(`hangLevels cases ${hangCases}, with a label raised ${hangRaised}`);
console.log(`linesetProblems cases ${problemCases}, valid compared ${problemValid}, with flags ${flagged}; newLinesets cases ${newCases}, valid compared ${newValid}, refused ${newRefused}`);
console.log(`module handed ${handed} of ${(moduleCalls.get(4901) ?? 0) + (moduleCalls.get(4902) ?? 0) + (moduleCalls.get(4903) ?? 0)} calls`);
console.log(failures === 0 ? "all checks passed" : `${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
