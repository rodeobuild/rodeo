// Checks the shadow study's Rust (../rust/src/shadow.rs, astro.wasm ops 301 to 305, and batch.rs op 401) against the
// TypeScript bodies (the <name>Ts functions in shadow.ts and astro.ts): the same values to the bit, on seeded places
// (the equator, the poles, +-180 degrees of longitude, the southern hemisphere), dates (solstices, equinoxes, leap days,
// polar day and night), grids (1 by 1, 100 by 100), solids (none, overlapping, tall, zero-height, twenty of them) and
// times (one, many, crossing midnight). Each module operation is run with wasm.strict, which throws unless the module
// ran, so nothing passes on the TypeScript's own answer. Then times the TypeScript against the module: a shadow study of
// 100 by 100 cells, 20 solids and 12 times (both modes), and a year of sunSky in one batch against a loop of it. Run from web/:
//   npx tsx packages/astro/src/shadowWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure astro.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { gridOverTs, type Grid } from "./grid.ts";
import { sunSkyManyTs, sunSkyMany, sunSkyTs, utcTs } from "./astro.ts";
import { castMask, castMaskTs, shadowOf, shadowOfTs, shadowStudy, shadowStudyTs, sunVector, sunVectorTs, timesBetween, timesBetweenTs, type ShadowInput, type Way } from "./shadow.ts";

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
const rand = prng(20261218 + 301);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rand();
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];

// sunVector and shadowOf: seeded altitudes and bearings, the poles, the horizon, and a sun on the plane (z = level)
const NORTHS = [0, 90, -37.5, 180, 359.9];
for (let k = 0; k < 300; k++) {
  const alt = rand() < 0.5 ? pick([-90, -0, 0, 90, -4, 4, 89.999]) : between(-90, 90);
  const az = rand() < 0.5 ? pick([0, 180, 360, -180]) : between(-360, 720);
  const north = pick(NORTHS);
  check(same(wasm.strict(302, [alt, az, north]), sunVectorTs(alt, az, north)), `sunVector ${alt} ${az} ${north}`);
}
for (let k = 0; k < 300; k++) {
  const s: Way = sunVectorTs(between(0.5, 89), between(0, 360), between(-180, 180));
  const x = between(-50, 50);
  const y = between(-50, 50);
  const z = pick([0, 3.5, between(-2, 30)]);
  const level = pick([0, 1.25, z]);
  check(same(wasm.strict(303, [x, y, z, s, level]), shadowOfTs(x, y, z, s, level)), `shadowOf ${k}`);
}
check(same(wasm.strict(303, [1, 2, 3, { x: 0, y: 0, z: 0 }, 0]), shadowOfTs(1, 2, 3, { x: 0, y: 0, z: 0 }, 0)), "shadowOf with a sun at the horizon (z = 0)");

// timesBetween: one time, many, crossing midnight (from later than to), a step under the least, NaN
const TIMES: [number, number, number][] = [
  [9, 9, 2],
  [9, 15, 2],
  [9, 15, 0.25],
  [15, 9, 2],
  [23, 1, 0.5],
  [0, 24, 1],
  [6.123456, 18.98765, 1 / 6],
  [9, 15, 0],
  [9, 15, NaN],
  [NaN, 15, 1],
];
for (const [from, to, step] of TIMES) check(same(wasm.strict(304, [from, to, step]), timesBetweenTs(from, to, step)), `timesBetween ${from} ${to} ${step}`);
let timeCases = TIMES.length;
for (let k = 0; k < 100; k++) {
  const from = between(0, 23);
  const to = between(0, 24);
  const step = pick([0.05, 0.25, 0.5, 1 / 6, 1, between(0.05, 6)]);
  check(same(wasm.strict(304, [from, to, step]), timesBetweenTs(from, to, step)), `timesBetween random ${k}`);
  timeCases++;
}

/** Solids: a box's twelve triangles, with its top at `top` (zero for a flat one), as a plain list of numbers. */
function box(x0: number, y0: number, x1: number, y1: number, top: number): Float32Array {
  const q = (a: number[], b: number[], c: number[], d: number[]): number[] => [...a, ...b, ...c, ...a, ...c, ...d];
  const [A, B, C, D] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const lo = (p: number[]): number[] => [p[0], p[1], 0];
  const hi = (p: number[]): number[] => [p[0], p[1], top];
  return new Float32Array([...q(hi(A), hi(B), hi(C), hi(D)), ...q(lo(A), lo(B), hi(B), hi(A)), ...q(lo(B), lo(C), hi(C), hi(B)), ...q(lo(C), lo(D), hi(D), hi(C)), ...q(lo(D), lo(A), hi(A), hi(D))]);
}
/** Twenty seeded solids over a box of ground, some overlapping, some tall, some zero-height. */
function solidsOver(extent: number, count: number): Float32Array[] {
  const out: Float32Array[] = [];
  for (let k = 0; k < count; k++) {
    const x0 = between(-extent, extent * 0.8);
    const y0 = between(-extent, extent * 0.8);
    const kind = k % 5;
    const top = kind === 0 ? 0 : kind === 1 ? between(20, 60) : between(2, 12);
    out.push(box(x0, y0, x0 + between(1, extent * 0.4), y0 + between(1, extent * 0.4), top));
  }
  return out;
}

/** The grids and the solids they are cast over: none, one, twenty; the grid's extent is the solids'. */
const GRIDS: [number, number, number, number, number][] = [
  [0, 0, 1, 1, 1],
  [-60, -60, 60, 60, 100],
  [-30, -10, 50, 40, 100],
];

// castMask: the module's mask equals the TypeScript's, with no sun (the plan) and with seeded suns
for (const [x0, y0, x1, y1, cells] of GRIDS) {
  const g: Grid = gridOverTs(x0, y0, x1, y1, cells);
  for (const count of [0, 1, 20]) {
    const solids = solidsOver(40, count);
    const level = pick([0, 1.5]);
    const least = pick([0.05, 0]);
    check(same(wasm.strict(305, [g, solids, null, level, least]), castMaskTs(g, solids, null, level, least)), `castMask plan ${g.w}x${g.h}, ${count} solids`);
    for (let k = 0; k < 4; k++) {
      const sun = sunVectorTs(between(5, 85), between(0, 360), between(-180, 180));
      check(same(wasm.strict(305, [g, solids, sun, level, least]), castMaskTs(g, solids, sun, level, least)), `castMask sun ${k}, ${g.w}x${g.h}, ${count} solids`);
    }
  }
}

// shadowStudy: the whole loop in one call, both modes, one time and many (crossing midnight is a list of times here)
const PLACES: [number, number][] = [
  [0, 0],
  [90, 0],
  [-90, 0],
  [0, 180],
  [0, -180],
  [-33.87, 151.2],
  [69.6, 18.9],
];
const DATES = [utcTs(2026, 3, 20, 12), utcTs(2026, 6, 21, 12), utcTs(2026, 9, 23, 12), utcTs(2026, 12, 21, 12), utcTs(2028, 2, 29, 12), utcTs(2026, 6, 21, 0)];
let studies = 0;
for (const [latitude, longitude] of PLACES) {
  for (const day of DATES) {
    for (const hours of [false, true]) {
      const g = gridOverTs(-60, -60, 60, 60, 60);
      const solids = solidsOver(40, 6);
      const spans = [[day + 9 * 3600000], [day + 9 * 3600000, day + 12 * 3600000, day + 15 * 3600000]];
      const instants = pick(spans);
      const input: ShadowInput = { instants, latitude, longitude, north: pick([0, -30]), hours, grid: g, solids, level: 0, least: 0.05 };
      const want = shadowStudyTs(input);
      const got = wasm.strict(301, [input]);
      check(same(got, want), `shadowStudy at ${latitude}, ${longitude}, hours ${hours}, ${instants.length} times`);
      studies++;
    }
  }
}
// shadowStudy with no solids and a 1 by 1 grid, and with a zero-height solid only
for (const solids of [[], [box(0, 0, 1, 1, 0)] as Float32Array[]]) {
  for (const hours of [false, true]) {
    const input: ShadowInput = { instants: [utcTs(2026, 6, 21, 10)], latitude: 51, longitude: -0.12, north: 0, hours, grid: gridOverTs(0, 0, 1, 1, 1), solids, level: 0, least: 0.05 };
    check(same(wasm.strict(301, [input]), shadowStudyTs(input)), `shadowStudy with ${solids.length} solids on a 1 by 1 grid, hours ${hours}`);
    studies++;
  }
}

// sunSkyMany: a year of instants at each place (the solstices and equinoxes, leap days, polar day and night), against sunSky one by one
const YEAR: number[] = [];
for (let h = 0; h < 8784; h += 3) YEAR.push(utcTs(2028, 1, 1) + h * 3600000);
let skies = 0;
for (const [latitude, longitude] of PLACES) {
  const got = wasm.strict(401, [YEAR, latitude, longitude]);
  check(same(got, sunSkyManyTs(YEAR, latitude, longitude)), `sunSkyMany a leap year at ${latitude}, ${longitude}`);
  skies += YEAR.length;
}
for (let k = 0; k < 50; k++) {
  const ms = between(utcTs(-2000, 1, 1), utcTs(4000, 12, 31));
  check(same(sunSkyMany([ms], 12.5, -70), [sunSkyTs(ms, 12.5, -70)]), `sunSkyMany one instant ${k}`);
}
check(same(sunSkyMany([], 0, 0), []), "sunSkyMany of no instants");

// the public wrappers agree with the TypeScript (the module is in use)
{
  const g = gridOverTs(-60, -60, 60, 60, 100);
  const solids = solidsOver(40, 20);
  const input: ShadowInput = { instants: [utcTs(2026, 6, 21, 9), utcTs(2026, 6, 21, 12)], latitude: 52, longitude: 4.9, north: 15, hours: false, grid: g, solids, level: 0, least: 0.05 };
  check(same(shadowStudy(input), shadowStudyTs(input)), "shadowStudy wrapper");
  check(same(castMask(g, solids, null, 0, 0.05), castMaskTs(g, solids, null, 0, 0.05)), "castMask wrapper");
  check(same(timesBetween(9, 15, 2), timesBetweenTs(9, 15, 2)), "timesBetween wrapper");
  check(same(sunVector(30, 120, 10), sunVectorTs(30, 120, 10)), "sunVector wrapper");
  check(same(shadowOf(1, 2, 3, { x: 0.5, y: 0.1, z: 0.8 }, 0), shadowOfTs(1, 2, 3, { x: 0.5, y: 0.1, z: 0.8 }, 0)), "shadowOf wrapper");
  check(same(sunSkyMany(YEAR.slice(0, 24), 40, -3), sunSkyManyTs(YEAR.slice(0, 24), 40, -3)), "sunSkyMany wrapper");
}

// timings, best of three: a shadow study of 100 by 100 cells, 20 solids and 12 times, in both modes, TypeScript and module;
// then a year of sunSky, a loop of sunSkyTs against one sunSkyMany
function best(f: () => void): number {
  let b = Infinity;
  for (let r = 0; r < 3; r++) {
    const t = performance.now();
    f();
    b = Math.min(b, performance.now() - t);
  }
  return b;
}
const gBig = gridOverTs(-60, -60, 60, 60, 100);
const solidsBig = solidsOver(40, 20);
const twelve = Array.from({ length: 12 }, (_, k) => utcTs(2026, 3, 21, 9 + k * 0.5));
for (const hours of [false, true]) {
  const input: ShadowInput = { instants: twelve, latitude: 52, longitude: 4.9, north: 15, hours, grid: gBig, solids: solidsBig, level: 0, least: 0.05 };
  const tTs = best(() => shadowStudyTs(input));
  const tMod = best(() => wasm.strict(301, [input]));
  console.log(`timed: shadow study 100x100 cells, 20 solids, 12 times, ${hours ? "hours" : "shadows"}: TypeScript ${tTs.toFixed(2)} ms, module ${tMod.toFixed(2)} ms`);
}
const tLoop = best(() => {
  for (const h of YEAR) sunSkyTs(h, 52, 4.9);
});
const tBatch = best(() => sunSkyMany(YEAR, 52, 4.9));
console.log(`timed: a year of sunSky at 3-hour steps (${YEAR.length} instants): TypeScript loop ${tLoop.toFixed(2)} ms, one batch through the module ${tBatch.toFixed(2)} ms`);

console.log(`${cases} cases, ${failures} failures (${timeCases} time lists, ${studies} studies, ${skies} sky instants)`);
if (failures) process.exit(1);
console.log("all passed");
