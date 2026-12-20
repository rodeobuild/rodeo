// Checks stage.wasm (the Rust in ../rust/src/sightline_coverage.rs, module 41, ops 4102 to 4104) against sightlineCoverage.ts's
// TypeScript bodies (coverageStatsTs, sampleSeatsTs, wallsOfTs), on seeded made-up input: coverages with seat scores and
// cell percents from none to forty (exact 0, 50 and 100 included, so the thresholds are hit), seat lists from none to a
// thousand sampled at the default and at odd maxima (fractional, zero, negative, NaN), and shapes of every kind: lines, rects,
// polygons, polylines (open and closed), arcs (full, partial, backwards, with no radius or centre) and texts (no walls).
// Arcs whose sweep would take more than 100,000 chords are refused: both bodies must throw the same RangeError. Compares the
// routed exports with the TypeScript bodies, the same to the bit (every number, every wall's ends, the objects' keys in
// order), and counts the module's answers and its hand-offs (through wasm.call). Then times the TypeScript against the
// module.
// Run from web/:
//   npx tsx packages/stage/src/sightlineCoverageMoreWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import type { Pt, Shape } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  coverageStats,
  coverageStatsTs,
  sampleSeats,
  sampleSeatsTs,
  wallsOf,
  wallsOfTs,
  MAX_SEATS,
  type Coverage,
} from "./sightlineCoverage.ts";
import type { Seat } from "./sightlineSeats.ts";
import type { StageFrame } from "./stageFrame.ts";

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

const rnd = prng(41001);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const chance = (p: number): boolean => rnd() < p;
const num = (lo: number, hi: number): number => lo + rnd() * (hi - lo);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const TARGET = 1500;

// coverageStats
let statCases = 0;
let statValid = 0;
for (let n = 0; n < 60000 && (statCases < TARGET || statValid < 1000); n++) {
  const seats = int(0, 40);
  const cells = int(0, 60);
  const score = () => pick([0, 50, 100, 49.999999, 100 - 1e-7, num(0, 100)]);
  const cov = {
    cols: 1,
    rows: 1,
    rect: { across0: 0, across1: 1, up0: 0, up1: 1 },
    percent: new Float32Array(Array.from({ length: cells }, score)),
    seatScores: new Float32Array(Array.from({ length: seats }, score)),
    counted: [],
    total: seats,
  } as unknown as Coverage;
  statCases++;
  const before = moduleCalls.get(4102) ?? 0;
  const ts = coverageStatsTs(cov);
  const routed = coverageStats(cov);
  check(same(routed, ts), `coverageStats ${seats} seats ${cells} cells`);
  check((moduleCalls.get(4102) ?? 0) === before + 1, "coverageStats went to the module");
  if (seats > 0 && cells > 0) statValid++;
}

// sampleSeats
let sampleCases = 0;
let sampleValid = 0;
let sampleSampled = 0;
for (let n = 0; n < 60000 && (sampleCases < TARGET || sampleValid < 1000); n++) {
  const count = pick([0, 1, 5, 300, 301, int(0, 1000)]);
  const seats: Seat[] = Array.from({ length: count }, (_, k) => ({ across: k, up: -k }) as unknown as Seat);
  const max = pick([MAX_SEATS, MAX_SEATS, 1, 7, 2.5, 299, 0, -1, NaN, num(1, 400)]);
  sampleCases++;
  const before = moduleCalls.get(4103) ?? 0;
  const ts = sampleSeatsTs(seats, max);
  const routed = sampleSeats(seats, max);
  check(same(routed, ts), `sampleSeats ${count} seats, max ${max}`);
  if (count > max) {
    check((moduleCalls.get(4103) ?? 0) === before + 1, "sampleSeats went to the module");
    sampleSampled++;
  }
  if (count > 0 && Number.isFinite(max)) sampleValid++;
}

// wallsOf: every kind of shape, and the arcs refused
const frameOf = (): StageFrame => ({ x: num(-3000, 3000), y: num(-3000, 3000), upDeg: pick([90, 0, 45, 180, 270, num(-720, 720)]) });
function pts(k: number): Pt[] {
  return Array.from({ length: k }, () => ({ x: num(-8000, 8000), y: num(-8000, 8000) }));
}
function shapeCase(): { shape: Shape; frame: StageFrame } {
  const kind = pick(["line", "rect", "polygon", "polyline", "arc", "arc", "text"] as const);
  const base = { kind, points: [], closed: false, bbox: null } as unknown as Shape;
  let shape: Shape;
  if (kind === "line") shape = { ...base, points: pts(2) };
  else if (kind === "rect") shape = { ...base, points: pts(4), closed: true };
  else if (kind === "polygon") shape = { ...base, points: pts(int(0, 9)), closed: true };
  else if (kind === "polyline") shape = { ...base, points: pts(int(0, 9)), closed: chance(0.5) };
  else if (kind === "arc") {
    shape = {
      ...base,
      center: { x: num(-4000, 4000), y: num(-4000, 4000) },
      rx: pick([0, -5, num(100, 6000)]),
      ry: pick([undefined, num(100, 6000)]),
      startAngle: pick([0, 45, num(-720, 720), undefined]),
      sweepAngle: pick([360, -360, 90, 720, 0, -45, num(-400, 400), undefined, NaN]),
    } as unknown as Shape;
    if (chance(0.1)) (shape as { center?: Pt }).center = undefined;
  } else shape = { ...base, text: "x" } as unknown as Shape;
  return { shape, frame: frameOf() };
}

let wallCases = 0;
let wallValid = 0;
let wallsNonEmpty = 0;
let wallRefused = 0;
for (let n = 0; n < 60000 && (wallCases < TARGET || wallValid < 1000); n++) {
  const c = shapeCase();
  wallCases++;
  const before = moduleCalls.get(4104) ?? 0;
  const ts = wallsOfTs(c.shape, c.frame);
  const routed = wallsOf(c.shape, c.frame);
  check(same(routed, ts), `wallsOf ${JSON.stringify([c.shape.kind, c.shape.points?.length, c.frame])}`);
  if (routed.length > 0 && (moduleCalls.get(4104) ?? 0) === before) check(false, "wallsOf with walls went to the module");
  wallValid++;
  if (ts.length > 0) wallsNonEmpty++;
}
// an arc that would take more chords than the bound: both bodies refuse it the same way
for (const sweep of [1e9, Infinity]) {
  const shape = { kind: "arc", points: [], closed: false, bbox: null, center: { x: 0, y: 0 }, rx: 1000, ry: 1000, startAngle: 0, sweepAngle: sweep } as unknown as Shape;
  let a = "";
  let b = "";
  try {
    wallsOfTs(shape, { x: 0, y: 0, upDeg: 90 });
  } catch (e) {
    a = String(e);
  }
  try {
    wallsOf(shape, { x: 0, y: 0, upDeg: 90 });
  } catch (e) {
    b = String(e);
  }
  check(a !== "" && a === b, `wallsOf refuses an arc of sweep ${sweep} in both bodies`);
  wallRefused++;
}

// timings: a typical proscenium-width arc of 180 degrees, and a closed polygon of eight corners
const arc = { kind: "arc", points: [], closed: false, bbox: null, center: { x: 0, y: 0 }, rx: 5000, ry: 5000, startAngle: 0, sweepAngle: 180 } as unknown as Shape;
const poly = { kind: "polygon", points: pts(8), closed: true, bbox: null } as unknown as Shape;
const frame0: StageFrame = { x: 0, y: 0, upDeg: 90 };
const reps = 2000;
function timeOf(f: () => unknown): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const times: [string, () => unknown, () => unknown][] = [
  ["wallsOf (arc, 180 degrees)", () => wallsOfTs(arc, frame0), () => wallsOf(arc, frame0)],
  ["wallsOf (polygon, 8 corners)", () => wallsOfTs(poly, frame0), () => wallsOf(poly, frame0)],
];
for (const [name, ts, routed] of times) {
  console.log(`timing, ${name}: ${(timeOf(ts) * 1000).toFixed(2)} µs TypeScript, ${(timeOf(routed) * 1000).toFixed(2)} µs module (routed)`);
}
const bigCov = { percent: new Float32Array(2000).map((_, i) => (i * 7) % 101), seatScores: new Float32Array(300).map((_, i) => (i * 3) % 101) } as unknown as Coverage;
console.log(`timing, coverageStats (300 seats, 2,000 cells): ${(timeOf(() => coverageStatsTs(bigCov)) * 1000).toFixed(2)} µs TypeScript, ${(timeOf(() => coverageStats(bigCov)) * 1000).toFixed(2)} µs module (routed)`);
const bigSeats: Seat[] = Array.from({ length: 1000 }, (_, k) => ({ across: k, up: 0 }) as unknown as Seat);
console.log(`timing, sampleSeats (1,000 seats to 300): ${(timeOf(() => sampleSeatsTs(bigSeats, MAX_SEATS)) * 1000).toFixed(2)} µs TypeScript, ${(timeOf(() => sampleSeats(bigSeats, MAX_SEATS)) * 1000).toFixed(2)} µs module (routed)`);
console.log(`coverageStats cases ${statCases}, valid compared ${statValid}; sampleSeats cases ${sampleCases}, sampled through the module ${sampleSampled}; wallsOf cases ${wallCases}, with walls ${wallsNonEmpty}, refused ${wallRefused}`);
console.log(`module handed ${handed} of ${(moduleCalls.get(4102) ?? 0) + (moduleCalls.get(4103) ?? 0) + (moduleCalls.get(4104) ?? 0)} calls`);
console.log(failures === 0 ? "all checks passed" : `${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
