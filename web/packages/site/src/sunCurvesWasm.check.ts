// Checks site.wasm's sun curves (the Rust in ../rust/src/sun_curves.rs, module 24, op 2401) against the TypeScript it replaces
// (sunCurves.ts's sunCurvesTs), the same values to the bit: seeded made-up diagrams over many latitudes (both poles, the
// equator, the tropics), longitudes-free sky turns, dates' declinations (from -26 to 26 degrees, the solar limits and
// beyond), solar hours across the day and beyond it, the three projections, radii from tiny to large, one to eight curves
// of none to three hundred pairs each. Each case must be answered by the module (wasm.strict does not hand it back), and
// the routed sunCurves must match the TypeScript, every point and every altitude and azimuth, to the bit. Then times the
// TypeScript against the module on a typical Sun Path diagram. Run from web/:
//   npx tsx packages/site/src/sunCurvesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { sunCurves, sunCurvesTs, type SunCurve, type SunCurves, type SunProjection } from "./sunCurves.ts";

let failures = 0;
let cases = 0;
let compared = 0;
let handed = 0;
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

const LATITUDES = [90, -90, 0, -0, 89.99, -89.99, 23.44, -23.44, 66.56, -66.56, 1e-9, 51.5, -33.9, 12.97];
const PROJECTIONS: readonly SunProjection[] = ["stereographic", "equidistant", "orthographic"];
const DECS = [23.44, -23.44, 0, 26, -26];

function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  return a === b;
}

function sameCurves(a: SunCurves, b: SunCurves): string | null {
  if (a.points.length !== b.points.length || a.sky.length !== b.sky.length) return "the curve count";
  for (let i = 0; i < a.points.length; i++) {
    const pa = a.points[i]!;
    const pb = b.points[i]!;
    if (pa.length !== pb.length) return `curve ${i} has ${pa.length} points, the TypeScript ${pb.length}`;
    for (let k = 0; k < pa.length; k++) {
      if (!sameValue(pa[k]!.x, pb[k]!.x) || !sameValue(pa[k]!.y, pb[k]!.y)) return `curve ${i} point ${k}`;
    }
    const sa = a.sky[i]!;
    const sb = b.sky[i]!;
    if (sa.length !== sb.length) return `curve ${i} has ${sa.length} sky pairs`;
    for (let k = 0; k < sa.length; k++) {
      if (!sameValue(sa[k]!.altitude, sb[k]!.altitude) || !sameValue(sa[k]!.azimuth, sb[k]!.azimuth)) return `curve ${i} sky ${k}`;
    }
  }
  return null;
}

// The module's own answer for the same flat input, read the way sunCurves reads it, not handed back.
function moduleAnswer(projection: SunProjection, radius: number, north: number, latitude: number, curves: readonly SunCurve[]): boolean {
  const total = curves.reduce((n, c) => n + c.decs.length, 0);
  const decs = new Float64Array(total);
  const hours = new Float64Array(total);
  const counts = new Float64Array(curves.length);
  let j = 0;
  curves.forEach((c, i) => {
    counts[i] = c.decs.length;
    for (let k = 0; k < c.decs.length; k++, j++) {
      decs[j] = c.decs[k]!;
      hours[j] = c.hours[k]!;
    }
  });
  const code = projection === "equidistant" ? 1 : projection === "orthographic" ? 2 : 0;
  try {
    const out = wasm.strict(2401, [code, radius, north, latitude, decs, hours, counts]);
    return Array.isArray(out) && out.length === 4;
  } catch {
    return false;
  }
}

const rnd = prng(20261219);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const between = (lo: number, hi: number): number => lo + rnd() * (hi - lo);

function makeCurve(): SunCurve {
  const n = rnd() < 0.1 ? 0 : Math.floor(rnd() * 300);
  const mode = rnd();
  const decs: number[] = [];
  const hours: number[] = [];
  if (mode < 0.4) {
    // a day's path: one declination, hours from 0 to 24 by 1/12 (the TypeScript's accumulation)
    const dec = rnd() < 0.5 ? pick(DECS) : between(-26, 26);
    for (let h = 0; h <= 24 + 1e-9 && decs.length < n; h += 1 / 12) {
      decs.push(dec);
      hours.push(h);
    }
  } else if (mode < 0.7) {
    // an hour's line: the declinations from -23.44 to 23.44 at one hour
    const h = Math.floor(between(0, 24));
    for (let dec = -23.44; dec <= 23.44 + 1e-9 && decs.length < n; dec += 23.44 / 12) {
      decs.push(dec);
      hours.push(h);
    }
  } else {
    for (let k = 0; k < n; k++) {
      decs.push(rnd() < 0.2 ? pick(DECS) : between(-26, 26));
      hours.push(rnd() < 0.2 ? pick([0, 12, 24, -3, 27]) : between(-3, 27));
    }
  }
  return { decs, hours };
}

const CASES = 1500;
for (let c = 0; c < CASES; c++) {
  const projection = pick(PROJECTIONS);
  const radius = rnd() < 0.05 ? between(1e-6, 1e-3) : rnd() < 0.05 ? between(500, 5000) : between(10, 120);
  const north = rnd() < 0.3 ? 0 : between(-360, 720);
  const latitude = rnd() < 0.35 ? pick(LATITUDES) : between(-90, 90);
  const curves: SunCurve[] = [];
  const k = 1 + Math.floor(rnd() * 8);
  for (let i = 0; i < k; i++) curves.push(makeCurve());
  cases++;
  const ts = sunCurvesTs(projection, radius, north, latitude, curves);
  const answered = moduleAnswer(projection, radius, north, latitude, curves);
  if (!answered) handed++;
  check(answered, `case ${c}: the module answers (not handed back)`);
  const routed = sunCurves(projection, radius, north, latitude, curves);
  const why = sameCurves(routed, ts);
  check(why === null, `case ${c} (${projection}, R ${radius}, north ${north}, lat ${latitude}): ${why}`);
  for (const curve of ts.sky) compared += curve.length;
}

// a few cases the sunPath study really draws: the seasons' paths and hour lines for one place
const typical: SunCurve[] = [];
for (const dec of [23.44, -23.44, 0, 15]) {
  const decs: number[] = [];
  const hours: number[] = [];
  for (let h = 0; h <= 24 + 1e-9; h += 1 / 12) {
    decs.push(dec);
    hours.push(h);
  }
  typical.push({ decs, hours });
}
for (let h = 4; h <= 20; h++) {
  const decs: number[] = [];
  const hours: number[] = [];
  for (let dec = -23.44; dec <= 23.44 + 1e-9; dec += 23.44 / 12) {
    decs.push(dec);
    hours.push(h);
  }
  typical.push({ decs, hours });
}
const typicalTs = sunCurvesTs("stereographic", 55, 0, 51.5, typical);
const typicalRouted = sunCurves("stereographic", 55, 0, 51.5, typical);
const typicalWhy = sameCurves(typicalRouted, typicalTs);
check(typicalWhy === null, `typical Sun Path: ${typicalWhy}`);
check(moduleAnswer("stereographic", 55, 0, 51.5, typical), "typical Sun Path: the module answers");

function time(run: () => unknown, reps = 200): number {
  for (let i = 0; i < 5; i++) run();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) run();
  return (performance.now() - t0) / reps;
}
const tsMs = time(() => sunCurvesTs("stereographic", 55, 0, 51.5, typical));
const modMs = time(() => sunCurves("stereographic", 55, 0, 51.5, typical));
const pairs = typical.reduce((n, c) => n + c.decs.length, 0);
console.log(`timing (ms per call, ${typical.length} curves, ${pairs} pairs, a Sun Path diagram): TypeScript ${tsMs.toFixed(3)}, module ${modMs.toFixed(3)}`);
console.log(`${cases} cases, ${compared} sky pairs compared, ${handed} handed back`);

if (failures) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("sunCurves wasm ok");
