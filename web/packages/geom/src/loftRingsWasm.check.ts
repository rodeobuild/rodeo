// Checks geom.wasm's loftRings (../rust/src/loft.rs, module 4: op 404) against loftShapes.ts's loftRingsTs body: the
// same rings to the bit, on seeded made-up sections (open and closed, uneven point counts, collinear points, repeated
// points, reversed closed sections, one, two and many sections, ruled and curved, with and without a closed loop).
// The routed wrapper and the module's own answer (read with wasm.strict) are both compared. A non-finite point or an
// empty section list must hand over to the TypeScript. Then times the TypeScript against the module on rings of
// 1,000 points. Run from web/:
//   npx tsx packages/geom/src/loftRingsWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import * as L from "./loftShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** Two values the same to the bit (NaN and -0 included), arrays with the same items in the same order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function compare(what: string, got: unknown, want: unknown): void {
  cases++;
  const ok = same(got, want);
  check(ok, what);
  if (ok && Array.isArray(want) && want.length > 0) nonEmpty++;
}

type P = readonly [number, number, number];
type Curve = L.LoftCurve;

/** A section: n points on a wobbly ring, a line, or random, with options for repeats and collinear runs. */
function section(rnd: () => number, n: number, shape: number, z: number, closed: boolean): Curve {
  const points: P[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    if (shape === 0) points.push([Math.cos(t) * (5 + rnd()), Math.sin(t) * (5 + rnd()), z]);
    else if (shape === 1) points.push([i * 2, rnd() * 0.001, z]);
    else if (shape === 2) points.push([rnd() * 10, rnd() * 10, z + rnd()]);
    else points.push([Math.cos(t) * 4, Math.sin(t) * 4, z]);
  }
  // a repeat and the closing point of a closed curve
  if (n > 2 && shape === 0) points.push([...points[0]] as unknown as P);
  return { points, closed };
}

const cases_: { name: string; curves: Curve[] }[] = [];
for (let seed = 1; seed <= 90; seed++) {
  const rnd = prng(seed * 6007);
  const count = 1 + (seed % 6);
  const closed = seed % 3 === 0;
  const curves: Curve[] = [];
  for (let c = 0; c < count; c++) {
    const n = 3 + Math.floor(rnd() * (seed % 4 === 0 ? 40 : 9));
    curves.push(section(rnd, n, seed % 4, c * (1 + rnd()), closed));
  }
  // a reversed closed section, to exercise sameWay
  if (closed && count > 1 && seed % 5 === 0) curves[1] = { points: [...curves[1]!.points].reverse(), closed: true };
  cases_.push({ name: `seed ${seed}`, curves });
}

const options: L.LoftOptions[] = [
  { ruled: false, closed: false, solid: false },
  { ruled: true, closed: false, solid: false },
  { ruled: false, closed: true, solid: false },
  { ruled: true, closed: true, solid: false },
];
for (const { name, curves } of cases_) {
  for (const o of options) {
    const want = L.loftRingsTs(curves, o);
    compare(`routed loftRings ${name} ruled ${o.ruled} closed ${o.closed}`, L.loftRings(curves, o), want);
    const flat = Float64Array.from(curves.flatMap((c) => c.points.flat()));
    const raw = wasm.strict(404, [flat, Float64Array.from(curves.map((c) => c.points.length)), Float64Array.from(curves.map((c) => (c.closed ? 1 : 0))), o.ruled ? 1 : 0, o.closed ? 1 : 0]);
    compare(`module loftRings ${name} ruled ${o.ruled} closed ${o.closed}`, Array.from(raw as ArrayLike<ArrayLike<number>>, (r) => Array.from(r)), want.map((r) => r.flat()));
  }
}

// the hand-offs: a non-finite point, and no sections at all
{
  const bad: Curve[] = [
    { points: [[0, 0, 0], [1, 0, 0], [Number.NaN, 1, 0]], closed: false },
    { points: [[0, 0, 0], [1, 0, 0], [1, 1, 0]], closed: false },
  ];
  cases++;
  const routed = L.loftRings(bad, { ruled: false, closed: false, solid: false });
  compare("non-finite section hands over to the TypeScript", routed, L.loftRingsTs(bad, { ruled: false, closed: false, solid: false }));
  let threw = false;
  try {
    wasm.strict(404, [Float64Array.from([0, 0, 0, 1, 0, 0, Number.NaN, 1, 0, 1, 1, 0]), Float64Array.from([3, 3]), Float64Array.from([0, 0]), 0, 0]);
  } catch {
    threw = true;
  }
  check(threw, "module hands a non-finite section over (strict throws)");
  cases++;
  let emptyThrew = false;
  try {
    L.loftRingsTs([], { ruled: false, closed: false, solid: false });
  } catch {
    emptyThrew = true;
  }
  compare("no sections: routed agrees with the TypeScript", (() => {
    try {
      return L.loftRings([], { ruled: false, closed: false, solid: false });
    } catch {
      return "threw";
    }
  })(), emptyThrew ? "threw" : "returned");
}

// Timing: three sections of 1,000 points each (a wobbly ring, a curve and a ring), curved, open and closed
function timeIt(fn: () => unknown, runs: number): number {
  fn();
  const t0 = performance.now();
  for (let i = 0; i < runs; i++) fn();
  return (performance.now() - t0) / runs;
}
{
  const rnd = prng(7);
  const sections: Curve[] = [0, 1, 2].map((k) => section(rnd, 1000, k === 1 ? 2 : 0, k * 3, false));
  const opts = { ruled: false, closed: false, solid: false };
  const flat = Float64Array.from(sections.flatMap((c) => c.points.flat()));
  const counts = Float64Array.from(sections.map((c) => c.points.length));
  const closes = Float64Array.from(sections.map(() => 0));
  const tTs = timeIt(() => L.loftRingsTs(sections, opts), 3);
  const tMod = timeIt(() => wasm.strict(404, [flat, counts, closes, 0, 0]), 3);
  console.log(`timing loftRings 3 sections of 1,000 points: TS ${tTs.toFixed(2)} ms, module ${tMod.toFixed(2)} ms`);
}

console.log(`loftRingsWasm: ${cases} cases, ${nonEmpty} non-empty`);
console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
