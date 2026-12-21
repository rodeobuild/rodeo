// Checks stage.wasm (the Rust in ../rust, module 3: photometry.rs, ops 301 and 302) against photometry.ts's TypeScript bodies
// (poolRingTs and statsOfTs): the same values to the bit, on seeded made-up pools and lux grids: lenses at the origin and far
// away, axes pointing down, level and up, cones from narrow to wide, planes above and below the lens, 0 to 200 rays, and lux
// grids of 0 to 300 cells with zeros, tiny and large values. Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/photometryWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { poolExtentOf, poolExtentOfOutlines, poolExtentOfTs, poolOutlineTs, poolRingTs, statsOfTs, type Photometric, type Point3 } from "./photometry.ts";

// the fast lane's hand-overs (a fastInto the module gives back to the TypeScript): op 308 must never be one of them
let outlineHandOvers = 0;
const realFastInto = wasm.fastInto.bind(wasm);
(wasm as unknown as { fastInto: unknown }).fastInto = (op: number, input: ArrayLike<number>, out: Float64Array, strict?: boolean) => {
  const n = realFastInto(op, input, out, strict);
  if (op === 308 && n < 0) outlineHandOvers++;
  return n;
};

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

const HANDED: symbol = Symbol("handed");
/** A strict call's answer, or HANDED when the module hands its input to the TypeScript. */
function strictOr(op: number, input: unknown[]): unknown {
  try {
    return wasm.strict(op, input);
  } catch (err) {
    if (err instanceof HandedToTypeScript) return HANDED;
    throw err;
  }
}

const FAR_MM = 60000;

for (let seed = 1; seed <= 2000; seed++) {
  const rand = prng(seed * 6151);
  const r = (a: number, b: number) => a + rand() * (b - a);

  // poolRing(lens, axis, e1, e2, alpha, steepCos, zPlane, steps, far)
  {
    const pick = () => (rand() < 0.1 ? 0 : rand() < 0.1 ? r(-1e6, 1e6) : r(-1, 1));
    const lens: Point3 = { x: rand() < 0.1 ? 0 : r(-5000, 5000), y: rand() < 0.1 ? 0 : r(-5000, 5000), z: rand() < 0.1 ? 0 : r(0, 6000) };
    const axis: Point3 = { x: pick(), y: pick(), z: rand() < 0.6 ? -r(0.1, 1) : r(-1, 1) };
    const e1: Point3 = { x: pick(), y: pick(), z: pick() };
    const e2: Point3 = { x: pick(), y: pick(), z: pick() };
    const alpha = rand() < 0.1 ? 0 : r(0, Math.PI / 2);
    const steepCos = rand() < 0.2 ? 0 : Math.cos((85 * Math.PI) / 180);
    const zPlane = rand() < 0.1 ? 0 : r(-500, 2000);
    const steps = rand() < 0.05 ? 0 : rand() < 0.05 ? 1 : rand() < 0.5 ? 64 : Math.floor(r(2, 200));
    const want = poolRingTs(lens, axis, e1, e2, alpha, steepCos, zPlane, steps);
    cases++;
    if (want.length) nonEmpty++;
    const got = strictOr(301, [
      [lens.x, lens.y, lens.z],
      [axis.x, axis.y, axis.z],
      [e1.x, e1.y, e1.z],
      [e2.x, e2.y, e2.z],
      alpha,
      steepCos,
      zPlane,
      steps,
      FAR_MM,
    ]);
    if (got === HANDED) handed++;
    else check(same(got, want), `poolRing seed ${seed}`);
  }

  // statsOf(lux): a grid of cells, as coverage passes it
  {
    const n = rand() < 0.05 ? 0 : Math.floor(r(1, 300));
    const lux = new Float64Array(n);
    for (let i = 0; i < n; i++) lux[i] = rand() < 0.1 ? 0 : rand() < 0.05 ? r(1e-6, 1e-3) : rand() < 0.05 ? r(1e4, 1e6) : r(0, 900);
    const want = statsOfTs(lux);
    cases++;
    if (want.avg > 0) nonEmpty++;
    const got = strictOr(302, [lux]);
    if (got === HANDED) handed++;
    else check(same(got, want), `statsOf seed ${seed}`);
  }

  // poolExtentOf(points): the extent of the outline points on the plane, with some empty lists and some values that are not finite
  {
    const n = rand() < 0.1 ? 0 : Math.floor(r(1, 400));
    const pts = Array.from({ length: n }, () => ({
      x: rand() < 0.01 ? NaN : r(-20000, 20000),
      y: rand() < 0.01 ? Infinity : r(-20000, 20000),
    }));
    const want = poolExtentOfTs(pts);
    cases++;
    if (want) nonEmpty++;
    const direct = strictOr(307, [Float64Array.from(pts.flatMap((p) => [p.x, p.y]))]);
    if (direct === HANDED) handed++;
    check(same(poolExtentOf(pts), want), `poolExtentOf ${n}`);
  }

  // poolExtentOfOutlines (op 308): the extent of every instrument's pool outline, the rays reduced where they are made, against
  // poolExtentOfTs over the TypeScript outlines; the module must answer (no hand-over counted)
  {
    const count = Math.floor(r(0, 14));
    const photo: Photometric[] = Array.from({ length: count }, () => ({
      at: { x: r(-8000, 8000), y: r(-8000, 8000) },
      heightMm: r(1000, 9000),
      focus: rand() < 0.2 ? null : { x: r(-8000, 8000), y: r(-8000, 8000), z: r(0, 2000) },
      beamDeg: r(5, 80),
      fieldDeg: r(10, 110),
      lumens: r(500, 40000),
      channel: "1",
      color: "",
    }));
    const planeZ = r(-500, 2500);
    const want = poolExtentOfTs(photo.flatMap((p) => poolOutlineTs(p, planeZ, p.beamDeg)));
    cases++;
    if (want) nonEmpty++;
    const before = outlineHandOvers;
    const got = poolExtentOfOutlines(photo, planeZ);
    check(outlineHandOvers === before, `poolExtentOfOutlines ${count} went to the TypeScript`);
    check(same(got, want), `poolExtentOfOutlines ${count} differs (module ${JSON.stringify(got)}, TypeScript ${JSON.stringify(want)})`);
  }
}

// Timing: the TypeScript against the module, a 64-ray pool and a 40 by 40 lux grid
const pool: Point3 = { x: 0, y: 0, z: 3000 };
const axis: Point3 = { x: 0, y: 0, z: -1 };
const e1: Point3 = { x: 1, y: 0, z: 0 };
const e2: Point3 = { x: 0, y: 1, z: 0 };
const grid = Float64Array.from({ length: 1600 }, (_, i) => (i * 37) % 900);
const time = (f: () => unknown): number => {
  f();
  const t0 = performance.now();
  for (let n = 0; n < 2000; n++) f();
  return (performance.now() - t0) / 2000;
};
const tsPool = time(() => poolRingTs(pool, axis, e1, e2, 0.6, Math.cos((85 * Math.PI) / 180), 0, 64));
const wasmPool = time(() => strictOr(301, [[0, 0, 3000], [0, 0, -1], [1, 0, 0], [0, 1, 0], 0.6, Math.cos((85 * Math.PI) / 180), 0, 64, FAR_MM]));
const tsStats = time(() => statsOfTs(grid));
const wasmStats = time(() => strictOr(302, [grid]));
console.log(`timing, poolRing 64 rays: ${(tsPool * 1000).toFixed(2)} µs TypeScript, ${(wasmPool * 1000).toFixed(2)} µs module`);
const outline = Array.from({ length: 64 * 12 }, (_, i) => ({ x: Math.sin(i) * 4000, y: Math.cos(i) * 4000 }));
const tsExtent = time(() => poolExtentOfTs(outline));
const wasmExtent = time(() => poolExtentOf(outline));
console.log(`timing, poolExtentOf 768 points: ${(tsExtent * 1000).toFixed(2)} µs TypeScript, ${(wasmExtent * 1000).toFixed(2)} µs module`);
console.log(`timing, statsOf 1,600 cells: ${(tsStats * 1000).toFixed(2)} µs TypeScript, ${(wasmStats * 1000).toFixed(2)} µs module`);

console.log(`cases ${cases} (3 functions), non-empty ${nonEmpty}, handed to TypeScript ${handed}, failures ${failures}`);
if (failures) process.exit(1);
