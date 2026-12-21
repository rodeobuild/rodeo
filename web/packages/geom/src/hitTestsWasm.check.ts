// Checks geom.wasm (rust/src/hit_tests.rs, module 43, ops 4301 to 4303) against the TypeScript bodies of the editor's
// pointer hit tests (hitTests.ts: planLinesHitTs, boxesInPolygonTs). Seeded made-up input: plan lines of none to many
// pieces, with and without a placing matrix (rotated, mirrored, scaled, huge and tiny), pointers on a line, off it and
// far away, tolerances of zero, a pixel, huge and NaN; polygons of 0 to 9 points (degenerate, concave, self-touching,
// collinear, NaN), boxes of every size (points, slivers, enclosing the polygon, far away, NaN) for both the window and the
// crossing tests. Each case is answered the same by the module and the TypeScript; the routed calls run strictly, so
// every case must reach the module. Then times the TypeScript and the module on a 5,000-piece line set and on a
// 2,000-box selection. Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/geom/src/hitTestsWasm.check.ts
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Affine, BBox, Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { boxesInPolygon, boxesInPolygonTs, planLinesHit, planLinesHitTs } from "./hitTests.ts";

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
const moduleCalls = new Map<number, number>();
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 4301 && op <= 4303 && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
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
const rnd = prng(20261221);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];
const range = (lo: number, hi: number): number => lo + rnd() * (hi - lo);

function sameNumber(a: number, b: number): boolean {
  return Object.is(a, b);
}

function randomMatrix(): Affine | undefined {
  if (rnd() < 0.4) return undefined;
  const k = pick([1, 1, 2.5, 1e-4, 1e4, -1]);
  return {
    a: pick([k, Math.cos(range(-7, 7)) * k, 0, NaN]),
    b: pick([0, Math.sin(range(-7, 7)) * k, 1e6]),
    c: pick([0, range(-3, 3), -0]),
    d: pick([k, -k, 0.5]),
    e: range(-1000, 1000),
    f: pick([range(-1000, 1000), 0, NaN]),
  } as Affine;
}

function randomLines(): Float64Array {
  const pieces = pick([0, 1, 2, 3, 8, 40]);
  const out = new Float64Array(4 * pieces + pick([0, 0, 1, 3]));
  for (let i = 0; i < 4 * pieces; i++) out[i] = pick([range(-200, 200), range(-1e3, 1e3), 0, 5, NaN]);
  return out;
}

function randomPointFor(lines: Float64Array): Pt {
  if (lines.length >= 2 && rnd() < 0.4) {
    const k = int(0, Math.floor(lines.length / 2) - 1) * 2;
    return { x: lines[k] + range(-1, 1), y: lines[k + 1] + range(-1, 1) };
  }
  return pick([{ x: range(-300, 300), y: range(-300, 300) }, { x: 0, y: 0 }, { x: NaN, y: 1 }, { x: 1e9, y: -1e9 }]);
}

let lineCases = 0;
let lineHits = 0;
for (let c = 0; c < 12000; c++) {
  const lines = randomLines();
  const m = randomMatrix();
  const p = randomPointFor(lines);
  const tol = pick([0, 1, 4, 12, 1e6, NaN, range(0, 20)]);
  const before = moduleCalls.get(4301) ?? 0;
  const got = planLinesHit(p, lines, m, tol);
  const want = planLinesHitTs(p, lines, m, tol);
  check((moduleCalls.get(4301) ?? 0) === before + 1, `planLinesHit case ${c} reaches the module`);
  check(got === want, `planLinesHit case ${c}: module ${got}, TypeScript ${want}`);
  lineCases++;
  if (want) lineHits++;
}
console.log(`planLinesHit: ${lineCases} cases, ${lineHits} hits`);
// held lines (ops 4304 to 4306): the lines asked again are kept in the module, and their later answers come from its copy,
// run strictly and counted (op 4305 is the fast lane's planHeld, fastNumber)
const fastNumberWasm = wasm as unknown as { fastNumber: (op: number, input: unknown, strict?: boolean) => unknown };
const realFastNumber = fastNumberWasm.fastNumber;
let heldAnswers = 0;
fastNumberWasm.fastNumber = (op: number, input: unknown, strict?: boolean): unknown => {
  if (op === 4305 && wasm.inUse()) {
    heldAnswers++;
    return realFastNumber.call(wasm, op, input, true);
  }
  return realFastNumber.call(wasm, op, input, strict);
};
let heldCases = 0;
for (let c = 0; c < 2000; c++) {
  const lines = randomLines();
  const m = randomMatrix();
  for (let r = 0; r < 4; r++) {
    const p = randomPointFor(lines);
    const tol = pick([0, 1, 4, 12, 1e6, NaN, range(0, 20)]);
    const got = planLinesHit(p, lines, m, tol);
    const want = planLinesHitTs(p, lines, m, tol);
    check(got === want, `held planLinesHit case ${c} ask ${r}: module ${got}, TypeScript ${want}`);
    heldCases++;
  }
}
check(heldAnswers > 0, "the module answered held plan lines");
console.log(`held planLinesHit: ${heldCases} asks of lines asked again, ${heldAnswers} answered from the module's copy`);

function randomPoly(): Pt[] {
  const n = pick([0, 1, 2, 3, 3, 4, 5, 6, 9]);
  const shape = pick(["random", "random", "square", "collinear", "nan"]);
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    if (shape === "square") out.push(pick([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]));
    else if (shape === "collinear") out.push({ x: i * 10, y: i * 10 });
    else if (shape === "nan") out.push({ x: i === 1 ? NaN : range(-100, 100), y: range(-100, 100) });
    else out.push({ x: range(-100, 100), y: range(-100, 100) });
  }
  return out;
}

function randomBox(): BBox {
  const x0 = range(-150, 150);
  const y0 = range(-150, 150);
  const w = pick([0, 0, range(0, 5), range(0, 60), range(0, 400), NaN]);
  const h = pick([0, range(0, 5), range(0, 60), range(0, 400)]);
  return { x0, y0, x1: x0 + w, y1: y0 + h };
}

let boxCases = 0;
let boxHits = 0;
for (let c = 0; c < 4000; c++) {
  const poly = randomPoly();
  const boxes: BBox[] = [];
  const count = pick([0, 1, 2, 5, 30, 120]);
  for (let i = 0; i < count; i++) boxes.push(randomBox());
  for (const crossing of [false, true]) {
    const before = moduleCalls.get(crossing ? 4303 : 4302) ?? 0;
    const got = boxesInPolygon(poly, boxes, crossing);
    const want = boxesInPolygonTs(poly, boxes, crossing);
    check((moduleCalls.get(crossing ? 4303 : 4302) ?? 0) === before + 1, `boxesInPolygon case ${c} reaches the module`);
    check(got.length === want.length, `boxesInPolygon case ${c} length`);
    for (let i = 0; i < want.length; i++) {
      check(sameNumber(got[i], want[i]), `boxesInPolygon case ${c} crossing ${crossing} box ${i}: module ${got[i]}, TypeScript ${want[i]}`);
      boxCases++;
      if (want[i] === 1) boxHits++;
    }
  }
}
console.log(`boxesInPolygon: ${boxCases} box answers, ${boxHits} inside or touching`);

// timing: a dense plan (5,000 pieces) and a selection of 2,000 boxes round a 300-point lasso
const dense = new Float64Array(20000);
for (let i = 0; i < dense.length; i++) dense[i] = range(-500, 500);
const pointer = { x: 1e6, y: 1e6 }; // a miss, so the scan runs the whole plan
const lasso: Pt[] = [];
for (let i = 0; i < 300; i++) {
  const t = (i / 300) * 2 * Math.PI;
  lasso.push({ x: Math.cos(t) * 400, y: Math.sin(t) * 400 });
}
const selection: BBox[] = [];
for (let i = 0; i < 2000; i++) selection.push(randomBox());
function time(f: () => unknown): number {
  for (let i = 0; i < 20; i++) f();
  const runs: number[] = [];
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    for (let i = 0; i < 50; i++) f();
    runs.push((performance.now() - t0) / 50);
  }
  return Math.min(...runs);
}
const tsLines = time(() => planLinesHitTs(pointer, dense, undefined, 2));
const wLines = time(() => planLinesHit(pointer, dense, undefined, 2));
const tsBoxes = time(() => boxesInPolygonTs(lasso, selection, true));
const wBoxes = time(() => boxesInPolygon(lasso, selection, true));
console.log(`timing, warm, best of five (ms): planLinesHit 5,000 pieces TS ${tsLines.toFixed(4)}, module ${wLines.toFixed(4)}; boxesInPolygon 2,000 boxes TS ${tsBoxes.toFixed(4)}, module ${wBoxes.toFixed(4)}`);

check(failures === 0, "hit tests: no differences");
console.log(failures === 0 ? "hitTestsWasm: 0 differences" : `hitTestsWasm: ${failures} differences`);
if (failures > 0) process.exitCode = 1;
