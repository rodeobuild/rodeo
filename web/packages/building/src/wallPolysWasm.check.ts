// Checks building.wasm (the Rust in ../rust, module 4: wall_polys.rs, ops 51 to 53 of module 4, i.e. 451 to 453) against
// wallPolys.ts's TypeScript bodies (ringAreaTs, withoutInLineTs, outlinesOfTs, wallPolysTs): the same values to the bit.
// Made-up inputs: rings of 0 to 40 points with collinear runs, repeated and near-repeated corners, both windings; and
// joined walls from polygon-clipping's union of random thin wall rectangles (straight, at odd angles, crossing at tees,
// gapped, overlapping, closing a room round a hole). Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/building/src/wallPolysWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import polygonClipping, { type Pair, type Polygon } from "polygon-clipping";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { flatJoined, flatRing, outlinesOfTs, ringAreaTs, withoutInLineTs, wallPolysTs, wallPolys } from "./wallPolys.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handed = 0;
let joinedCount = 0;
let refusedSets = 0;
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

/** A ring of `n` points: random, with collinear runs, repeats and near-repeats, in either winding. */
function randomRing(rand: () => number, n: number): Pt[] {
  const out: Pt[] = [];
  const scale = [1, 1000, 1e5, 1e-2][Math.floor(rand() * 4)]!;
  for (let i = 0; i < n; i++) {
    const kind = rand();
    const prev = out[out.length - 1];
    if (prev && kind < 0.15) out.push({ x: prev.x, y: prev.y }); // repeat
    else if (prev && kind < 0.25) out.push({ x: prev.x + 0.0004, y: prev.y - 0.0003 }); // near repeat
    else if (prev && kind < 0.45) out.push({ x: prev.x + 300 * scale, y: prev.y }); // in line
    else out.push({ x: (rand() - 0.5) * 8000 * scale, y: (rand() - 0.5) * 8000 * scale });
  }
  return rand() < 0.5 ? out.reverse() : out;
}

/** Random thin wall rectangles (a wall: length, thickness, angle), joined by polygon-clipping. */
function randomWalls(rand: () => number): Pt[][] {
  const n = 2 + Math.floor(rand() * 11);
  const walls: Pt[][] = [];
  for (let i = 0; i < n; i++) {
    const len = 800 + rand() * 6000;
    const th = [100, 150, 200, 300][Math.floor(rand() * 4)]!;
    const turn = rand() < 0.5 ? [0, Math.PI / 2, Math.PI][Math.floor(rand() * 3)]! : rand() * 3;
    const x = Math.round(rand() * 4) * 3000 + (rand() < 0.3 ? rand() * 80 : 0);
    const y = Math.round(rand() * 4) * 3000;
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    const pts = [
      [0, -th / 2],
      [len, -th / 2],
      [len, th / 2],
      [0, th / 2],
    ].map(([u, v]): Pt => ({ x: x + u! * c - v! * s, y: y + u! * s + v! * c }));
    walls.push(pts);
  }
  return walls;
}

/** One set of walls: the joined rings from polygon-clipping, the TypeScript's answers against building.wasm's. */
/** polygon-clipping's union of the walls, or null when the library refuses them (the TypeScript then has no answer either). */
function unionOf(walls: Pt[][]): ReturnType<typeof polygonClipping.union> | null {
  try {
    const [first, ...rest] = walls.map((f): Polygon => [f.map((q): Pair => [q.x, q.y])]);
    return polygonClipping.union(first!, ...rest);
  } catch {
    return null;
  }
}

function checkWalls(walls: Pt[][], label: string): void {
  const joined = unionOf(walls);
  if (!joined) {
    refusedSets++;
    return;
  }
  // the TypeScript's joined rings: the walls routed (wallPolys) against its TypeScript body (wallPolysTs)
  for (const net of [false, true]) {
    const want = wallPolysTs(walls, net);
    const routed = wallPolys(walls, net);
    check(same(routed, want), `wallPolys ${label} net ${net}`);
    cases++;
    if (want.length) nonEmpty++;
  }
  // the module's outlinesOf on the union itself
  joinedCount++;
  for (const net of [false, true]) {
    const want = outlinesOfTs(joined, net);
    const got = strictOr(453, [flatJoined(joined), net]);
    if (got === HANDED) {
      handed++;
      continue;
    }
    check(same(got, want), `outlinesOf ${label} net ${net}`);
    cases++;
  }
}

// rings: ringArea and withoutInLine on made-up rings of 0 to 40 points
for (let seed = 1; seed <= 1500; seed++) {
  const rand = prng(seed * 104729);
  const ring = randomRing(rand, Math.floor(rand() * 41));
  const want = ringAreaTs(ring);
  const got = strictOr(451, [flatRing(ring)]);
  if (got === HANDED) handed++;
  else {
    check(same(got, want), `ringArea seed ${seed}`);
    cases++;
  }
  const wantIn = withoutInLineTs(ring);
  const gotIn = strictOr(452, [flatRing(ring)]);
  if (gotIn === HANDED) handed++;
  else {
    check(same(gotIn, wantIn), `withoutInLine seed ${seed}`);
    cases++;
    if (wantIn.length) nonEmpty++;
  }
}

// joined walls: 400 seeded sets
for (let seed = 1; seed <= 400; seed++) {
  const rand = prng(seed * 7717);
  checkWalls(randomWalls(rand), `walls ${seed}`);
}

// Timing: the joined rings of a 12-wall set, the TypeScript against the module (outlinesOf), and a 200-point ring's area.
const timingWalls = randomWalls(prng(12345));
const timingJoined = unionOf(timingWalls)!;
const big: Pt[] = Array.from({ length: 200 }, (_, i) => ({ x: Math.cos(i / 31.8) * 5000 + i, y: Math.sin(i / 31.8) * 3000 }));
const time = (f: () => unknown): number => {
  f();
  const t0 = performance.now();
  for (let n = 0; n < 500; n++) f();
  return (performance.now() - t0) / 500;
};
const tsOutlines = time(() => outlinesOfTs(timingJoined, false));
const wasmOutlines = time(() => strictOr(453, [flatJoined(timingJoined), false]));
const tsArea = time(() => ringAreaTs(big));
const wasmArea = time(() => strictOr(451, [flatRing(big)]));
console.log(`timing: outlinesOf (${timingJoined.length} areas) ${(tsOutlines * 1000).toFixed(1)} µs TypeScript, ${(wasmOutlines * 1000).toFixed(1)} µs module; ringArea (200 points) ${(tsArea * 1000).toFixed(2)} µs TypeScript, ${(wasmArea * 1000).toFixed(2)} µs module`);

console.log(`cases ${cases}, non-empty ${nonEmpty}, joined sets ${joinedCount}, refused by polygon-clipping ${refusedSets}, handed to TypeScript ${handed}, failures ${failures}`);
if (failures) process.exit(1);
