// Checks geom.wasm's solid tools (rust/src/solid_tools.rs, module 30, ops 3003 to 3005) against the TypeScript bodies in
// solidTools.ts (ringLinesTs, ringSlabsOfTs, aboveLayerTs) and against main's frozen copy (solidToolsMain.ref.ts). Seeded
// made-up input: rings on random planes (convex, concave, holes inside holes, two rings side by side, coplanar and
// duplicate rings, zero-area collinear rings, rings of 3 to 40 corners, rings with NaN, huge and tiny sizes), distances
// above, below and at 0, and layers of every elevation; a triangle list of whole and cut-off faces. Each case must reach
// the module (strict: a trap or a hand-off throws). Then times the TypeScript against the module per call, warm. Run
// from web/:
//   npx tsx packages/geom/src/solidToolsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { aboveLayer, aboveLayerTs, ringLines, ringLinesTs, ringSlabsOf, ringSlabsOfTs } from "./solidTools.ts";
import * as main from "./solidToolsMain.ref.ts";
import type { Vec3 } from "@rodeo.build/vwx";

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
  if (op >= 3003 && op <= 3005 && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};
const calls = (op: number): number => moduleCalls.get(op) ?? 0;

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
const rnd = prng(20261220);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];

/** Object.is for numbers and strings, element by element for arrays, key by key (in order) for objects. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
  if (typeof a === "string" || typeof b === "string") return a === b;
  if (a === null || b === null) return a === b;
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    const x = Array.from(a as ArrayLike<number>);
    const y = Array.from(b as ArrayLike<number>);
    return x.length === y.length && x.every((v, i) => Object.is(v, y[i]));
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => same(x, b[i]));
  }
  if (typeof a === "object" && typeof b === "object" && a && b) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
    return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
}

const SPECIAL = [0, -0, 1, -1, 0.5, 2, 1e-9, 1e9, NaN];
function num(scale: number): number {
  const roll = rnd();
  if (roll < 0.03) return pick(SPECIAL);
  return (rnd() * 2 - 1) * scale;
}

/** A unit normal, axis-aligned for some cases. */
function normalOf(): Vec3 {
  if (rnd() < 0.3) return pick<Vec3>([[0, 0, 1], [0, 0, -1], [1, 0, 0], [0, -1, 0]]);
  const v: Vec3 = [rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1];
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** Two unit axes across a normal. */
function basisOf(n: Vec3): [Vec3, Vec3] {
  const a: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  let u: Vec3 = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]];
  const lu = Math.hypot(u[0], u[1], u[2]) || 1;
  u = [u[0] / lu, u[1] / lu, u[2] / lu];
  const v: Vec3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  return [u, v];
}

/** A ring of 2D points on the plane through `origin` with axes u and v, in 3D. */
function onPlane(origin: Vec3, u: Vec3, v: Vec3, pts: readonly [number, number][]): Vec3[] {
  return pts.map(([x, y]) => [origin[0] + u[0] * x + v[0] * y, origin[1] + u[1] * x + v[1] * y, origin[2] + u[2] * x + v[2] * y] as Vec3);
}

/** A circle's corners, n of them, radius r about (cx, cy); odd corners pulled in make it concave. */
function circle(n: number, r: number, cx: number, cy: number, concave: boolean): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    const k = concave && i % 2 ? 0.45 : 1;
    out.push([cx + r * k * Math.cos(a), cy + r * k * Math.sin(a)]);
  }
  return out;
}

/** Made-up rings on one plane: a shape, a shape with holes, two shapes, coplanar or repeated rings, degenerate ones. */
function ringsCase(): { rings: Vec3[][]; normal: Vec3 } {
  const normal = normalOf();
  const [u, v] = basisOf(normal);
  const origin: Vec3 = [num(500), num(500), num(500)];
  const scale = pick([1, 10, 1e-3, 1e4, 3]);
  const kind = int(0, 9);
  let pieces: [number, number][][];
  const n = int(3, 40);
  if (kind <= 2) pieces = [circle(n, 40 * scale, 0, 0, rnd() < 0.4)];
  else if (kind === 3) pieces = [circle(n, 60 * scale, 0, 0, false), circle(int(3, 9), 15 * scale, 0, 0, false)];
  else if (kind === 4) pieces = [circle(12, 90 * scale, 0, 0, false), circle(6, 40 * scale, 0, 0, false), circle(4, 10 * scale, 0, 0, false)];
  else if (kind === 5) pieces = [circle(n, 30 * scale, -50 * scale, 0, false), circle(int(3, 12), 30 * scale, 50 * scale, 0, true)];
  else if (kind === 6) {
    const c = circle(n, 25 * scale, 0, 0, false);
    pieces = [c, c.slice()];
  } else if (kind === 7) pieces = [[[0, 0], [10 * scale, 0], [20 * scale, 0]]];
  else if (kind === 8) pieces = [[[0, 0], [10 * scale, 0], [10 * scale, 0.0000001 * scale]]];
  else {
    const c = circle(n, 30 * scale, 0, 0, false);
    if (rnd() < 0.5) c[int(0, c.length - 1)] = [NaN, num(3)];
    pieces = [c];
  }
  const rings = pieces.map((p) => onPlane(origin, u, v, p));
  if (rnd() < 0.2) rings.reverse();
  return { rings, normal };
}

const DISTANCES = [100, -100, 0.5, -0.5, 0, 1e6, -1e-9, NaN];

// ---- ringLines (op 3003): 3,000 cases ---------------------------------------------------------------------------------
let lineCases = 0;
for (let k = 0; k < 3000; k++) {
  const { rings, normal } = ringsCase();
  const d = rnd() < 0.8 ? pick(DISTANCES) : num(200);
  const before = calls(3003);
  const got = ringLines(rings, normal, d);
  check(calls(3003) === before + 1, `ringLines case ${k} reached the module`);
  check(same(got, ringLinesTs(rings, normal, d)) && same(got, main.ringLines(rings, normal, d)), `ringLines case ${k} (${rings.length} rings, d ${d})`);
  lineCases++;
}
console.log(`ring lines: ${lineCases} cases`);
check(lineCases >= 3000, "ring lines have at least 3,000 compared cases");

// ---- ringSlabsOf (op 3004): 3,000 cases; a string answer is compared as a string ------------------------------------
let slabCases = 0;
let slabStrings = 0;
let slabHoles = 0;
for (let k = 0; k < 3000; k++) {
  const { rings, normal } = ringsCase();
  const d = rnd() < 0.8 ? pick(DISTANCES) : num(200);
  const before = calls(3004);
  const got = ringSlabsOf(rings, normal, d);
  check(calls(3004) === before + 1, `ringSlabsOf case ${k} reached the module`);
  const ts = ringSlabsOfTs(rings, normal, d);
  const ref = main.ringSlabShapes(rings, normal, d);
  check(same(got, ts) && same(got, ref), `ringSlabsOf case ${k} (${rings.length} rings, d ${d})`);
  for (const s of got) {
    if (typeof s.outer === "string") slabStrings++;
    if (s.holes.length) slabHoles++;
  }
  slabCases++;
}
console.log(`ring slabs: ${slabCases} cases, ${slabHoles} shapes with holes, ${slabStrings} messages handed back as they are`);
check(slabCases >= 3000, "ring slabs have at least 3,000 compared cases");
check(slabHoles > 100, "ring slabs include shapes with holes");

// ---- aboveLayer (op 3005): 3,000 cases of whole and cut-off triangle lists ----------------------------------------------
let layerCases = 0;
for (let k = 0; k < 3000; k++) {
  const count = int(0, 60);
  const tris: number[] = [];
  for (let i = 0; i < count * 9 + int(0, 8); i++) tris.push(rnd() < 0.03 ? pick(SPECIAL) : (rnd() * 2 - 1) * 1000);
  const base = rnd() < 0.2 ? pick([0, -0, NaN, 1e9]) : (rnd() * 2 - 1) * 500;
  const before = calls(3005);
  const got = aboveLayer(tris, base);
  check(calls(3005) === before + 1, `aboveLayer case ${k} reached the module`);
  check(same(got, aboveLayerTs(tris, base)) && same(got, main.aboveLayer(tris, base)), `aboveLayer case ${k} (${tris.length} numbers, base ${base})`);
  layerCases++;
}
console.log(`above layer: ${layerCases} cases`);
check(layerCases >= 3000, "above layer has at least 3,000 compared cases");

// ---- timing: a 64-corner ring with a hole, 5,000 faces; TypeScript against the module, warm, best of three --------------
const bigOuter = circle(64, 500, 0, 0, false);
const bigHole = circle(32, 200, 0, 0, false);
const [bu, bv] = basisOf([0, 0, 1]);
const timedRings = [onPlane([0, 0, 0], bu, bv, bigOuter), onPlane([0, 0, 0], bu, bv, bigHole)];
const timedTris = Array.from({ length: 5000 * 9 }, (_, i) => Math.sin(i) * 100);
function bestOf(f: () => void, iters: number): number {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < iters; i++) f();
    best = Math.min(best, (performance.now() - t0) / iters);
  }
  return best;
}
const ITER = 2000;
const lineTs = bestOf(() => ringLinesTs(timedRings, [0, 0, 1], 50), ITER);
const lineWasm = bestOf(() => ringLines(timedRings, [0, 0, 1], 50), ITER);
const slabTs = bestOf(() => ringSlabsOfTs(timedRings, [0, 0, 1], 50), 200);
const slabWasm = bestOf(() => ringSlabsOf(timedRings, [0, 0, 1], 50), 200);
const layerTs = bestOf(() => aboveLayerTs(timedTris, 20), 200);
const layerWasm = bestOf(() => aboveLayer(timedTris, 20), 200);
console.log(`timing per call, ms (TypeScript / module): ringLines 64+32 corners ${lineTs.toFixed(4)} / ${lineWasm.toFixed(4)}; ` +
  `ringSlabsOf ${slabTs.toFixed(4)} / ${slabWasm.toFixed(4)}; aboveLayer 5,000 faces ${layerTs.toFixed(4)} / ${layerWasm.toFixed(4)}`);

console.log(failures ? `${failures} FAILED` : "solid tools: 0 differences");
process.exit(failures ? 1 : 0);
