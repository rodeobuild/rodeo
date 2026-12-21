// Checks stage.wasm (the Rust in ../rust/src/cable_shapes.rs, module 26, ops 2601 between and 2602 cable) against
// cableShapes.ts's betweenTs and cableTs, on seeded made-up inputs: open and closed paths (with repeated points, one-point
// and two-point paths), stretches from before the start to past the end, backwards and round a closed path the shorter
// way; cables with every connector and end marker, parts of several lengths, labels (blank, spaced, astral characters,
// a box or not) and bad numbers (handed to the TypeScript). Compares the routed exports with the TypeScript bodies, the
// same to the bit, and counts the module's answers (a call the module hands back is not an answer). Then times the
// TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/cableShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { between, betweenTs, cable, cableParts, cablePartsTs, cableTs, nearestAlong, nearestAlongTs, pathLength, pathLengthTs, type Cable, type ConnectorMarker, type EndMarker } from "./cableShapes.ts";

let failures = 0;
let cases = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// calls made, and the ones the module answered (not handed back to the TypeScript)
const calls = new Map<number, number>();
const answers = new Map<number, number>();
const realCall = wasm.call.bind(wasm);
(wasm as unknown as { call: unknown }).call = (op: number, args: unknown[]) => {
  calls.set(op, (calls.get(op) ?? 0) + 1);
  const out = realCall(op, args as never);
  if (out !== NO_WASM) answers.set(op, (answers.get(op) ?? 0) + 1);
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

const rnd = prng(26001);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const chance = (p: number): boolean => rnd() < p;
const finite = (xs: readonly number[]): boolean => xs.every(Number.isFinite);

type P = { x: number; y: number };
const COORDS = [0, 300, -450, 1200.5, 2400, -80, 5000];

/** A made-up path of 1 to 7 points, sometimes repeating the last point (a zero-length run). */
function path(valid: boolean): P[] {
  const n = 1 + Math.floor(rnd() * 7);
  const pts: P[] = [];
  for (let i = 0; i < n; i++) {
    if (i > 0 && chance(0.12)) pts.push({ ...pts[i - 1]! });
    else pts.push({ x: pick(COORDS), y: pick(COORDS) });
  }
  if (!valid && chance(0.5)) pts[Math.floor(rnd() * pts.length)] = { x: NaN, y: 0 };
  return pts;
}

const TARGET = 1500;

// ---- between ----
let betweenCases = 0;
let betweenValid = 0;
let betweenAnswered = 0;
let betweenNonEmpty = 0;
for (let n = 0; n < 60000 && (betweenCases < TARGET || betweenValid < 1000); n++) {
  const valid = chance(0.9);
  const pts = path(valid);
  const closed = chance(0.4);
  const length = pathLength(closed && pts.length > 2 ? [...pts, pts[0]!] : pts);
  const span = () => (valid ? rnd() * length * 1.6 - length * 0.2 : pick([NaN, -Infinity, 0]));
  const from = valid ? (chance(0.1) ? 0 : span()) : span();
  const to = valid ? (chance(0.1) ? length : span()) : span();
  const before = answers.get(2601) ?? 0;
  const ts = betweenTs(pts, closed, from, to);
  const routed = between(pts, closed, from, to);
  check(same(routed, ts), `between ${JSON.stringify([pts, closed, from, to])}`);
  const answered = (answers.get(2601) ?? 0) - before;
  // by what the numbers are, not by the case's label: a "bad" case can come out all finite
  if (finite([from, to, ...pts.flatMap((q) => [q.x, q.y])])) {
    betweenValid++;
    check(answered === 1, `between went to the module (${JSON.stringify([pts, closed, from, to])})`);
  } else {
    check(answered === 0, `between with a bad number was handed to the TypeScript (${JSON.stringify([from, to])})`);
  }
  betweenAnswered += answered;
  betweenCases++;
  if (ts.length > 0) betweenNonEmpty++;
}
check(betweenAnswered > 0, "between answered at least once");

// ---- cable ----
const CONNECTORS: ConnectorMarker[] = ["none", "chevron", "tick", "dot"];
const ENDS: EndMarker[] = ["none", "arrow", "dot"];
const LABELS = ["", "   ", "C-01", " FOH 12 m ", "A\u{1F600}B", "Ω-3", "L1 · 45 m"];
const PART_LENGTHS = [1000, 2500, 600, 3000, 0, 400.5];
const TEXT_HEIGHTS = [50, 100, 180.5, 0];
const SIZES = [0, 40, 120, 250.5, -20];

let cableCases = 0;
let cableValid = 0;
let cableAnswered = 0;
let cableDrawn = 0;
for (let n = 0; n < 60000 && (cableCases < TARGET || cableValid < 1000); n++) {
  const valid = chance(0.88);
  const outline = path(valid);
  const parts = Array.from({ length: Math.floor(rnd() * 5) }, () => pick(PART_LENGTHS));
  if (!valid && chance(0.5)) parts.push(NaN);
  const c: Cable = {
    connector: pick(CONNECTORS),
    start: pick(ENDS),
    end: pick(ENDS),
    label: pick(LABELS),
    labelFill: chance(0.4),
  };
  const size = valid ? pick(SIZES) : pick([NaN, 40]);
  const textSize = valid ? pick(TEXT_HEIGHTS) : pick([NaN, 50]);
  const before = answers.get(2602) ?? 0;
  const ts = cableTs(outline, parts, c, size, textSize);
  const routed = cable(outline, parts, c, size, textSize);
  check(same(routed, ts), `cable ${JSON.stringify([outline, parts, c, size, textSize])}`);
  const answered = (answers.get(2602) ?? 0) - before;
  if (finite([size, textSize, ...parts, ...outline.flatMap((q) => [q.x, q.y])])) {
    cableValid++;
    check(answered === 1, `cable went to the module (${JSON.stringify([outline, parts, c, size, textSize])})`);
  } else {
    check(answered === 0, `cable with a bad number was handed to the TypeScript (${JSON.stringify([size, textSize])})`);
  }
  cableAnswered += answered;
  cableCases++;
  if (ts.drawing.lines.length + ts.drawing.filled.length + ts.drawing.texts.length > 0) cableDrawn++;
}
check(cableAnswered > 0, "cable answered at least once");

// ---- pathLength (op 2603), nearestAlong (op 2604), cableParts (op 2605): seeded paths (open and closed, repeated points),
// points near and far from them, and stock lists with repeats, zeros and negatives; the messages come from the TypeScript
// (the module hands those back), the numbers from the module
{
  const q = prng(2603);
  const span = (lo: number, hi: number) => lo + q() * (hi - lo);
  const same2 = (a: unknown, b: unknown): boolean => {
    if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same2(x, b[i]));
    if (a && b && typeof a === "object" && typeof b === "object") return JSON.stringify(a) === JSON.stringify(b) && same2(Object.values(a), Object.values(b));
    return a === b;
  };
  for (let i = 0; i < 800; i++) {
    const n = 2 + Math.floor(q() * 12);
    const pts = Array.from({ length: n }, () => ({ x: span(-500, 500), y: span(-500, 500) }));
    if (i % 9 === 0) pts[1] = { ...pts[0] };
    const closed = i % 3 === 0;
    const p = { x: span(-700, 700), y: span(-700, 700) };
    const want = pathLengthTs(pts);
    check(Object.is(pathLength(pts), want), `pathLength ${i}: module against TypeScript`);
    cases++;
    const nw = nearestAlongTs(pts, closed, p);
    const ng = nearestAlong(pts, closed, p);
    check(same2(ng, nw), `nearestAlong ${i}: module ${JSON.stringify(ng)} against TypeScript ${JSON.stringify(nw)}`);
    cases++;
  }
  for (let i = 0; i < 800; i++) {
    const length = i % 40 === 0 ? 0 : span(-5, 3000);
    const stock = Array.from({ length: Math.floor(q() * 6) }, () => pick2(q, [0, 25, 50, 100, 150, 200, 250, 300, 500, 1000, 1200, 3000, -10, 2.5, 25]));
    const want = cablePartsTs(length, stock);
    const got = cableParts(length, stock);
    check(same2(got, want), `cableParts ${i} (${length}, ${JSON.stringify(stock)}): ${JSON.stringify(got)} against ${JSON.stringify(want)}`);
    cases++;
  }
}
function pick2<T>(q: () => number, xs: readonly T[]): T {
  return xs[Math.floor(q() * xs.length)]!;
}

// the fast lane, strict (a hand-off throws here instead of answering from the TypeScript): pathLength (2603), nearestAlong
// (2604) and cableParts (2605, the parts; the messages are not the module's, so those must come back NO_WASM)
{
  const fq = prng(26005);
  const fspan = (lo: number, hi: number) => lo + fq() * (hi - lo);
  for (let i = 0; i < 800; i++) {
    const n = 2 + Math.floor(fq() * 12);
    const pts = Array.from({ length: n }, () => ({ x: fspan(-500, 500), y: fspan(-500, 500) }));
    const closed = i % 3 === 0;
    const p = { x: fspan(-700, 700), y: fspan(-700, 700) };
    const flat = pts.flatMap((q) => [q.x, q.y]);
    const len = wasm.fastNumber(2603, Float64Array.of(n, ...flat), true);
    check(Object.is(len, pathLengthTs(pts)), `pathLength fast lane ${i} differs`);
    const f = wasm.fast(2604, Float64Array.of(n, ...flat, closed ? 1 : 0, p.x, p.y), true) as Float64Array;
    const nw = nearestAlongTs(pts, closed, p);
    check(Object.is(f[0], nw.d) && Object.is(f[1], nw.at.x) && Object.is(f[2], nw.at.y), `nearestAlong fast lane ${i} differs`);
    cases += 2;
  }
  for (let i = 0; i < 800; i++) {
    const length = i % 40 === 0 ? 0 : fspan(-5, 3000);
    const stock = Array.from({ length: Math.floor(fq() * 6) }, () => pick2(fq, [0, 25, 50, 100, 150, 200, 250, 300, 500, 1000, 1200, 3000, -10, 2.5, 25]));
    const want = cablePartsTs(length, stock);
    if (typeof want === "string") {
      check(wasm.fast(2605, Float64Array.of(length, ...stock)) === NO_WASM, `cableParts fast lane ${i} should hand a message back`);
    } else {
      const f = wasm.fast(2605, Float64Array.of(length, ...stock), true) as Float64Array;
      const parts = Array.from(f.subarray(2, 2 + f[1]!));
      check(f[0] === 0 && parts.length === want.length && parts.every((x, k) => Object.is(x, want[k])), `cableParts fast lane ${i} (${length}, ${JSON.stringify(stock)}) differs`);
    }
    cases++;
  }
}

// ---- timing: a typical cable (a 4-corner run, stock parts, connector dots and arrows, a boxed label) and stretch ----
const typicalOutline: P[] = [
  { x: 0, y: 0 },
  { x: 6000, y: 0 },
  { x: 6000, y: 4000 },
  { x: 9000, y: 4000 },
];
const typicalParts = [2000, 2000, 1500, 1000];
const typicalCable: Cable = { connector: "dot", start: "arrow", end: "arrow", label: "FOH-01 · 45 m", labelFill: true };
const typicalPath: P[] = [...typicalOutline, { x: 9000, y: 9000 }, { x: 0, y: 9000 }];
const reps = 400;
function timeOf(f: () => unknown): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const cableTsTime = timeOf(() => cableTs(typicalOutline, typicalParts, typicalCable, 120, 100));
const cableWasmTime = timeOf(() => cable(typicalOutline, typicalParts, typicalCable, 120, 100));
const betweenTsTime = timeOf(() => betweenTs(typicalPath, true, 500, 9000));
const betweenWasmTime = timeOf(() => between(typicalPath, true, 500, 9000));
check(same(cable(typicalOutline, typicalParts, typicalCable, 120, 100), cableTs(typicalOutline, typicalParts, typicalCable, 120, 100)), "the typical cable agrees");
check(same(between(typicalPath, true, 500, 9000), betweenTs(typicalPath, true, 500, 9000)), "the typical stretch agrees");
console.log(`timing, cable typical (4 corners, 4 parts, dot connectors, arrow ends, boxed label): ${(cableTsTime * 1000).toFixed(2)} µs TypeScript, ${(cableWasmTime * 1000).toFixed(2)} µs module (routed)`);
console.log(`timing, between typical (closed 5-corner path, 500 to 9000 mm): ${(betweenTsTime * 1000).toFixed(2)} µs TypeScript, ${(betweenWasmTime * 1000).toFixed(2)} µs module (routed)`);
console.log(`between: ${betweenCases} cases, ${betweenNonEmpty} non-empty, ${betweenValid} valid compared, module answers ${answers.get(2601) ?? 0} (calls ${calls.get(2601) ?? 0})`);
console.log(`cable: ${cableCases} cases, ${cableDrawn} drawn, ${cableValid} valid compared, module answers ${answers.get(2602) ?? 0} (calls ${calls.get(2602) ?? 0})`);
{
  const path = [
    { x: 0, y: 0 },
    { x: 1200, y: 0 },
    { x: 1200, y: 800 },
    { x: 2400, y: 800 },
    { x: 2400, y: 0 },
  ];
  const near = { x: 1300, y: 300 };
  const stock = [300, 1200, 3000];
  const timeIt = (f: () => unknown): number => {
    for (let i = 0; i < 300; i++) f();
    const n = 20000;
    const start = performance.now();
    for (let i = 0; i < n; i++) f();
    return ((performance.now() - start) / n) * 1000;
  };
  console.log(`timing, pathLength 5 points: ${timeIt(() => pathLengthTs(path)).toFixed(2)} µs TypeScript, ${timeIt(() => pathLength(path)).toFixed(2)} µs module (routed)`);
  console.log(`timing, nearestAlong 5 points: ${timeIt(() => nearestAlongTs(path, false, near)).toFixed(2)} µs TypeScript, ${timeIt(() => nearestAlong(path, false, near)).toFixed(2)} µs module (routed)`);
  console.log(`timing, cableParts 2,500 mm from 3 stock lengths: ${timeIt(() => cablePartsTs(2500, stock)).toFixed(2)} µs TypeScript, ${timeIt(() => cableParts(2500, stock)).toFixed(2)} µs module (routed)`);
}
console.log(`path length, nearest point and parts: ${cases} cases`);
console.log(`cableShapes: failures ${failures}`);
if (failures) process.exit(1);
console.log("all checks passed");
