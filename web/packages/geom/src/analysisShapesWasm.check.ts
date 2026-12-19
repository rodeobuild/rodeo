// Checks geom.wasm's analysis (../rust/src/analysis.rs, module 7: op 701 closest, 702 meshCrossing, 703 curvesMeet,
// 704 curveCrossings, 705 curveBend, 706 surfaceBend) against analysisShapes.ts's *Ts bodies: the same values to the
// bit on seeded made-up things: points, open and closed curves (self-crossing, collinear, repeated points), cubes,
// prisms, spheres, open shells, shells with holes, degenerate and duplicate triangles, and empty things. Each case
// records a throw as well as a value: a case the TypeScript throws on must throw in the module too, and a case it
// answers must be answered by the module (no hand-off for finite input). The routed exports and the module's own
// answers (read with wasm.strict) are both compared. Then times the TypeScript against the module on a 100,000
// triangle sphere and a 1,000-point curve. Run from web/:
//   npx tsx packages/geom/src/analysisShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import * as A from "./analysisShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handOffs = 0;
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

type Outcome = { value: unknown } | { threw: true };
function outcome(fn: () => unknown): Outcome {
  try {
    return { value: fn() };
  } catch {
    return { threw: true };
  }
}

/**
 * One case. The routed export must give the TypeScript's value (or throw where it throws). The module must answer on
 * its own (wasm.strict does not throw) unless the TypeScript throws too: a hand-off on finite input is a failure.
 */
function compare(name: string, ts: () => unknown, routed: () => unknown, strict: () => unknown): void {
  cases++;
  const want = outcome(ts);
  const got = outcome(routed);
  const direct = outcome(strict);
  const sameValue = "threw" in want ? "threw" in got : "value" in got && same(got.value, want.value);
  const moduleAnswers = "threw" in want ? "threw" in direct : !("threw" in direct);
  if (!moduleAnswers) handOffs++;
  if (!sameValue || !moduleAnswers) {
    check(false, `${name}: ${sameValue ? "" : "module and TypeScript differ"}${moduleAnswers ? "" : " (the module handed off finite input)"}`);
    return;
  }
  if ("value" in want && JSON.stringify(want.value)?.length > 4) nonEmpty++;
}

// ---- made-up things ----

type Pt = readonly [number, number, number];
const rnd = (r: () => number, lo: number, hi: number): number => lo + (hi - lo) * r();
const pt = (r: () => number, s = 10): Pt => [rnd(r, -s, s), rnd(r, -s, s), rnd(r, -s, s)];

/** a cube's 12 triangles, its corners at c ± h */
function cube(c: Pt, h: number): number[] {
  const v = (x: number, y: number, z: number): Pt => [c[0] + x * h, c[1] + y * h, c[2] + z * h];
  const q = [
    [v(-1, -1, -1), v(1, -1, -1), v(1, 1, -1), v(-1, 1, -1)],
    [v(-1, -1, 1), v(1, -1, 1), v(1, 1, 1), v(-1, 1, 1)],
    [v(-1, -1, -1), v(1, -1, -1), v(1, -1, 1), v(-1, -1, 1)],
    [v(-1, 1, -1), v(1, 1, -1), v(1, 1, 1), v(-1, 1, 1)],
    [v(-1, -1, -1), v(-1, 1, -1), v(-1, 1, 1), v(-1, -1, 1)],
    [v(1, -1, -1), v(1, 1, -1), v(1, 1, 1), v(1, -1, 1)],
  ];
  const out: number[] = [];
  for (const [a, b, cc, d] of q) out.push(...a!, ...b!, ...cc!, ...a!, ...cc!, ...d!);
  return out;
}

/** a UV sphere with nu by nv quads (2 nu nv triangles), its corners as the sphere's */
function sphere(c: Pt, r: number, nu: number, nv: number, skip: (k: number) => boolean = () => false): number[] {
  const at = (i: number, j: number): Pt => {
    const th = (Math.PI * j) / nv;
    const ph = (2 * Math.PI * i) / nu;
    return [c[0] + r * Math.sin(th) * Math.cos(ph), c[1] + r * Math.sin(th) * Math.sin(ph), c[2] + r * Math.cos(th)];
  };
  const out: number[] = [];
  let k = 0;
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const [a, b, cc, d] = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
      if (!skip(k++)) out.push(...a, ...b, ...cc, ...a, ...cc, ...d);
    }
  }
  return out;
}

function randomSoup(r: () => number, n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const kind = r();
    if (kind < 0.1 && out.length >= 9) {
      // a duplicate of an earlier triangle
      const s = Math.floor(r() * (out.length / 9)) * 9;
      out.push(...out.slice(s, s + 9));
    } else if (kind < 0.2) {
      // degenerate: three points on a line
      const p = pt(r, 3);
      out.push(...p, ...p, ...[p[0] + 1, p[1], p[2]]);
    } else {
      out.push(...pt(r, 6), ...pt(r, 6), ...pt(r, 6));
    }
  }
  return out;
}

function curvePts(r: () => number, kind: number, n: number): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    if (kind === 1) pts.push([i, 0, 0]); // collinear
    else if (kind === 2) pts.push(i > 0 && r() < 0.3 ? pts[Math.floor(r() * pts.length)]! : pt(r, 8)); // repeated points
    else if (kind === 3) pts.push([Math.cos((i * 2 * Math.PI) / n) * 5, Math.sin((i * 4 * Math.PI) / n) * 5, 0]); // self-crossing
    else pts.push(pt(r, 8));
  }
  return pts;
}

// ---- the things, as the analysis takes them ----

type Thing = A.Thing;
const pointThing = (p: Pt): Thing => ({ kind: "point", point: p });
const curveThing = (points: readonly Pt[], closed: boolean): Thing => ({ kind: "curve", points, closed });
const meshThing = (tris: ArrayLike<number>): Thing => ({ kind: "mesh", tris });

function thingsOf(r: () => number, tag: string): [string, Thing][] {
  const out: [string, Thing][] = [];
  out.push([`${tag} point`, pointThing(pt(r))]);
  out.push([`${tag} open curve`, curveThing(curvePts(r, 0, 3 + Math.floor(r() * 12)), false)]);
  out.push([`${tag} closed curve`, curveThing(curvePts(r, 0, 3 + Math.floor(r() * 12)), true)]);
  out.push([`${tag} collinear`, curveThing(curvePts(r, 1, 5), false)]);
  out.push([`${tag} repeated`, curveThing(curvePts(r, 2, 10), true)]);
  out.push([`${tag} self-crossing`, curveThing(curvePts(r, 3, 12), true)]);
  out.push([`${tag} cube`, meshThing(cube(pt(r, 4), 1 + r() * 3))]);
  out.push([`${tag} sphere`, meshThing(sphere(pt(r, 4), 2 + r() * 3, 6, 4))]);
  out.push([`${tag} open shell`, meshThing(sphere(pt(r, 4), 3, 6, 4, (k) => k % 5 === 0))]);
  out.push([`${tag} soup`, meshThing(randomSoup(r, 3 + Math.floor(r() * 20)))]);
  return out;
}

// the A and B things' dispatch to the module's ops, as the routed exports and the strict calls take them
const wire = (t: Thing): [number, Float64Array, number] => {
  if (t.kind === "point") return [0, Float64Array.from(t.point), 0];
  if (t.kind === "curve") return [1, Float64Array.from(t.points.flat()), t.closed ? 1 : 0];
  return [2, Float64Array.from(t.tris), 0];
};

for (let seed = 1; seed <= 24; seed++) {
  const r = prng(seed * 7919);
  const things = [...thingsOf(r, "a"), ...thingsOf(r, "b")];
  // empty things are the TypeScript's throw or answer, which the module must match
  things.push(["empty curve", curveThing([], false)]);
  things.push(["empty mesh", meshThing([])]);
  for (const [na, a] of things) {
    for (const [nb, b] of things.slice(0, 12)) {
      const [ka, fa, ca] = wire(a);
      const [kb, fb, cb] = wire(b);
      compare(`closest ${seed} ${na} / ${nb}`, () => A.closestTs(a, b), () => A.closest(a, b), () => wasm.strict(701, [ka, fa, ca, kb, fb, cb]));
    }
  }
  // meshes and curves through the other calls
  const meshes = things.filter(([, t]) => t.kind === "mesh").slice(0, 6);
  for (const [na, a] of meshes) {
    for (const [nb, b] of meshes) {
      if (!(a.kind === "mesh" && b.kind === "mesh")) continue;
      compare(`meshCrossing ${seed} ${na} / ${nb}`, () => A.meshCrossingTs(a.tris, b.tris), () => A.meshCrossing(a.tris, b.tris), () => wasm.strict(702, [Float64Array.from(a.tris), Float64Array.from(b.tris)]));
    }
  }
  const curves = things.filter(([, t]) => t.kind === "curve" || t.kind === "point");
  for (const [na, a] of curves) {
    for (const [nb, b] of curves) {
      const [ka, fa, ca] = wire(a);
      const [kb, fb, cb] = wire(b);
      compare(`curvesMeet ${seed} ${na} / ${nb}`, () => A.curvesMeetTs(a, b), () => A.curvesMeet(a, b), () => wasm.strict(703, [ka, fa, ca, kb, fb, cb]));
    }
    for (const [nb, tri] of things.filter(([, t]) => t.kind === "mesh").slice(0, 4)) {
      if (tri.kind !== "mesh") continue;
      compare(`curveCrossings ${seed} ${na} / ${nb}`, () => A.curveCrossingsTs(a, tri.tris), () => A.curveCrossings(a, tri.tris), () => {
        const [k, f, c] = wire(a);
        return wasm.strict(704, [k, f, c, Float64Array.from(tri.tris)]);
      });
    }
  }
  // curveBend: on the curve, between points, and past its ends
  for (const [na, a] of curves) {
    if (a.kind !== "curve") continue;
    for (let q = 0; q < 4; q++) {
      const at: Pt = q < 2 && a.points.length ? a.points[Math.floor(r() * a.points.length)]! : pt(r, 9);
      compare(`curveBend ${seed} ${na} ${q}`, () => A.curveBendTs(a.points, a.closed, at), () => A.curveBend(a.points, a.closed, at), () =>
        wasm.strict(705, [Float64Array.from(a.points.flat()), a.closed ? 1 : 0, Float64Array.from(at)]),
      );
    }
  }
  // surfaceBend: one surface's data, many points and clicks
  for (const [na, m] of things.filter(([, t]) => t.kind === "mesh")) {
    if (m.kind !== "mesh") continue;
    const data = A.surfaceData(m.tris);
    for (let q = 0; q < 3; q++) {
      const pointOn: Pt = q === 0 && data.points.length ? data.points[0]! : pt(r, 6);
      const click: Pt = [r() - 0.5, r() - 0.5, r() - 0.5];
      compare(`surfaceBend ${seed} ${na} ${q}`, () => A.surfaceBendTs(data, pointOn, click), () => A.surfaceBend(data, pointOn, click), () =>
        wasm.strict(706, [
          Float64Array.from(data.points.flat()),
          Float64Array.from(data.triangles.flat()),
          Float64Array.from(data.normals.flat()),
          data.size,
          Float64Array.from(pointOn),
          Float64Array.from(click),
        ]),
      );
    }
  }
}

// the module's own answers, where the strict call is the module's (the compares above check the routed path)
{
  const r = prng(4242);
  const a = curvePts(r, 0, 9);
  const data = A.surfaceData(sphere([0, 0, 0], 4, 8, 6));
  const bendRaw = wasm.strict(705, [Float64Array.from(a.flat()), 0, Float64Array.from([1, 2, 3])]) as number[];
  check(bendRaw.length === 14, "curveBend answers 14 numbers");
  const surf = wasm.strict(706, [Float64Array.from(data.points.flat()), Float64Array.from(data.triangles.flat()), Float64Array.from(data.normals.flat()), data.size, Float64Array.from([4, 0, 0]), Float64Array.from([1, 0, 0])]) as number[];
  check(surf.length === 24, "surfaceBend answers 24 numbers");
}

// the hand-off: a non-finite coordinate goes to the TypeScript, which answers (or throws) as it always did
{
  const bad: Pt[] = [[Infinity, 0, 0], [1, 2, 3], [0, 0, 1]];
  cases++;
  const want = outcome(() => A.curveBendTs(bad, false, [0, 0, 0]));
  const got = outcome(() => A.curveBend(bad, false, [0, 0, 0]));
  const direct = outcome(() => wasm.strict(705, [Float64Array.from(bad.flat()), 0, Float64Array.from([0, 0, 0])]));
  check("threw" in direct, "a non-finite curve is handed off (strict throws)");
  check(same(got, want), "a non-finite curve gives the TypeScript's answer");
  handOffs++;
}

// timings: the TypeScript against the module
function timeIt(fn: () => unknown, runs: number): number {
  fn();
  const t0 = performance.now();
  for (let i = 0; i < runs; i++) fn();
  return (performance.now() - t0) / runs;
}
{
  const big = sphere([0, 0, 0], 10, 224, 224);
  const triCount = big.length / 9;
  const probe: Pt = [11, 0.5, 0.5];
  const t1 = timeIt(() => A.closestTs(pointThing(probe), meshThing(big)), 1);
  const m1 = timeIt(() => A.closest(pointThing(probe), meshThing(big)), 1);
  console.log(`timing closest point to ${triCount.toLocaleString("en")}-triangle mesh: TS ${t1.toFixed(1)} ms, module ${m1.toFixed(1)} ms`);
  const curve1k = curvePts(prng(99), 0, 1000);
  const t2 = timeIt(() => A.curveBendTs(curve1k, false, curve1k[400]!), 20);
  const m2 = timeIt(() => A.curveBend(curve1k, false, curve1k[400]!), 20);
  console.log(`timing curveBend 1,000-point curve: TS ${t2.toFixed(3)} ms, module ${m2.toFixed(3)} ms`);
  const data = A.surfaceData(big);
  const t3 = timeIt(() => A.surfaceBendTs(data, probe, [1, 0, 0]), 1);
  const m3 = timeIt(() => A.surfaceBend(data, probe, [1, 0, 0]), 1);
  console.log(`timing surfaceBend on ${triCount.toLocaleString("en")}-triangle mesh: TS ${t3.toFixed(1)} ms, module ${m3.toFixed(1)} ms`);
  const t4 = timeIt(() => A.curveCrossingsTs(curveThing(curve1k, false), big), 1);
  const m4 = timeIt(() => A.curveCrossings(curveThing(curve1k, false), big), 1);
  console.log(`timing curveCrossings 1,000-point curve against ${triCount.toLocaleString("en")} triangles: TS ${t4.toFixed(1)} ms, module ${m4.toFixed(1)} ms`);
}

console.log(`analysisShapesWasm: ${cases} cases, ${nonEmpty} non-empty, ${handOffs} hand-offs`);
console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
