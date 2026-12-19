// Checks geom.wasm's mesh solids (../rust/src/mesh_solid.rs, module 7: ops 751 solidOf, 752 massProperties) against
// meshSolid.ts's *Ts bodies: the same values to the bit on seeded made-up meshes: closed boxes and prisms, shells with
// faces dropped, faces turned over, two solids apart and touching, random soups, repeated corners and points, and
// empty or too-short meshes. Each case records a throw as well as a value. The routed exports and the module's own
// answers (read with wasm.strict) are compared with the TypeScript, key order included. Then times the TypeScript
// against the module on realistic inputs (a warm call, best of five). Run from web/:
//   npx tsx packages/geom/src/meshSolidWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import * as M from "./meshSolid.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handOffs = 0;
const perOp = new Map<string, { cases: number; nonEmpty: number }>();
function fail(what: string): void {
  console.log(`FAIL ${what}`);
  failures++;
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
if (!wasm.inUse()) fail(`geom.wasm starts (${bytes.length} bytes)`);

function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

type Mesh = { readonly triangles: Float32Array };
const mesh = (values: number[]): Mesh => ({ triangles: Float32Array.from(values) });

/** a closed box from (x0, y0, z0) to (x1, y1, z1), each face wound outwards, or inwards when `flip` */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, flip = false): number[] {
  const v = (i: number): number[] => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  const quads = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  const out: number[] = [];
  for (const [a, b, c, d] of quads) {
    for (const t of [[a, b, c], [a, c, d]]) {
      const pts = flip ? [t[0]!, t[2]!, t[1]!] : t;
      for (const i of pts) out.push(...v(i!));
    }
  }
  return out;
}

/** a random soup of triangles in a box of side `size`, some corners repeated */
function soup(rnd: () => number, n: number, size: number): number[] {
  const out: number[] = [];
  const rp = (): number => (rnd() - 0.5) * size;
  for (let i = 0; i < n; i++) {
    const a = [rp(), rp(), rp()];
    const b = rnd() < 0.1 ? a : [rp(), rp(), rp()];
    const c = [rp(), rp(), rp()];
    out.push(...a, ...b, ...c);
  }
  return out;
}

/** a sphere of `n` by `n` quads as triangles, each outwards */
function sphere(n: number, r: number, cx: number, cy: number, cz: number): number[] {
  const p = (i: number, j: number): number[] => {
    const t = (i / n) * Math.PI;
    const u = (j / n) * 2 * Math.PI;
    return [cx + r * Math.sin(t) * Math.cos(u), cy + r * Math.sin(t) * Math.sin(u), cz + r * Math.cos(t)];
  };
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      out.push(...p(i, j), ...p(i + 1, j), ...p(i + 1, j + 1));
      out.push(...p(i, j), ...p(i + 1, j + 1), ...p(i, j + 1));
    }
  }
  return out;
}

// ---- comparisons -----------------------------------------------------------

/** deep equality of plain values: numbers to the bit, the same keys in the same order, null as null */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return typeof a === "number" && typeof b === "number" && Object.is(a, b);
  if (a === null || b === null) return a === b;
  if (typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

type Got = { err: false; v: unknown } | { err: true };
function attempt(f: () => unknown): Got {
  try {
    return { err: false, v: f() };
  } catch {
    return { err: true };
  }
}

function record(op: string, ok: boolean, what: string, answered: boolean): void {
  cases++;
  const rec = perOp.get(op) ?? { cases: 0, nonEmpty: 0 };
  rec.cases++;
  if (answered) {
    rec.nonEmpty++;
    nonEmpty++;
  }
  perOp.set(op, rec);
  if (!ok) fail(what);
}

/** one case: the TypeScript body, the routed export and the module read with wasm.strict must agree (or all throw) */
function compare(op: string, label: string, ts: () => unknown, routed: () => unknown, raw: () => unknown): void {
  const t = attempt(ts);
  const r = attempt(routed);
  const m = attempt(raw);
  if (t.err) {
    handOffs++;
    record(op, r.err && m.err, `${op} ${label}: TypeScript throws, the module and the routed export must too`, false);
    return;
  }
  if (m.err) {
    handOffs++;
    record(op, false, `${op} ${label}: the module handed off an answered input`, false);
    return;
  }
  const ok = !r.err && same(t.v, m.v) && same(t.v, r.v);
  record(op, ok, `${op} ${label}: the module's answer differs from the TypeScript`, t.v !== null);
}

// ---- the cases -------------------------------------------------------------

const rnd = prng(20261220);
const meshSets: { label: string; meshes: Mesh[] }[] = [];
meshSets.push({ label: "box", meshes: [mesh(box(0, 0, 0, 2, 3, 4))] });
meshSets.push({ label: "box inside out", meshes: [mesh(box(-1, -1, -1, 1, 1, 1, true))] });
meshSets.push({ label: "box off the origin", meshes: [mesh(box(100, 200, -50, 103, 205, -45))] });
meshSets.push({ label: "two boxes apart", meshes: [mesh(box(0, 0, 0, 1, 1, 1)), mesh(box(5, 5, 5, 6, 7, 8))] });
meshSets.push({ label: "box and one turned over", meshes: [mesh(box(0, 0, 0, 1, 1, 1)), mesh(box(0, 0, 0, 1, 1, 1, true))] });
meshSets.push({ label: "box and a hollow inside", meshes: [mesh(box(-2, -2, -2, 2, 2, 2)), mesh(box(-1, -1, -1, 1, 1, 1, true))] });
meshSets.push({ label: "open shell", meshes: [mesh(box(0, 0, 0, 1, 1, 1).slice(0, 9 * 9))] });
meshSets.push({ label: "sphere", meshes: [mesh(sphere(6, 3, 1, 2, 3))] });
meshSets.push({ label: "empty", meshes: [] });
meshSets.push({ label: "too short", meshes: [mesh([1, 2, 3])] });
meshSets.push({ label: "degenerate faces only", meshes: [mesh([0, 0, 0, 0, 0, 0, 1, 1, 1])] });
meshSets.push({ label: "flat square", meshes: [mesh([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0])] });
meshSets.push({ label: "NaN corner", meshes: [mesh([0, 0, 0, 1, 0, 0, Number.NaN, 1, 0])] });
for (let k = 0; k < 150; k++) {
  const parts = 1 + Math.floor(rnd() * 3);
  const set: Mesh[] = [];
  for (let p = 0; p < parts; p++) {
    const kind = Math.floor(rnd() * 4);
    const size = 10 ** (Math.floor(rnd() * 5) - 2);
    if (kind === 0) {
      const o = [rnd() * 4 - 2, rnd() * 4 - 2, rnd() * 4 - 2];
      set.push(mesh(box(o[0]!, o[1]!, o[2]!, o[0]! + size * (1 + rnd()), o[1]! + size * (1 + rnd()), o[2]! + size * (1 + rnd()), rnd() < 0.3)));
    } else if (kind === 1) {
      set.push(mesh(soup(rnd, 1 + Math.floor(rnd() * 20), size)));
    } else if (kind === 2) {
      const b = box(0, 0, 0, size, size, size);
      set.push(mesh(b.slice(0, 9 * Math.floor(rnd() * 12))));
    } else {
      set.push(mesh(sphere(2 + Math.floor(rnd() * 4), size, rnd(), rnd(), rnd())));
    }
  }
  meshSets.push({ label: `seeded ${k}`, meshes: set });
}

for (const { label, meshes } of meshSets) {
  compare("solidOf", label, () => M.solidOfTs(meshes), () => M.solidOf(meshes),
    () => wasm.strict(751, [meshes.map((m) => m.triangles)]));
}

const systems = ["english", "metric"] as const;
const bases = ["density", "gravity"] as const;
for (let k = 0; k < 200; k++) {
  const volume = (rnd() - 0.3) * 1000;
  const inertia = { xx: rnd() * 100, yy: rnd() * 100, zz: rnd() * 100, xy: rnd() - 0.5, yz: rnd() - 0.5, zx: rnd() - 0.5 };
  const system = systems[k % 2]!;
  const by = bases[Math.floor(k / 2) % 2]!;
  const value = k % 7 === 0 ? 0 : rnd() * 20;
  compare("massProperties", `${k}`, () => M.massPropertiesTs(volume, inertia, system, by, value),
    () => M.massProperties(volume, inertia, system, by, value),
    () => wasm.strict(752, [volume, Float64Array.from([inertia.xx, inertia.yy, inertia.zz, inertia.xy, inertia.yz, inertia.zx]), system === "english" ? 0 : 1, by === "gravity" ? 1 : 0, value]));
}

// ---- timings ---------------------------------------------------------------

function best(f: () => unknown): number {
  f();
  let b = Infinity;
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    f();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
}

const big = [mesh(sphere(224, 50, 0, 0, 0))];
const bigSoup = [mesh(soup(prng(5), 20000, 10))];
const timings: [string, () => unknown, () => unknown][] = [
  ["solidOf sphere, 100,352 triangles", () => M.solidOfTs(big), () => M.solidOf(big)],
  ["solidOf soup, 20,000 triangles", () => M.solidOfTs(bigSoup), () => M.solidOf(bigSoup)],
];
const timed: string[] = [];
for (const [label, ts, routed] of timings) {
  timed.push(`${label}: TS ${best(ts).toFixed(3)} ms, module ${best(routed).toFixed(3)} ms`);
}

// ---- report ----------------------------------------------------------------

for (const [op, rec] of perOp) console.log(`${op}: ${rec.cases} cases, ${rec.nonEmpty} answered with a value`);
console.log(`meshSolidWasm: ${cases} cases, ${nonEmpty} with a value, ${handOffs} throws (TypeScript and module both throw), ${failures} failures`);
for (const line of timed) console.log(line);
if (failures > 0) process.exit(1);
