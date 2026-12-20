// Checks site.wasm's Moon Path nights, sun track and moon sky (module 26, ops 2601 to 2603, ../rust/src/moon_path.rs)
// against the TypeScript they replace (moonTrack.ts's ...Ts bodies), to the bit: seeded made-up places (both poles, the
// equator, the antimeridian, a spread of latitudes), noons from 1950 to 2100 at zones from -12 to +14, sun spans from
// none to three days (and a reversed one), and lists of up to 70 instants. Each valid case must be answered by the
// module (wasm.strict does not hand it back) and match the TypeScript point for point. Then the routed entry points
// (moonNights, sunTrack, moonSkyMany) must give the same answers, and a typical diagram is timed both ways. Run from web/:
//   npx tsx packages/site/src/moonTrackWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm as astroWasm } from "@rodeo.build/astro/wasm";
import { moonPhaseTs, type MoonPhase } from "@rodeo.build/astro/astro";
import { wasm } from "./wasm.ts";
import {
  decodeNights,
  decodeRuns,
  moonNights,
  moonNightsTs,
  moonSkyMany,
  moonSkyManyTs,
  noonBefore,
  sunTrack,
  sunTrackTs,
  type MoonNight,
  type TrackRun,
} from "./moonTrack.ts";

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
// the phases come from astro's batch (op 404), so astro.wasm is started too
await astroWasm.use(readFileSync(new URL("../../astro/astro.wasm", import.meta.url)));
check(astroWasm.inUse(), "astro.wasm starts");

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
const rand = prng(20261219);
function pick<T>(xs: readonly T[]): T {
  return xs[Math.floor(rand() * xs.length)]!;
}

const LATS = [90, -90, 0, 89.9, -89.9, 51.5, -33.9, 12.25, 66.56, -66.56, 0.0001, 45, -23.44, 85];
const LONS = [0, 180, -180, -0.13, 151.2, 73.5, 359.9, -120, 0.5];
const ZONES = [-12, -5.5, 0, 1, 5.75, 9.5, 14];
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const SPAN_START = Date.UTC(1950, 0, 1);
const SPAN_LEN = Date.UTC(2100, 0, 1) - SPAN_START;

function anInstant(): number {
  return rand() < 0.5 ? SPAN_START + rand() * SPAN_LEN : Math.round(SPAN_START + rand() * SPAN_LEN);
}
function aLatitude(): number {
  return rand() < 0.5 ? pick(LATS) : -90 + rand() * 180;
}
function aLongitude(): number {
  return rand() < 0.5 ? pick(LONS) : -180 + rand() * 360;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  return a === b;
}

// The first difference between a module night (with its phase) and the TypeScript's, or null.
function nightDiff(a: MoonNight, b: MoonNight): string | null {
  if (!sameValue(a.noon, b.noon)) return "noon";
  const t = a.transit;
  const u = b.transit;
  if (!sameValue(t.ms, u.ms) || !sameValue(t.altitude, u.altitude) || !sameValue(t.azimuth, u.azimuth) || t.dark !== u.dark) return "transit";
  if (a.runs.length !== b.runs.length) return `${a.runs.length} runs, the TypeScript ${b.runs.length}`;
  for (let r = 0; r < a.runs.length; r++) {
    const x = a.runs[r]!;
    const y = b.runs[r]!;
    if (x.rise !== y.rise || x.set !== y.set) return `run ${r} rise or set`;
    if (x.points.length !== y.points.length) return `run ${r}: ${x.points.length} points, the TypeScript ${y.points.length}`;
    for (let i = 0; i < x.points.length; i++) {
      const p = x.points[i]!;
      const q = y.points[i]!;
      if (!sameValue(p.ms, q.ms) || !sameValue(p.altitude, q.altitude) || !sameValue(p.azimuth, q.azimuth) || p.dark !== q.dark) return `run ${r} point ${i}`;
    }
  }
  for (const k of Object.keys(b.phase) as (keyof MoonPhase)[]) if (!sameValue(a.phase[k], b.phase[k])) return `phase ${k}`;
  return null;
}

function runsDiff(a: readonly TrackRun[], b: readonly TrackRun[]): string | null {
  if (a.length !== b.length) return `${a.length} runs, the TypeScript ${b.length}`;
  for (let r = 0; r < a.length; r++) {
    const x = a[r]!;
    const y = b[r]!;
    if (x.rise !== y.rise || x.set !== y.set) return `run ${r} rise or set`;
    if (x.points.length !== y.points.length) return `run ${r}: ${x.points.length} points, the TypeScript ${y.points.length}`;
    for (let i = 0; i < x.points.length; i++) {
      const p = x.points[i]!;
      const q = y.points[i]!;
      if (!sameValue(p.ms, q.ms) || !sameValue(p.altitude, q.altitude) || !sameValue(p.azimuth, q.azimuth) || p.dark !== q.dark) return `run ${r} point ${i}`;
    }
  }
  return null;
}

// Nights: 1,200 batches of one to three nights, each compared night for night (the module's answer with its phases).
for (let c = 0; c < 1200; c++) {
  const latitude = aLatitude();
  const longitude = aLongitude();
  const n = 1 + Math.floor(rand() * 3);
  const noons = Array.from({ length: n }, () => (rand() < 0.5 ? noonBefore(anInstant(), pick(ZONES)) : anInstant()));
  cases++;
  const ts = moonNightsTs(latitude, longitude, noons);
  let flat: Float64Array;
  try {
    flat = wasm.strict(2601, [latitude, longitude, Float64Array.from(noons)]) as Float64Array;
  } catch {
    handed++;
    check(false, `night case ${c}: the module did not answer (${n} nights)`);
    continue;
  }
  compared += n;
  const mod = decodeNights(flat, noons).map((b) => ({ ...b, phase: moonPhaseTs(b.transit.ms) }));
  for (let i = 0; i < n; i++) {
    const d = nightDiff(mod[i]!, ts[i]!);
    check(d === null, `night case ${c}, night ${i} (${latitude}, ${longitude}): module against TypeScript: ${d}`);
  }
  const routed = moonNights(latitude, longitude, noons);
  for (let i = 0; i < n; i++) {
    const d = nightDiff(routed[i]!, ts[i]!);
    check(d === null, `night case ${c}, night ${i}: routed moonNights against TypeScript: ${d}`);
  }
}

// Sun tracks: 1,000 spans, from none to three days, and reversed ones (the same empty answer both ways).
for (let c = 0; c < 1000; c++) {
  const latitude = aLatitude();
  const longitude = aLongitude();
  const from = anInstant();
  const span = rand() < 0.1 ? 0 : rand() < 0.5 ? DAY_MS : rand() < 0.1 ? -DAY_MS : rand() * 3 * DAY_MS;
  const to = from + span;
  cases++;
  const ts = sunTrackTs(latitude, longitude, from, to);
  let flat: Float64Array;
  try {
    flat = wasm.strict(2602, [latitude, longitude, from, to]) as Float64Array;
  } catch {
    handed++;
    check(false, `sun case ${c}: the module did not answer`);
    continue;
  }
  compared++;
  const d = runsDiff(decodeRuns(flat), ts);
  check(d === null, `sun case ${c} (${latitude}, ${longitude}, span ${span} ms): module against TypeScript: ${d}`);
  const d2 = runsDiff(sunTrack(latitude, longitude, from, to), ts);
  check(d2 === null, `sun case ${c}: routed sunTrack against TypeScript: ${d2}`);
}

// Moon sky: 1,000 lists of up to 70 instants (none included), each instant's moon altitude, azimuth and the sun's altitude.
for (let c = 0; c < 1000; c++) {
  const latitude = aLatitude();
  const longitude = aLongitude();
  const m = Math.floor(rand() * 71);
  const instants = Array.from({ length: m }, () => anInstant());
  cases++;
  const ts = moonSkyManyTs(latitude, longitude, instants);
  let flat: Float64Array;
  try {
    flat = wasm.strict(2603, [latitude, longitude, Float64Array.from(instants)]) as Float64Array;
  } catch {
    handed++;
    check(false, `sky case ${c}: the module did not answer (${m} instants)`);
    continue;
  }
  compared++;
  for (let i = 0; i < m; i++) {
    const a = { altitude: flat[3 * i]!, azimuth: flat[3 * i + 1]!, sunAltitude: flat[3 * i + 2]! };
    const b = ts[i]!;
    check(sameValue(a.altitude, b.altitude) && sameValue(a.azimuth, b.azimuth) && sameValue(a.sunAltitude, b.sunAltitude), `sky case ${c}, instant ${i}: module against TypeScript`);
  }
  const routed = moonSkyMany(latitude, longitude, instants);
  for (let i = 0; i < m; i++) {
    const a = routed[i]!;
    const b = ts[i]!;
    check(sameValue(a.altitude, b.altitude) && sameValue(a.azimuth, b.azimuth) && sameValue(a.sunAltitude, b.sunAltitude), `sky case ${c}, instant ${i}: routed moonSkyMany against TypeScript`);
  }
}

check(compared >= 1000, `at least 1,000 valid cases compared (${compared})`);
check(handed === 0, `no valid case handed back (${handed})`);

// Timing: a typical diagram (Compare: month, so nine nights, the sun's track of the day and 69 hour instants), at London
// in January 2026, best of three. The module's time includes its phases from astro's batch.
const noon = Date.UTC(2026, 0, 3, 12);
const monthNoons = [-12, -8, -4, 0, 4, 8, 12, 16].map((d) => noon + d * DAY_MS);
const hours = Array.from({ length: 69 }, (_, j) => noon + (Math.floor(j / 3) + 1) * HOUR_MS + ((j % 3) - 1) * 60_000);
function time(fn: () => unknown, reps: number): number {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) fn();
    best = Math.min(best, (performance.now() - t0) / reps);
  }
  return best;
}
const diagramTs = (): unknown => [moonNightsTs(51.5, -0.13, monthNoons), sunTrackTs(51.5, -0.13, noon, noon + DAY_MS), moonSkyManyTs(51.5, -0.13, hours)];
const diagramMod = (): unknown => [moonNights(51.5, -0.13, monthNoons), sunTrack(51.5, -0.13, noon, noon + DAY_MS), moonSkyMany(51.5, -0.13, hours)];
const tsMs = time(diagramTs, 3);
const modMs = time(diagramMod, 20);
console.log(`timing (a month's nine nights, the sun's day, 69 hour instants; per diagram): TypeScript ${tsMs.toFixed(2)} ms, module ${modMs.toFixed(2)} ms`);

console.log(failures === 0 ? `all checks passed (${cases} cases, ${compared} valid compared, ${handed} handed back)` : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
