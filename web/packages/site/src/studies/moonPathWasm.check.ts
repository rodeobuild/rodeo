// Checks the Moon Path's sky mapping (studies/moonPath.ts) under Node: site.wasm's module 37 (op 3701, ../../rust/src/
// moon_dome.rs) against the TypeScript body domePlanarTs and against main's at() frozen in moonPathMain.ref.ts, the same values
// to the bit. Inputs: seeded altitudes from -120 to 200 degrees and azimuths from -720 to 720, drawing radii from zero to 300,
// norths from -180 to 180, and degenerate cases: the zenith, the horizon, below it, NaN and infinite figures, empty lists.
// Each pass runs twice: with the module in use (its answers also asked of wasm.strict), then with it off. Run from web/:
//   npx tsx packages/site/src/studies/moonPathWasm.check.ts </dev/null

import type { Pt } from "@rodeo.build/vwx";
import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import { domePlanarTs, planeOf, type SkyAngle } from "./moonPath.ts";
import { atMain } from "./moonPathMain.ref.ts";

let failures = 0;
let comparisons = 0;
let answered = 0;
function check(ok: boolean, what: string): void {
  comparisons++;
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../../site.wasm", import.meta.url));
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

const NON_FINITE = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
const same = (a: number, b: number): boolean => Object.is(a, b);
const samePts = (a: readonly Pt[], b: readonly Pt[]): boolean => a.length === b.length && a.every((p, i) => same(p.x, b[i]!.x) && same(p.y, b[i]!.y));

const rnd = prng(20261226);
const degenerate: SkyAngle[] = [
  { altitude: 90, azimuth: 0 },
  { altitude: 0, azimuth: 0 },
  { altitude: -30, azimuth: 45 },
  { altitude: Number.NaN, azimuth: 10 },
  { altitude: 20, azimuth: Number.NaN },
  { altitude: Number.POSITIVE_INFINITY, azimuth: 90 },
  { altitude: Number.NEGATIVE_INFINITY, azimuth: -90 },
  { altitude: 45, azimuth: 720 },
];
const cases: { R: number; north: number; points: SkyAngle[]; label: string }[] = [];
for (let i = 0; i < 300; i++) {
  const n = Math.floor(rnd() * 40);
  const points: SkyAngle[] = Array.from({ length: n }, () => {
    const d = rnd();
    if (d < 0.01) return { altitude: NON_FINITE[Math.floor(rnd() * 3)]!, azimuth: -720 + 1440 * rnd() };
    return { altitude: -120 + 320 * rnd(), azimuth: -720 + 1440 * rnd() };
  });
  cases.push({ R: 300 * rnd(), north: -180 + 360 * rnd(), points, label: `seeded ${i}` });
}
cases.push({ R: 0, north: 0, points: degenerate, label: "a zero radius with the degenerate points" });
cases.push({ R: 85, north: 30, points: degenerate, label: "the degenerate points" });
cases.push({ R: 85, north: 0, points: [], label: "no points" });
cases.push({ R: Number.NaN, north: 0, points: degenerate.slice(0, 3), label: "a NaN radius" });

function pass(mode: "module" | "typescript"): { frames: number } {
  let frames = 0;
  for (const c of cases) {
    const want = c.points.map((p) => atMain(c.R, c.north, p.altitude, p.azimuth));
    const ts = domePlanarTs(c.R, c.north, c.points);
    check(samePts(ts, want), `${mode} TypeScript body, ${c.label}`);
    const routed = planeOf(c.R, c.north, c.points);
    check(samePts(routed, want), `${mode} routed, ${c.label}`);
    if (mode === "module" && c.points.length > 0) {
      const flat = new Float64Array(2 + 2 * c.points.length);
      flat[0] = c.R;
      flat[1] = c.north;
      c.points.forEach((p, i) => {
        flat[2 + 2 * i] = p.altitude;
        flat[3 + 2 * i] = p.azimuth;
      });
      const direct = wasm.strict(3701, [flat]);
      if (direct instanceof Float64Array) {
        answered++;
        const got: Pt[] = [];
        for (let i = 0; i < c.points.length; i++) got.push({ x: direct[2 * i]!, y: direct[2 * i + 1]! });
        check(samePts(got, want), `module answer, ${c.label}`);
      }
    }
    frames++;
  }
  return { frames };
}

const inModule = pass("module");
await wasm.use(null);
check(!wasm.inUse(), "the module is off for the TypeScript pass");
const inTs = pass("typescript");

console.log(`${comparisons} comparisons (module pass ${inModule.frames} lists; TypeScript pass ${inTs.frames}; ${answered} strict module answers); ${failures} failures`);
