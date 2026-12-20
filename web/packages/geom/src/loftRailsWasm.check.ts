// Checks geom.wasm's rail lofts (../rust/src/loft.rs, module 4: op 405 oneRailRings, 406 birailRings, 407 shareNearest)
// against loftShapes.ts's oneRailRingsTs, birailRingsTs and shareNearestTs bodies: the same rings and shares to the bit,
// on seeded made-up rails and sections (open and closed, uneven counts, collinear and repeated points, reversed
// closed sections, one and several sections). Each case records a throw as well as a value, so a hand-off must throw
// the same way as the TypeScript does. The routed wrappers and the module's own answers (read with wasm.strict) are
// both compared. Then times the TypeScript against the module on rails and sections of 1,000 points. Run from web/:
//   npx tsx packages/geom/src/loftRailsWasm.check.ts </dev/null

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

/** What a call gave: its value, or that it threw. */
type Outcome = { value: unknown } | { threw: true };
function outcome(fn: () => unknown): Outcome {
  try {
    return { value: fn() };
  } catch {
    return { threw: true };
  }
}
/** The module's rings as the TypeScript's, or the throw; a hand-off to the TypeScript throws in the module (strict). */
const flatRings = (r: Point3Rings): Outcome => ({ value: r.map((x) => x.flat()) });
type Point3Rings = readonly (readonly P[])[];
const asFlatRings = (o: Outcome): Outcome => ("threw" in o ? o : flatRings(o.value as Point3Rings));
const rawRings = (fn: () => unknown): Outcome => outcome(() => Array.from(fn() as ArrayLike<ArrayLike<number>>, (r) => Array.from(r)));

function compare(what: string, got: unknown, want: unknown): void {
  cases++;
  const ok = same(got, want);
  check(ok, what);
  if (ok && want !== null && typeof want === "object" && (Array.isArray(want) ? want.length > 0 : true)) nonEmpty++;
}

type P = readonly [number, number, number];
type Curve = L.LoftCurve;
const flatOf = (c: Curve[]): Float64Array => Float64Array.from(c.flatMap((k) => k.points.flat()));

/** A curve: a wobbly ring, a line with collinear points, a random scatter, or a small ring; repeats and reversal by option. */
function curve(rnd: () => number, n: number, shape: number, z: number, closed: boolean): Curve {
  const points: P[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    if (shape === 0) points.push([Math.cos(t) * (5 + rnd()), Math.sin(t) * (5 + rnd()), z]);
    else if (shape === 1) points.push([i * 2, rnd() * 0.001, z]);
    else if (shape === 2) points.push([rnd() * 10, rnd() * 10, z + rnd()]);
    else points.push([Math.cos(t) * 4, Math.sin(t) * 4, z]);
  }
  if (n > 2 && shape === 0) points.push([...points[0]] as unknown as P);
  return { points, closed };
}

/** Rails with a travel along x, y or z, and sections across them. */
const cases_: { name: string; rail: Curve; rail2: Curve; sections: Curve[] }[] = [];
for (let seed = 1; seed <= 60; seed++) {
  const rnd = prng(seed * 7001);
  const closedRail = seed % 3 === 0;
  const rail = curve(rnd, 3 + Math.floor(rnd() * 12), seed % 4 === 1 ? 1 : 2, 0, closedRail);
  // a second rail that runs alongside the first, drifting apart, for the two-rail loft
  const rail2: Curve = { points: rail.points.map((p, i) => [p[0] + 1 + i * 0.1, p[1] + rnd() * 0.5, p[2] + i * 0.05] as P), closed: closedRail };
  const count = 1 + (seed % 4);
  const sections: Curve[] = [];
  for (let c = 0; c < count; c++) {
    const n = 3 + Math.floor(rnd() * (seed % 5 === 0 ? 30 : 8));
    sections.push(curve(rnd, n, seed % 4, c * (1 + rnd()) * 3, seed % 2 === 0));
  }
  if (count > 1 && seed % 7 === 0) sections[1] = { points: [...sections[1]!.points].reverse(), closed: sections[1]!.closed };
  cases_.push({ name: `seed ${seed}`, rail, rail2, sections });
}

for (const { name, rail, rail2, sections } of cases_) {
  // one rail
  const wantOne = outcome(() => L.oneRailRingsTs(rail, sections));
  compare(`routed oneRailRings ${name}`, outcome(() => L.oneRailRings(rail, sections)), wantOne);
  const rawOne = rawRings(() =>
    wasm.strict(405, [Float64Array.from(rail.points.flat()), rail.closed ? 1 : 0, flatOf(sections), Float64Array.from(sections.map((s) => s.points.length)), Float64Array.from(sections.map((s) => (s.closed ? 1 : 0)))]),
  );
  compare(`module oneRailRings ${name}`, rawOne, asFlatRings(wantOne));

  // two rails
  const wantBi = outcome(() => L.birailRingsTs(rail, rail2, sections[0]!));
  compare(`routed birailRings ${name}`, outcome(() => L.birailRings(rail, rail2, sections[0]!)), wantBi);
  const rawBi = rawRings(() =>
    wasm.strict(406, [Float64Array.from(rail.points.flat()), rail.closed ? 1 : 0, Float64Array.from(rail2.points.flat()), rail2.closed ? 1 : 0, Float64Array.from(sections[0]!.points.flat()), sections[0]!.closed ? 1 : 0]),
  );
  compare(`module birailRings ${name}`, rawBi, asFlatRings(wantBi));

  // shares: at the points of the rail, between them, and far off
  const rnd = prng(name.length * 977 + 3);
  for (const p of [rail.points[0]!, rail.points[1] ?? rail.points[0]!, [rnd() * 20 - 5, rnd() * 20 - 5, rnd()] as P, [0, 0, 0] as P]) {
    const want = L.shareNearestTs(rail, p);
    compare(`routed shareNearest ${name}`, L.shareNearest(rail, p), want);
    compare(`module shareNearest ${name}`, wasm.strict(407, [Float64Array.from(rail.points.flat()), rail.closed ? 1 : 0, Float64Array.from(p)]), want);
  }
}

// hand-offs: an empty rail, no sections, and a point that is not finite must behave as the TypeScript does (throw or not)
{
  const good = cases_[0]!;
  const empty: Curve = { points: [], closed: false };
  compare("empty rail oneRail", outcome(() => L.oneRailRings(empty, good.sections)), outcome(() => L.oneRailRingsTs(empty, good.sections)));
  compare("no sections oneRail", outcome(() => L.oneRailRings(good.rail, [])), outcome(() => L.oneRailRingsTs(good.rail, [])));
  compare("empty rail birail", outcome(() => L.birailRings(empty, good.rail2, good.sections[0]!)), outcome(() => L.birailRingsTs(empty, good.rail2, good.sections[0]!)));
  const bad: Curve = { points: [[NaN, 0, 0], [1, 1, 0], [2, 0, 1]], closed: false };
  compare("non-finite oneRail", outcome(() => L.oneRailRings(bad, good.sections)), outcome(() => L.oneRailRingsTs(bad, good.sections)));
  compare("non-finite shareNearest", L.shareNearest(good.rail, [Infinity, 0, 0]), L.shareNearestTs(good.rail, [Infinity, 0, 0]));
}

// Timing: a 1,000-point rail, 1,000-point sections (three, and two for the birail), open and closed
function timeIt(fn: () => unknown, runs: number): number {
  fn();
  const t0 = performance.now();
  for (let i = 0; i < runs; i++) fn();
  return (performance.now() - t0) / runs;
}
{
  const ring = (n: number, r: number, z: number, closed: boolean): Curve => ({
    points: Array.from({ length: n }, (_, i) => [Math.cos((i / n) * Math.PI * 2) * r, Math.sin((i / n) * Math.PI * 2) * r, z + i * 0.01] as P),
    closed,
  });
  const rail = ring(1000, 50, 0, false);
  const rail2 = ring(1000, 60, 0, false);
  const sections = [ring(1000, 5, 0, true), ring(1000, 6, 40, true), ring(1000, 4, 80, true)];
  const t1 = timeIt(() => L.oneRailRingsTs(rail, sections), 1);
  const m1 = timeIt(() => wasm.strict(405, [flatOf([rail]), 0, flatOf(sections), Float64Array.from(sections.map((s) => s.points.length)), Float64Array.from(sections.map(() => 1))]), 1);
  console.log(`timing oneRailRings 1,000-point rail, 3 sections: TS ${t1.toFixed(2)} ms, module ${m1.toFixed(2)} ms`);
  const t2 = timeIt(() => L.birailRingsTs(rail, rail2, sections[0]!), 1);
  const m2 = timeIt(() => wasm.strict(406, [flatOf([rail]), 0, flatOf([rail2]), 0, flatOf([sections[0]!]), 1]), 1);
  console.log(`timing birailRings 1,000-point rails: TS ${t2.toFixed(2)} ms, module ${m2.toFixed(2)} ms`);
  const t3 = timeIt(() => L.shareNearestTs(sections[0]!, [3, 0, 0]), 5);
  const m3 = timeIt(() => wasm.strict(407, [flatOf([sections[0]!]), 1, Float64Array.from([3, 0, 0])]), 5);
  console.log(`timing shareNearest 1,000-point curve: TS ${t3.toFixed(3)} ms, module ${m3.toFixed(3)} ms`);
}

console.log(`loftRailsWasm: ${cases} cases, ${nonEmpty} non-empty`);
console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
