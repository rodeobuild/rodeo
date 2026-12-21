// Checks building.wasm's op 3701 (rust/src/column.rs, module 37) against columnShapes.ts's TypeScript body (columnGeometryTs):
// the same parts, plan (sections, holes, dashed runs with their gaps, the cross, the mark) and area to the bit on seeded
// made-up columns: every shape (and one it does not know), with and without a base and a capital, sides from 8 to 64, typed
// and degenerate sizes, marks and blanks. The TypeScript side runs with the module handed back (wasm.use(null)), so it is the
// TypeScript alone; the module side is columnGeometryWasm. Then the routed function (columnGeometry, module in use) must equal
// the module. Then times the TypeScript against the module on a typical rectangular column and a classical one. Run from web/:
//   npx tsx packages/building/src/columnWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { COLUMN_SHAPES, columnGeometry, columnGeometryTs, columnGeometryWasm, type ColumnInput } from "./columnShapes.ts";

let failures = 0;
let cases = 0;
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

/** The TypeScript body alone: the module handed back for the call, then taken again. */
async function tsOnly<T>(f: () => T): Promise<T> {
  await wasm.use(null);
  try {
    return f();
  } finally {
    await wasm.use(bytes);
  }
}

const MATERIALS = ["Concrete", "Steel", "Stone", "Timber Oak"];
const TINTS = ["#9a9a9a", "#c8b08a", "#d9d2c5"];

/** A made-up column: every shape, the base and capital on or off, sizes typed or small, sides 8 to 64. */
function randomColumn(r: () => number): ColumnInput {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const size = (lo: number, hi: number): number => (r() < 0.1 ? 0 : Math.round(f(lo, hi) / 5) * 5);
  const shape = r() < 0.04 ? "Unknown Shape" : COLUMN_SHAPES[Math.floor(r() * COLUMN_SHAPES.length)];
  const baseOn = r() < 0.4;
  const capOn = r() < 0.4;
  const baseHeight = baseOn ? Math.round(f(20, 700) / 5) * 5 : 0;
  const capHeight = capOn ? Math.round(f(20, 500) / 5) * 5 : 0;
  const mark = r() < 0.4 ? "" : r() < 0.5 ? "  C1  " : "C" + Math.floor(r() * 99);
  return {
    shape,
    bottom: Math.round(f(-200, 500) / 5) * 5,
    height: Math.round(f(100, 5000) / 5) * 5,
    width: size(20, 1500),
    depth: size(20, 1500),
    diameter: size(20, 1500),
    sides: Math.floor(f(8, 64)),
    web: size(1, 200),
    flange: size(1, 200),
    baseHeight,
    baseSize: baseOn ? size(20, 800) : 450,
    capHeight,
    capSize: capOn ? size(20, 800) : 450,
    scale: f(10, 100),
    mark,
    material: MATERIALS[Math.floor(r() * MATERIALS.length)],
    tint: TINTS[Math.floor(r() * TINTS.length)],
  };
}

for (let k = 0; k < 1400; k++) {
  const input = randomColumn(prng(14000 + k));
  const ts = await tsOnly(() => columnGeometryTs(input));
  const mod = columnGeometryWasm(input);
  cases++;
  check(same(ts, mod), `column ${k} differs: ${JSON.stringify(input).slice(0, 240)}`);
}

// the routed function, with the module in use, is the module's answer
for (let k = 0; k < 200; k++) {
  const input = randomColumn(prng(15000 + k));
  cases++;
  check(same(columnGeometry(input), columnGeometryWasm(input)), `routed column ${k} differs from the module`);
}

// not an empty comparison: a classical column has four parts, dashed runs and a section
{
  const classical: ColumnInput = { shape: "Classical", bottom: 0, height: 3000, width: 0, depth: 0, diameter: 400, sides: 24, web: 0, flange: 0, baseHeight: 0, baseSize: 0, capHeight: 0, capSize: 0, scale: 50, mark: "K1", material: "Stone", tint: "#d9d2c5" };
  const made = columnGeometryWasm(classical);
  const faces = made.solids.reduce((sum, p) => sum + p.faces.length, 0);
  const dashed = made.plan.filter((p) => "hidden" in (p.shape as object)).length;
  check(made.solids.length === 4 && faces > 100 && dashed >= 4 && made.area > 0, `a built classical column has four parts, faces, dashed runs and an area (${made.solids.length} parts, ${faces} faces, ${dashed} dashed, area ${made.area.toFixed(0)})`);
}

// timing: a typical rectangular column with a base and a capital, and a classical column, TypeScript then module
const rect: ColumnInput = { shape: "Rectangular", bottom: 0, height: 2700, width: 300, depth: 300, diameter: 300, sides: 24, web: 10, flange: 15, baseHeight: 150, baseSize: 450, capHeight: 150, capSize: 450, scale: 50, mark: "", material: "Concrete", tint: "#9a9a9a" };
const classicalT: ColumnInput = { ...rect, shape: "Classical", diameter: 600, height: 4000, baseHeight: 0, capHeight: 0 };

async function time(label: string, input: ColumnInput): Promise<void> {
  const calls = 200;
  await wasm.use(null);
  let tsBest = Infinity;
  for (let round = 0; round < 3; round++) {
    const t0 = performance.now();
    for (let c = 0; c < calls; c++) columnGeometryTs(input);
    tsBest = Math.min(tsBest, (performance.now() - t0) / calls);
  }
  await wasm.use(bytes);
  let modBest = Infinity;
  for (let round = 0; round < 3; round++) {
    const t0 = performance.now();
    for (let c = 0; c < calls; c++) columnGeometryWasm(input);
    modBest = Math.min(modBest, (performance.now() - t0) / calls);
  }
  console.log(`timing ${label}: TypeScript ${tsBest.toFixed(3)} ms, module ${modBest.toFixed(3)} ms per column (best of 3 x ${calls})`);
}
await time("rectangular column with base and capital", rect);
await time("classical column", classicalT);

console.log(`columnWasm check: ${cases} cases compared, ${failures} failures`);
process.exitCode = failures ? 1 : 0;
