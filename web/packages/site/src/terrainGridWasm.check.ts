// Checks site.wasm (the Rust in ../rust/src/ground_shapes.rs, module 5, ops 551 and 552) against terrain.ts's gridRangeTs
// and gridHeightAt, the same values to the bit, on seeded made-up grids: Float32 and plain number lists, with NaN (the
// mosaic's empty pixels), infinities, negative zeros, all-NaN and empty grids, and points inside, on the edges of, and
// beyond the grid. gridRange is routed (the export calls site.wasm); gridHeightAt is checked as the raw op, since it is
// not routed (see the notes). Every case must be answered by the module. Then times both. Run from web/:
//   npx tsx packages/site/src/terrainGridWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { gridHeightAt, gridRange, gridRangeTs } from "./terrain.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../site.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `site.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** Two values the same to the bit (NaN and -0 included). */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Whether the module answers this raw input (wasm.strict throws where it hands the input back). */
function answers(op: number, input: unknown[]): boolean {
  try {
    wasm.strict(op, input);
    return true;
  } catch {
    return false;
  }
}

/** A made-up grid of heights: mostly finite, with NaN, infinities and negative zeros mixed in. */
function gridOf(rand: () => number, n: number, kind: number): Float32Array {
  const g = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = rand();
    if (kind === 1 && r < 0.3) g[i] = Number.NaN;
    else if (kind === 2 && r < 0.05) g[i] = Number.POSITIVE_INFINITY;
    else if (kind === 2 && r < 0.1) g[i] = Number.NEGATIVE_INFINITY;
    else if (kind === 3 && r < 0.2) g[i] = -0;
    else if (kind === 4) g[i] = Number.NaN;
    else g[i] = (rand() - 0.5) * 400;
  }
  return g;
}

// gridRange: Float32 grids of every kind and length, and plain number lists
for (let c = 0; c < 60; c++) {
  const rand = prng(41000 + c);
  const n = c % 11 === 0 ? 0 : Math.floor(rand() * 600);
  const grid = gridOf(rand, n, c % 5);
  const asList: number[] = c % 3 === 0 ? Array.from(grid) : (grid as unknown as number[]);
  cases++;
  check(answers(551, [c % 3 === 0 ? asList : grid]), `gridRange ${c}: site.wasm answers`);
  const a = gridRange(c % 3 === 0 ? asList : grid);
  const b = gridRangeTs(c % 3 === 0 ? asList : grid);
  check(same(a, b), `gridRange ${c}: module and TypeScript agree (${b.min}, ${b.max})`);
  if (b.min !== 0 || b.max !== 0) nonEmpty++;
}

// gridHeightAt: the raw op against the TypeScript, points inside, on the edges and beyond
for (let c = 0; c < 80; c++) {
  const rand = prng(42000 + c);
  const nx = 2 + Math.floor(rand() * 18);
  const ny = 2 + Math.floor(rand() * 18);
  const grid = gridOf(rand, nx * ny, c % 5);
  const x = c % 4 === 0 ? nx - 1 : (rand() * (nx + 4) - 2);
  const y = c % 4 === 1 ? 0 : (rand() * (ny + 4) - 2);
  cases++;
  check(answers(552, [grid, nx, ny, x, y]), `gridHeightAt ${c}: site.wasm answers`);
  const a = wasm.strict(552, [grid, nx, ny, x, y]);
  const b = gridHeightAt(grid, nx, ny, x, y);
  check(same(a, b), `gridHeightAt ${c}: module and TypeScript agree`);
  if (b !== 0) nonEmpty++;
}

// The timing: a 256 by 256 tile's worth of heights, a range over it, and many height lookups.
function timed(f: () => unknown, times = 20): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < times; i++) f();
  return (performance.now() - t0) / times;
}
const tile = gridOf(prng(3), 256 * 256, 0);
const tsRange = timed(() => gridRangeTs(tile));
const wasmRange = timed(() => gridRange(tile));
const tsHeight = timed(() => {
  for (let k = 0; k < 2000; k++) gridHeightAt(tile, 256, 256, (k * 0.37) % 254, (k * 0.61) % 254);
}, 3);
const wasmHeight = timed(() => {
  for (let k = 0; k < 2000; k++) wasm.strict(552, [tile, 256, 256, (k * 0.37) % 254, (k * 0.61) % 254]);
}, 3);

console.log(`site terrain grid checks: ${cases} cases, ${nonEmpty} non-empty, ${failures} failures`);
console.log(`timing: gridRange on 65,536 cells (ms per call) TypeScript ${tsRange.toFixed(4)}, module ${wasmRange.toFixed(4)}; gridHeightAt 2,000 lookups (ms) TypeScript ${tsHeight.toFixed(2)}, module (raw, the grid copied each call) ${wasmHeight.toFixed(2)}`);
if (failures > 0) process.exit(1);
