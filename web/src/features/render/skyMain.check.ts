// Checks the routed sun and sky (sky.ts, which runs the astro package's pixels in astro.wasm once it is in use) against
// main's sky.ts frozen as skyMain.ref.ts: the same texels to the bit (skyTexture and skyWithSun), over seeded environments
// (every sky kind, intensities, haze, colours), sun states from sunState over the year (day, night, dusk, polar summer and
// winter, the poles), image widths of 1, 2, 3, 7, 64 and 512, and skyWithSun's irradiance and radius. Run from web/:
//   npx tsx src/features/render/skyMain.check.ts </dev/null
// Not imported by the app.

import * as THREE from "three";
import { wasm } from "@rodeo.build/astro";
import { withWasm } from "../../app/formatWasm.ts";
import type { RenderSettings } from "./settings.ts";
import { skyTexture, skyWithSun, sunState, type SunState } from "./sky.ts";
import * as main from "./skyMain.ref.ts";

let failures = 0;
let cases = 0;
function check(ok: boolean, what: string): void {
  cases++;
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

await withWasm(import("@rodeo.build/astro"), "astro");
check(wasm.inUse(), "astro.wasm is in use for the sky");

type Env = RenderSettings["environment"];
const data = (t: THREE.DataTexture): Float32Array => (t.image as unknown as { data: Float32Array }).data;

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
const rand = prng(20261220 + 1);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rand();
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
const hex = (): string => "#" + Math.floor(rand() * 0xffffff).toString(16).padStart(6, "0");

const KINDS: readonly Env["sky"][] = ["physical", "gradient", "color", "studio"];
const WIDTHS = [1, 2, 3, 7, 64, 512];

function envOf(): Env {
  return {
    sky: pick(KINDS),
    zenith: hex(),
    horizon: hex(),
    ground: hex(),
    intensity: rand() < 0.2 ? 1 : between(0, 2.5),
    turbidity: rand() < 0.2 ? pick([2, 3, 6, 10]) : between(1, 12),
    visible: true,
    groundPlane: true,
    groundColor: hex(),
    groundGloss: 0,
  } as Env;
}

const VIZ = (latitude: number, dayOfYear: number, hour: number): { latitude: number; dayOfYear: number; hour: number; north: number } => ({ latitude, dayOfYear, hour, north: 0 });

let suns = 0;
for (let n = 0; n < 240; n++) {
  const viz = VIZ(pick([-89, -66, -23.4, 0, 22, 51.5, 66, 89]) + between(-1, 1), Math.floor(between(1, 366)), between(0, 24));
  const sun: SunState = sunState(viz, between(1, 12));
  suns += sun.up ? 1 : 0;
  const env = envOf();
  const width = pick(WIDTHS);
  const sunLight = rand() < 0.3 ? 0 : between(0, 4);
  const a = skyTexture(env, sun, width, sunLight);
  const b = main.skyTexture(env, sun, width, sunLight);
  check(sameTexels(data(a), data(b)), `skyTexture #${n} ${env.sky} width ${width} day ${viz.dayOfYear} hour ${viz.hour.toFixed(2)}`);
  check(a.mapping === b.mapping && a.wrapS === b.wrapS && a.image.width === b.image.width && a.image.height === b.image.height, `skyTexture #${n} layout`);
  const irradiance = rand() < 0.2 ? 0 : between(0, 6);
  const radius = rand() < 0.2 ? pick([0.01, 1, 90]) : between(0.1, 8);
  const sa = skyWithSun(a, sun, irradiance, radius);
  const sb = main.skyWithSun(b, sun, irradiance, radius);
  check(sameTexels(data(sa), data(sb)), `skyWithSun #${n} irradiance ${irradiance.toFixed(2)} radius ${radius.toFixed(2)} up ${sun.up}`);
}
check(suns > 0, "some sun states are up (the sample covers day)");

console.log(`${cases} cases, ${failures} failures (${suns} with the sun up)`);
if (failures) process.exit(1);
console.log("all passed");
