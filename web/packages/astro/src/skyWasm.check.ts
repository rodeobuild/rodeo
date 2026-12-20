// Checks astro.wasm's sky (../rust/src/sky.rs, ops 501 and 502) against the TypeScript bodies (skyPixelsTs and
// skyWithSunPixelsTs in sky.ts): the same float32 texels to the bit, on seeded made-up skies over every kind, widths of
// 1, 2, 3, 5, 7, 8, 9, 16, 33, 64 and 100 columns, sun directions above, below and on the horizon, the zenith and the
// nadir, altitudes from -90 to 90, haze from clear to beyond the ranges, environment intensities from 0 to 2.5, the
// sun's light off and on, and non-finite inputs (NaN, infinities). Each module operation runs with wasm.strict, which
// throws unless the module ran, so nothing passes on the TypeScript's own answer. Then times the TypeScript against the
// module on the editor's usual texture (512 columns, physical sky) and on the sun laid into it.
// Run from web/:
//   npx tsx packages/astro/src/skyWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure astro.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { skyPixels, skyPixelsArgs, skyPixelsTs, skyWithSunArgs, skyWithSunPixels, skyWithSunPixelsTs, type SkyKind, type SkyParams, type SunLight } from "./sky.ts";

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

/** Object.is over every texel (so -0 and NaN too), and the same length. */
function sameTexels(a: Float32Array, b: Float32Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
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
const rand = prng(20261220 + 501);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rand();
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
const rgb = (): [number, number, number] => [rand(), rand(), rand()];

const KINDS: readonly SkyKind[] = ["physical", "gradient", "color", "studio"];
const WIDTHS = [1, 2, 3, 5, 7, 8, 9, 16, 33, 64, 100];
const DEG = Math.PI / 180;

/** A sun direction and its altitude: random, or the zenith, the nadir and the horizon exactly. */
function sunOf(): { dir: [number, number, number]; altitude: number } {
  const special = pick<[number, number, number]>([[0, 1, 0], [0, -1, 0], [1, 0, 0], [0, 0, 1]]);
  if (rand() < 0.2) return { dir: special, altitude: Math.asin(special[1]) / DEG };
  const u = between(-1, 1);
  const phi = between(-Math.PI, Math.PI);
  const r = Math.sqrt(1 - u * u);
  const dir: [number, number, number] = [r * Math.cos(phi), u, r * Math.sin(phi)];
  const altitude = rand() < 0.1 ? pick([-90, -30, -6, -0.5, 0, 0.5, 45, 90]) : Math.asin(u) / DEG;
  return { dir, altitude };
}

function paramsOf(): SkyParams {
  const { dir, altitude } = sunOf();
  return {
    width: pick(WIDTHS),
    kind: pick(KINDS),
    intensity: rand() < 0.2 ? pick([0, 1, 2.5]) : between(0, 2.5),
    turbidity: rand() < 0.1 ? pick([-5, 0, 2, 10, 20]) : between(1, 12),
    sunDir: dir,
    sunAltitude: altitude,
    sunUp: altitude > 0,
    sunColour: rgb(),
    sunLight: rand() < 0.3 ? 0 : between(0, 4),
    zenith: rgb(),
    horizon: rgb(),
    ground: rgb(),
  };
}

// skyPixels: seeded skies, then the non-finite inputs
for (let n = 0; n < 500; n++) {
  const p = paramsOf();
  const want = skyPixelsTs(p);
  const got = wasm.strict(501, skyPixelsArgs(p)) as Float32Array;
  check(got instanceof Float32Array && sameTexels(got, want), `skyPixels #${n} ${p.kind} width ${p.width} turbidity ${p.turbidity} altitude ${p.sunAltitude}`);
  check(skyPixels(p).length === want.length, `skyPixels routed #${n} length`);
}
for (const bad of [NaN, Infinity, -Infinity]) {
  for (const field of ["turbidity", "sunAltitude", "intensity", "sunLight", "zenith"] as const) {
    const p = { ...paramsOf() } as { -readonly [K in keyof SkyParams]: SkyParams[K] };
    p.width = pick([3, 8]);
    if (field === "zenith") p.zenith = [bad, 0.5, 0.2];
    else (p as unknown as Record<string, number>)[field] = bad;
    const want = skyPixelsTs(p);
    const got = wasm.strict(501, skyPixelsArgs(p)) as Float32Array;
    check(sameTexels(got, want), `skyPixels with ${bad} in ${field}`);
  }
}
for (const kind of KINDS) {
  for (const w of [1, 2, 512]) {
    const p: SkyParams = { ...paramsOf(), kind, width: w, sunDir: [0, 1, 0], sunAltitude: 90, sunUp: true };
    check(sameTexels(wasm.strict(501, skyPixelsArgs(p)) as Float32Array, skyPixelsTs(p)), `skyPixels ${kind} at the zenith, ${w} columns`);
  }
}

// skyWithSunPixels: the sun laid into seeded skies, below the horizon, on it, overhead, and at a radius of nothing
for (let n = 0; n < 300; n++) {
  const p = paramsOf();
  const width = p.width;
  const height = Math.max(1, Math.round(width / 2));
  const sky = skyPixelsTs(p);
  const { dir, altitude } = sunOf();
  const sun: SunLight = {
    sunDir: dir,
    sunUp: altitude > 0,
    sunColour: rgb(),
    irradiance: rand() < 0.15 ? pick([0, -1, NaN]) : between(0, 6),
    radius: rand() < 0.15 ? pick([0, 0.01, 90, 180]) : between(0.05, 8),
  };
  const want = skyWithSunPixelsTs(sky, width, height, sun);
  const got = wasm.strict(502, skyWithSunArgs(sky, width, height, sun)) as Float32Array;
  check(sameTexels(got, want), `skyWithSun #${n} width ${width} irradiance ${sun.irradiance} radius ${sun.radius} up ${sun.sunUp}`);
  check(sameTexels(skyWithSunPixels(sky, width, height, sun), want), `skyWithSun routed #${n}`);
}

// the timings: the editor's texture (512 columns, the physical sky under a sun) and the sun laid into it
function best(f: () => unknown, runs = 5): number {
  let b = Infinity;
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    f();
    b = Math.min(b, performance.now() - t);
  }
  return b;
}
const TIMED: SkyParams = {
  width: 512,
  kind: "physical",
  intensity: 1,
  turbidity: 3,
  sunDir: [0.4, 0.6, 0.69],
  sunAltitude: 36,
  sunUp: true,
  sunColour: [1, 0.9, 0.8],
  sunLight: 3,
  zenith: [0.2, 0.4, 0.8],
  horizon: [0.8, 0.85, 0.9],
  ground: [0.4, 0.38, 0.35],
};
const timedSky = skyPixelsTs(TIMED);
const sunTimed: SunLight = { sunDir: TIMED.sunDir, sunUp: true, sunColour: [1, 0.9, 0.8], irradiance: 3, radius: 3 };
const skyTs = best(() => skyPixelsTs(TIMED));
const skyMod = best(() => wasm.strict(501, skyPixelsArgs(TIMED)));
console.log(`timed: sky 512 columns, physical (${timedSky.length / 4} texels): TypeScript ${skyTs.toFixed(2)} ms, module ${skyMod.toFixed(2)} ms`);
const sunTs = best(() => skyWithSunPixelsTs(timedSky, 512, 256, sunTimed));
const sunMod = best(() => wasm.strict(502, skyWithSunArgs(timedSky, 512, 256, sunTimed)));
console.log(`timed: sun laid into the 512 sky (radius 3): TypeScript ${sunTs.toFixed(2)} ms, module ${sunMod.toFixed(2)} ms`);

console.log(`${cases} cases, ${failures} failures`);
if (failures) process.exit(1);
console.log("all passed");
