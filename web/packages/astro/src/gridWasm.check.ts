// Checks the grid's Rust (../rust/src/grid.rs, astro.wasm ops 201 to 205) against the TypeScript bodies (the <name>Ts
// functions in grid.ts): the same values to the bit, object keys in the same order, on seeded grids (1 by 1, 200 by 200,
// degenerate boxes), triangles (inside, over the edge, zero area, NaN), masks (none, a few cells, blobs, noise, floats),
// rings (under five points, tolerances 0, 0.8 and 2) and the regions traced from them. Each module operation is run with
// wasm.strict, which throws unless the module ran, so nothing passes on the TypeScript's own answer. Then times the
// TypeScript against the module on a 400 by 400 trace and 2,000 triangle fills. Run from web/:
//   npx tsx packages/astro/src/gridWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure astro.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { fillTriangle, fillTriangleTs, gridOver, gridOverTs, simplifyRing, simplifyRingTs, traceRegions, traceRegionsTs, withoutHolesTs, type Grid, type Region, type Ring } from "./grid.ts";

let failures = 0;
let cases = 0;
function check(ok: boolean, what: string): void {
  cases++;
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../astro.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `astro.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** The same value to the bit: Object.is for numbers (so -0 and NaN too), keys in the same order, the same nulls and undefineds. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    const x = a as unknown as ArrayLike<number>;
    const y = b as unknown as ArrayLike<number>;
    if (a.constructor !== b.constructor || x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) return false;
    return true;
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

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
const rand = prng(20261218 + 201);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rand();
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];

// the grids: 1 by 1, 200 by 200, boxes that are degenerate, and a long thin one
const GRIDS: [number, number, number, number, number][] = [
  [0, 0, 1, 1, 1],
  [0, 0, 1, 1, 200],
  [-5, -5, 5, 5, 200],
  [0, 0, 0, 0, 10],
  [10, 10, 10, 30, 7],
  [0, 0, 300, 40, 200],
  [-120.5, 30.25, 80.75, 44, 200],
];

// gridOver: the module and the TypeScript agree on every box
for (const [x0, y0, x1, y1, cells] of GRIDS) {
  const got = wasm.strict(201, [x0, y0, x1, y1, cells]);
  check(same(got, gridOverTs(x0, y0, x1, y1, cells)), `gridOver(${x0}, ${y0}, ${x1}, ${y1}, ${cells})`);
}
check(same(wasm.strict(201, [NaN, 0, 1, 1, 10]), gridOverTs(NaN, 0, 1, 1, 10)), "gridOver with a NaN corner");
for (let k = 0; k < 200; k++) {
  const x0 = between(-500, 500);
  const y0 = between(-500, 500);
  const x1 = x0 + between(-20, 900);
  const y1 = y0 + between(-20, 900);
  const cells = pick([1, 2, 7, 200, 640, 1600]);
  check(same(wasm.strict(201, [x0, y0, x1, y1, cells]), gridOverTs(x0, y0, x1, y1, cells)), `gridOver random ${k}`);
}

/** A seeded triangle on or around a grid (some over its edges, some degenerate, one with a NaN corner now and then). */
function triangle(g: Grid): number[] {
  const r = rand();
  const span = (g.w + 2) * g.cell;
  const spanY = (g.h + 2) * g.cell;
  if (r < 0.04) return [g.x0, g.y0, g.x0, g.y0, g.x0 + g.cell, g.y0 + g.cell];
  if (r < 0.06) return [NaN, g.y0, g.x0 + span, g.y0, g.x0, g.y0 + spanY];
  const p = () => [g.x0 - g.cell + between(0, span), g.y0 - g.cell + between(0, spanY)];
  const [a, b, c] = [p(), p(), p()];
  return [a[0], a[1], b[0], b[1], c[0], c[1]];
}

// fillTriangle: the module's mask equals the TypeScript's, triangle by triangle, on a mask that is already partly set
for (const [x0, y0, x1, y1, cells] of GRIDS) {
  const g = gridOverTs(x0, y0, x1, y1, cells);
  const n = g.w * g.h;
  for (let k = 0; k < 40; k++) {
    const base = new Uint8Array(n);
    for (let i = 0; i < n; i++) base[i] = rand() < 0.05 ? 1 : 0;
    const t = triangle(g);
    const want = new Uint8Array(base);
    fillTriangleTs(g, want, ...(t as [number, number, number, number, number, number]));
    const got = new Uint8Array(base);
    // the module's answer comes back as the mask; the wrapper copies it in, so run the module's op directly
    const out = wasm.strict(202, [g, got, ...t]) as Uint8Array;
    check(same(out, want), `fillTriangle on ${g.w}x${g.h} cells, triangle ${k}`);
    fillTriangle(g, got, ...(t as [number, number, number, number, number, number]));
    check(same(got, want), `fillTriangle wrapper on ${g.w}x${g.h} cells, triangle ${k}`);
  }
}

/** A seeded mask over a grid: none, a few cells, a blob of triangles, noise, or floats (as the hours are). */
function mask(g: Grid, kind: number): Uint8Array | Float32Array | Uint16Array {
  const n = g.w * g.h;
  if (kind === 0) return new Uint8Array(n);
  if (kind === 1) {
    const m = new Uint8Array(n);
    for (let i = 0; i < 3 && i < n; i++) m[Math.floor(rand() * n)] = 1;
    return m;
  }
  if (kind === 2) {
    const m = new Uint8Array(n);
    for (let k = 0; k < 6; k++) fillTriangleTs(g, m, ...(triangle(g) as [number, number, number, number, number, number]));
    return m;
  }
  if (kind === 3) {
    const m = new Uint8Array(n);
    for (let i = 0; i < n; i++) m[i] = rand() < 0.45 ? 1 : 0;
    return m;
  }
  const f = new Float32Array(n);
  for (let i = 0; i < n; i++) f[i] = rand() < 0.1 ? NaN : Math.round(rand() * 12) / 4;
  return f;
}

// traceRegions: the module's regions equal the TypeScript's, on blobs, noise, floats, and the empty mask
let traced = 0;
for (const [x0, y0, x1, y1, cells] of GRIDS) {
  const g = gridOverTs(x0, y0, x1, y1, cells);
  for (let kind = 0; kind < 5; kind++) {
    for (let k = 0; k < 6; k++) {
      const m = mask(g, kind);
      const atLeast = kind === 4 ? pick([0.5, 1, 2.25, -1]) : 1;
      const tol = pick([0, 0.8, 1.3, 2]);
      const minCells = pick([0, 3, 6, 8]);
      const want = traceRegionsTs(g, m, atLeast, tol, minCells);
      const got = wasm.strict(203, [g, m, atLeast, tol, minCells]);
      check(same(got, want), `traceRegions ${g.w}x${g.h} kind ${kind} #${k} tol ${tol} min ${minCells}`);
      traced++;
    }
  }
}

// withoutHoles: each traced region, with its holes, as the module joins them
let joined = 0;
for (const [x0, y0, x1, y1, cells] of GRIDS) {
  const g = gridOverTs(x0, y0, x1, y1, cells);
  for (let k = 0; k < 8; k++) {
    const regions: Region[] = traceRegionsTs(g, mask(g, 2 + (k % 3)), 1, 0.8, 1);
    for (const r of regions) {
      check(same(wasm.strict(204, [r]), withoutHolesTs(r)), `withoutHoles ${g.w}x${g.h} ${joined}`);
      joined++;
    }
  }
}

/** A seeded ring of n points: a wobbling circle, or a random walk (corners and near-straight runs alike). */
function ring(n: number): Ring {
  const out: Ring = [];
  const walk = rand() < 0.5;
  let x = 0;
  let y = 0;
  for (let i = 0; i < n; i++) {
    if (walk) {
      x += Math.round(between(-3, 3));
      y += Math.round(between(-3, 3));
      out.push({ x, y });
    } else {
      const a = (i / n) * 2 * Math.PI;
      const r = 40 + between(-2, 2);
      out.push({ x: Math.round(r * Math.cos(a) * 4) / 4, y: Math.round(r * Math.sin(a) * 4) / 4 });
    }
  }
  return out;
}

// simplifyRing: under five points, and rings of 5 to 60 points at tolerances 0, 0.8 and 2
let simplified = 0;
for (let n = 1; n <= 60; n++) {
  for (const tol of [0, 0.8, 2]) {
    for (let k = 0; k < 2; k++) {
      const r = ring(n);
      check(same(wasm.strict(205, [r, tol]), simplifyRingTs(r, tol)), `simplifyRing ${n} points at tol ${tol} #${k}`);
      simplified++;
    }
  }
}

// the public wrappers give the same answers as the TypeScript (the module is in use)
check(same(gridOver(0, 0, 200, 100, 200), gridOverTs(0, 0, 200, 100, 200)), "gridOver wrapper");
check(same(traceRegions(gridOverTs(0, 0, 4, 4, 4), new Uint8Array(16).fill(1), 1, 0.8, 3), traceRegionsTs(gridOverTs(0, 0, 4, 4, 4), new Uint8Array(16).fill(1), 1, 0.8, 3)), "traceRegions wrapper");
{
  const r = ring(30);
  check(same(simplifyRing(r, 0.8), simplifyRingTs(r, 0.8)), "simplifyRing wrapper");
}

// timings, best of three: a 400 by 400 trace over a blob mask, and 2,000 triangle fills on a 200 by 200 grid
const big = gridOverTs(0, 0, 400, 400, 400);
const blob = mask(big, 2);
function best(f: () => void): number {
  let b = Infinity;
  for (let r = 0; r < 3; r++) {
    const t = performance.now();
    f();
    b = Math.min(b, performance.now() - t);
  }
  return b;
}
const tts = best(() => traceRegionsTs(big, blob, 1, 1.4, 6));
const tmod = best(() => wasm.strict(203, [big, blob, 1, 1.4, 6]));
console.log(`timed: traceRegions 400x400 blob: TypeScript ${tts.toFixed(2)} ms, module ${tmod.toFixed(2)} ms`);
const seeds = Array.from({ length: 2000 }, () => triangle(big));
const fillTs = best(() => {
  const m = new Uint8Array(big.w * big.h);
  for (const t of seeds) fillTriangleTs(big, m, ...(t as [number, number, number, number, number, number]));
});
const fillMod = best(() => {
  const m = new Uint8Array(big.w * big.h);
  for (const t of seeds) wasm.strict(202, [big, m, ...t]);
});
console.log(`timed: 2,000 fillTriangle on 400x400 (per call through the module, mask copied each time): TypeScript ${fillTs.toFixed(2)} ms, module ${fillMod.toFixed(2)} ms`);

console.log(`${cases} cases, ${failures} failures (${traced} traced masks, ${joined} joined regions, ${simplified} rings)`);
if (failures) process.exit(1);
console.log("all passed");
