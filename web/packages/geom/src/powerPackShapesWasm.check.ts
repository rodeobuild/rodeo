// Checks geom.wasm's power pack (../rust/src/power.rs, module 6: op 601 planarCaps, 602 openLoops) against
// powerPackShapes.ts's *Ts bodies: the same values to the bit on seeded made-up meshes: cubes, prisms, spheres, open
// shells (triangles dropped), shells with holes, degenerate and duplicate triangles, and random soups. Each case records
// a throw as well as a value: a case the TypeScript throws on must throw in the module too, and a case it answers must
// be answered by the module (no hand-off for finite input). The routed exports and the module's own answers (read with
// wasm.strict) are both compared. Then times the TypeScript against the module on a 100,000 triangle sphere. Run from web/:
//   npx tsx packages/geom/src/powerPackShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import * as P from "./powerPackShapes.ts";
import { stitchedTs } from "./solidOps.ts";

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
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

type Pt = [number, number, number];
const tri = (a: Pt, b: Pt, c: Pt): number[] => [...a, ...b, ...c];

function cube(c: Pt, h: number, skip: (t: number) => boolean = () => false): number[] {
  const v = (i: number): Pt => [c[0] + (i & 1 ? h : -h), c[1] + (i & 2 ? h : -h), c[2] + (i & 4 ? h : -h)];
  const quads = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  const out: number[] = [];
  let t = 0;
  for (const [a, b, cc, d] of quads) {
    for (const trio of [[a, b, cc], [a, cc, d]]) {
      if (!skip(t++)) out.push(...tri(v(trio[0]!), v(trio[1]!), v(trio[2]!)));
    }
  }
  return out;
}

function prism(n: number, r: number, h: number, skip: (t: number) => boolean = () => false): number[] {
  const out: number[] = [];
  let t = 0;
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    const b = (2 * Math.PI * ((i + 1) % n)) / n;
    const p0: Pt = [r * Math.cos(a), r * Math.sin(a), 0];
    const p1: Pt = [r * Math.cos(b), r * Math.sin(b), 0];
    const q0: Pt = [p0[0], p0[1], h];
    const q1: Pt = [p1[0], p1[1], h];
    for (const trio of [tri(p0, p1, q1), tri(p0, q1, q0)]) {
      if (!skip(t++)) out.push(...trio);
    }
  }
  return out;
}

function sphere(c: Pt, r: number, nu: number, nv: number, skip: (k: number) => boolean = () => false): number[] {
  const at = (i: number, j: number): Pt => {
    const u = (Math.PI * i) / nu;
    const v = (2 * Math.PI * j) / nv;
    return [c[0] + r * Math.sin(u) * Math.cos(v), c[1] + r * Math.sin(u) * Math.sin(v), c[2] + r * Math.cos(u)];
  };
  const out: number[] = [];
  let k = 0;
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const a = at(i, j);
      const b = at(i + 1, j);
      const d = at(i + 1, (j + 1) % nv);
      const e = at(i, (j + 1) % nv);
      if (!skip(k++)) out.push(...tri(a, b, d));
      if (!skip(k++)) out.push(...tri(a, d, e));
    }
  }
  return out;
}

function soup(seed: number, count: number): number[] {
  const rnd = prng(seed);
  const out: number[] = [];
  for (let t = 0; t < count; t++) {
    const p = (): Pt => [rnd() * 4 - 2, rnd() * 4 - 2, rnd() * 4 - 2];
    out.push(...tri(p(), p(), p()));
  }
  return out;
}

// the value each side answers with, or its throw
function outcome(fn: () => unknown): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: fn() };
  } catch (e) {
    return { ok: false, error: String((e as Error).message ?? e) };
  }
}
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function compare(name: string, ts: () => unknown, routed: () => unknown, strict: () => unknown): void {
  cases++;
  const want = outcome(ts);
  const got = outcome(routed);
  const direct = outcome(strict);
  check(want.ok === got.ok, `${name}: routed throws like the TypeScript`);
  check(want.ok === direct.ok, `${name}: module throws like the TypeScript`);
  if (want.ok && got.ok) check(same(want.value, got.value), `${name}: routed value is the TypeScript's`);
  if (want.ok && direct.ok) check(same(want.value, direct.value), `${name}: module value is the TypeScript's`);
  if (!want.ok) check(!got.ok && !direct.ok, `${name}: same throw`);
  if (want.ok) {
    const text = JSON.stringify(want.value);
    if (text !== "[]" && !/^\{"notFlat":\d+,"caps":\[\]\}$/.test(text)) nonEmpty++;
  }
}

function caseMeshes(): { name: string; flat: number[] }[] {
  const list: { name: string; flat: number[] }[] = [];
  list.push({ name: "closed cube", flat: cube([0, 0, 0], 1) });
  list.push({ name: "cube, one face open", flat: cube([1, 2, 3], 2, (t) => t === 0 || t === 1) });
  list.push({ name: "cube, two faces open", flat: cube([0, 0, 0], 1, (t) => t < 4) });
  list.push({ name: "cube, every other side open", flat: cube([0, 0, 0], 1, (t) => t % 2 === 0) });
  list.push({ name: "prism 6 open ends", flat: prism(6, 3, 5) });
  list.push({ name: "prism 9, sides missing", flat: prism(9, 2, 1, (t) => t % 5 === 0) });
  list.push({ name: "prism 5, no sides", flat: prism(5, 1, 1, () => true) });
  list.push({ name: "sphere 6x6", flat: sphere([0, 0, 0], 4, 6, 6) });
  list.push({ name: "sphere 8x8, open cap", flat: sphere([0, 0, 0], 4, 8, 8, (k) => k < 8) });
  list.push({ name: "sphere 8x8, holes", flat: sphere([1, 1, 1], 3, 8, 8, (k) => k % 7 === 0) });
  const holes = prng(7);
  list.push({ name: "sphere 10x10, random holes", flat: sphere([0, 0, 0], 2, 10, 10, () => holes() < 0.2) });
  // degenerate and duplicate triangles
  const dup = cube([0, 0, 0], 1);
  list.push({ name: "duplicate triangles", flat: [...dup, ...dup.slice(0, 18)] });
  list.push({ name: "degenerate triangles", flat: [...cube([0, 0, 0], 1, (t) => t === 3), ...tri([0, 0, 0], [0, 0, 0], [1, 0, 0]), ...tri([5, 5, 5], [5, 5, 5], [5, 5, 5])] });
  list.push({ name: "empty", flat: [] });
  for (let seed = 1; seed <= 60; seed++) {
    list.push({ name: `soup ${seed}`, flat: soup(seed, 4 + (seed % 17) * 3) });
  }
  for (let seed = 1; seed <= 40; seed++) {
    const rnd = prng(seed * 97);
    const base = sphere([0, 0, 0], 3, 5 + (seed % 5), 5 + (seed % 4), () => rnd() < 0.3 + (seed % 4) * 0.1);
    list.push({ name: `shell ${seed}`, flat: base });
  }
  return list;
}

for (const m of caseMeshes()) {
  const flat = Float64Array.from(m.flat);
  // the module answers [notFlat, caps]; read it as the object the TypeScript returns
  compare(
    `planarCaps ${m.name}`,
    () => P.planarCapsTs(m.flat),
    () => P.planarCaps(m.flat),
    () => {
      const r = wasm.strict(601, [flat]) as [number, number[][]];
      return { notFlat: r[0], caps: r[1] };
    },
  );
  // openLoops takes the stitched mesh: its triangles come from stitchedTs, the same welding the module does
  const mesh = m.flat.length ? stitchedTs(m.flat) : null;
  if (mesh) {
    compare(
      `openLoops ${m.name}`,
      () => P.openLoopsTs(mesh),
      () => P.openLoops(mesh),
      () => wasm.strict(602, [Float64Array.from(mesh.triangles.flat())]),
    );
  }
}

// timings: the TypeScript against the module on a 100,000 triangle sphere
function timeIt(fn: () => unknown, runs: number): number {
  fn();
  const t0 = performance.now();
  for (let i = 0; i < runs; i++) fn();
  return (performance.now() - t0) / runs;
}
{
  const big = sphere([0, 0, 0], 10, 224, 224);
  const triCount = big.length / 9;
  const t1 = timeIt(() => P.planarCapsTs(big), 1);
  const t2 = timeIt(() => P.planarCaps(big), 1);
  console.log(`timings: planarCaps on ${triCount.toLocaleString("en")} triangles: TypeScript ${t1.toFixed(2)} ms, module ${t2.toFixed(2)} ms`);
}

console.log(`${cases} cases, ${nonEmpty} non-empty, ${handOffs} hand-offs, ${failures} failures`);
if (failures) process.exit(1);
console.log("powerPackShapesWasm.check: ok");
