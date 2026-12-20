// Checks building.wasm's floor levels of a massing (../rust/src/massing.rs, module 22: op 2201 floorLevels) against
// massingShapes.ts's floorLevelsTs body: the same levels to the bit, on seeded made-up inputs (floor counts fractional,
// zero, negative, NaN, infinite, at the most and past it; heights, bases and slabs of either sign). The module's own
// answers are read with wasm.strict, so a module that hands over or traps is not hidden by its TypeScript; the routed
// floorLevels is compared too. Then massing itself is compared with the module on and off for made-up outlines, so the
// whole massing (walls, floors, roofs) comes out the same. Then times the two bodies. Run from web/:
//   npx tsx packages/building/src/massingShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { floorLevels, floorLevelsTs, massing, MOST_FLOORS, type MassingSpec } from "./massingShapes.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
let valid = 0;
let refused = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../building.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `building.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
const rnd = prng(0x3a55);
const pick = (n: number): number => Math.floor(rnd() * n);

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

/** A floor count: whole, fractional, zero, negative, NaN, infinite, around the most, and past it. */
function floorCount(): number {
  const kinds = [() => pick(12), () => rnd() * 12, () => -pick(3), () => NaN, () => Infinity, () => MOST_FLOORS - pick(3), () => MOST_FLOORS + 1 + pick(5), () => 0.5];
  return kinds[pick(kinds.length)]!();
}

// floorLevels: the module's answer against the TypeScript body, the same levels to the bit
for (let i = 0; i < 1600; i++) {
  const base = (rnd() * 2 - 1) * 20000;
  const height = i % 7 === 0 ? 0 : (rnd() * 2 - 1) * 12000;
  const floors = floorCount();
  const slab = i % 5 === 0 ? -200 : rnd() * 400;
  const want = floorLevelsTs(base, height, floors, slab);
  const f = Array.from(wasm.strict(2201, [Float64Array.of(base, height, floors, slab)]) as ArrayLike<number>);
  const direct = f[0] === 1 ? Array.from({ length: (f.length - 1) / 2 }, (_, k) => [f[1 + 2 * k], f[2 + 2 * k]]) : null;
  check(same(direct, want), `floorLevels ${i} (floors ${floors}): module ${JSON.stringify(direct)} TypeScript ${JSON.stringify(want)}`);
  check(same(floorLevels(base, height, floors, slab), want), `floorLevels routed ${i}`);
  valid++;
  if (want === null) refused++;
}

// massing on and off the module: made-up outlines and specs, the whole result the same to the bit
const outlines = [
  [{ x: 0, y: 0 }, { x: 10000, y: 0 }, { x: 10000, y: 6000 }, { x: 0, y: 6000 }],
  [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 3000 }, { x: 4000, y: 3000 }, { x: 4000, y: 7000 }, { x: 0, y: 7000 }],
  [{ x: 0, y: 0 }, { x: 5000, y: 0 }, { x: 2500, y: 4330 }],
];
const eaves = ["square", "vertical", "horizontal", "double"] as const;
let massings = 0;
for (let i = 0; i < 160; i++) {
  const spec: MassingSpec = {
    outline: outlines[i % outlines.length]!,
    base: 1000,
    height: 3000 + pick(9000),
    floors: i % 9 === 0 ? MOST_FLOORS + 1 : 1 + pick(5),
    pitched: i % 3 !== 0,
    eave: eaves[i % 4]!,
    slope: 10 + pick(50),
    overhang: pick(2) * 500,
    roofThickness: 200,
    drawFloors: i % 4 !== 1,
    slabThickness: pick(2) * 200,
    wallThickness: pick(2) * 200,
  };
  await wasm.use(bytes);
  const on = massing(spec);
  await wasm.use(null);
  const off = massing(spec);
  await wasm.use(bytes);
  check(same(on, off), `massing ${i}: the module and the TypeScript give different massings`);
  massings++;
}

// Typical case timing: a three-floor massing's levels, the TypeScript body against the module, best of three.
{
  const n = 200000;
  const best = (fn: () => unknown): number => {
    let b = Infinity;
    for (let r = 0; r < 3; r++) {
      const t0 = performance.now();
      for (let i = 0; i < n; i++) fn();
      b = Math.min(b, performance.now() - t0);
    }
    return (b * 1000) / n;
  };
  const ts = best(() => floorLevelsTs(1000, 9000, 3, 200));
  const mod = best(() => floorLevels(1000, 9000, 3, 200));
  console.log(`timing per call, 3 floors, best of 3 over ${n.toLocaleString("en")}: TypeScript ${ts.toFixed(3)} us, module ${mod.toFixed(3)} us`);
}

console.log(`valid compared: floorLevels ${valid} (refused ${refused}), massings ${massings}, failures ${failures}`);
console.log(failures ? `${failures} failed` : "massingShapes module ok");
if (failures) process.exit(1);
