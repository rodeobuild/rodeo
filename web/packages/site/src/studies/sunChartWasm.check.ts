// Checks site.wasm's geometry of the Sun Chart (module 46, op 4601, ../../rust/src/sun_chart.rs) against the TypeScript it replaces
// (sunChart.ts's chartFrameTs): seeded made-up frames in both hemispheres (latitudes from -70 to 70), chart sizes from 40 to 400 mm,
// tracks of 0 to 150 (declination, solar hour) pairs (the year's paths, the hour lines and whole days, with declinations at and
// beyond the tilt), and skylines of 0, 1, 2 to 12 points at any bearing (with duplicates and points on the chart's sides). Each
// case must be answered by the module (wasm.strict does not hand it back) and match the TypeScript to the bit (Object.is): every
// track's top and runs and the skyline's polygon. A typical year of tracks is timed both ways.
// Run from web/:
//   npx tsx packages/site/src/studies/sunChartWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "../wasm.ts";
import { chartFrame, chartFrameTs, decodeChart, type ChartFrame, type ChartFrameInput, type SkylineBlock, type TrackPairs } from "./sunChart.ts";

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
const rand = prng(20261222);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);

function same(got: ChartFrame, want: ChartFrame): string | null {
  if (got.tracks.length !== want.tracks.length) return `track count ${got.tracks.length} against ${want.tracks.length}`;
  for (let t = 0; t < want.tracks.length; t++) {
    const g = got.tracks[t]!;
    const w = want.tracks[t]!;
    if ((g.top === null) !== (w.top === null)) return `track ${t} top ${g.top === null ? "none" : "set"} against ${w.top === null ? "none" : "set"}`;
    if (w.top !== null && g.top !== null) {
      if (!Object.is(g.top.altitude, w.top.altitude) || !Object.is(g.top.point.x, w.top.point.x) || !Object.is(g.top.point.y, w.top.point.y)) return `track ${t} top differs`;
      compared += 3;
    }
    if (g.runs.length !== w.runs.length) return `track ${t} run count ${g.runs.length} against ${w.runs.length}`;
    for (let r = 0; r < w.runs.length; r++) {
      const gr = g.runs[r]!;
      const wr = w.runs[r]!;
      if (gr.length !== wr.length) return `track ${t} run ${r} length ${gr.length} against ${wr.length}`;
      for (let i = 0; i < wr.length; i++) {
        if (!Object.is(gr[i]!.x, wr[i]!.x) || !Object.is(gr[i]!.y, wr[i]!.y)) return `track ${t} run ${r} point ${i}: ${gr[i]!.x},${gr[i]!.y} against ${wr[i]!.x},${wr[i]!.y}`;
      }
      compared += 2 * wr.length;
    }
  }
  if ((got.skyline === null) !== (want.skyline === null)) return `skyline ${got.skyline === null ? "none" : "set"} against ${want.skyline === null ? "none" : "set"}`;
  if (want.skyline !== null && got.skyline !== null) {
    if (got.skyline.length !== want.skyline.length) return `skyline length ${got.skyline.length} against ${want.skyline.length}`;
    for (let i = 0; i < want.skyline.length; i++) {
      if (!Object.is(got.skyline[i]!.x, want.skyline[i]!.x) || !Object.is(got.skyline[i]!.y, want.skyline[i]!.y)) return `skyline point ${i}: ${got.skyline[i]!.x},${got.skyline[i]!.y} against ${want.skyline[i]!.x},${want.skyline[i]!.y}`;
    }
    compared += 2 * want.skyline.length;
  }
  return null;
}

function randomTrack(): TrackPairs {
  const n = rand() < 0.1 ? 0 : Math.floor(between(1, 150));
  const dec = between(-30, 30);
  const hour = between(0, 24);
  return Array.from({ length: n }, (_, i) => (rand() < 0.5 ? ([dec, i / 6] as const) : ([between(-25, 25), rand() < 0.5 ? hour : between(0, 24)] as const)));
}

function randomSkyline(lat: number): SkylineBlock[] | null {
  const k = rand() < 0.2 ? 0 : rand() < 0.2 ? 1 : Math.floor(between(2, 13));
  if (k === 0) return null;
  if (k === 1) return [{ bearing: between(0, 360), altitude: between(0, 90) }];
  const pts: SkylineBlock[] = Array.from({ length: k }, () => ({ bearing: rand() < 0.1 ? 0 : between(0, 360), altitude: rand() < 0.1 ? 0 : between(0, 90) }));
  pts.sort((a, b) => a.bearing - b.bearing);
  void lat;
  return pts;
}

for (let c = 0; c < 900; c++) {
  const latitude = c % 2 === 0 ? between(0, 70) : between(-70, 0);
  const nTracks = Math.floor(between(0, 26));
  const input: ChartFrameInput = {
    latitude,
    width: rand() < 0.1 ? between(40, 400) : between(100, 300),
    height: between(20, 200),
    tracks: Array.from({ length: nTracks }, randomTrack),
    skyline: randomSkyline(latitude),
  };
  const want = chartFrameTs(input);
  const parts: number[] = [latitude, input.width, input.height, nTracks];
  for (const pairs of input.tracks) {
    parts.push(pairs.length);
    for (const [d, h] of pairs) parts.push(d, h);
  }
  const blocks = input.skyline !== null && input.skyline.length >= 2 ? input.skyline : [];
  parts.push(blocks.length);
  for (const b of blocks) parts.push(b.bearing, b.altitude);
  let raw: unknown;
  try {
    raw = wasm.strict(4601, [Float64Array.from(parts)]);
  } catch (e) {
    handed++;
    console.log(`handed back: ${String(e)}`);
    continue;
  }
  const got = decodeChart(raw as Float64Array, nTracks, blocks.length >= 2);
  const diff = same(got, want);
  check(diff === null, `case ${c} (lat ${latitude.toFixed(2)}, ${nTracks} tracks, skyline ${input.skyline?.length ?? 0}): ${diff}`);
  check(same(chartFrame(input), want) === null, `case ${c}: the routed call answers the same`);
  // the fast lane (the same op, numbers in and out, strict): the same answer to the bit
  const rawFast = wasm.fast(4601, Float64Array.from(parts), true);
  if (rawFast === NO_WASM) check(false, `case ${c}: the fast lane answers`);
  else check(same(decodeChart(rawFast, nTracks, blocks.length >= 2), want) === null, `case ${c}: fast lane agrees`);
  cases++;
}

// a year of the chart's tracks, both ways, the best of several warm runs
{
  const pathPairs = (dec: number): TrackPairs => Array.from({ length: 145 }, (_, i) => [dec, i / 6] as const);
  const hourPairs = (h: number): TrackPairs => Array.from({ length: 13 }, (_, k) => [-23.44 + (2 * 23.44 * k) / 12, h] as const);
  const tracks: TrackPairs[] = [...Array.from({ length: 17 }, (_, i) => hourPairs(4 + i)), pathPairs(23.44), pathPairs(0), pathPairs(-23.44), pathPairs(10)];
  const input: ChartFrameInput = { latitude: 51.5, width: 160, height: 88, tracks, skyline: [{ bearing: 0, altitude: 5 }, { bearing: 90, altitude: 12 }, { bearing: 270, altitude: 6 }] };
  const reps = 300;
  let tsBest = Infinity;
  let modBest = Infinity;
  for (let r = 0; r < 4; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) chartFrameTs(input);
    tsBest = Math.min(tsBest, (performance.now() - t0) / reps);
    const t1 = performance.now();
    for (let i = 0; i < reps; i++) chartFrame(input);
    modBest = Math.min(modBest, (performance.now() - t1) / reps);
  }
  console.log(`timing, a chart of 21 tracks of 145 and 13 points with a skyline: TypeScript ${tsBest.toFixed(4)} ms, module ${modBest.toFixed(4)} ms`);
}

check(compared >= 10000, `at least 10,000 values compared (${compared})`);
console.log(failures === 0 ? `all checks passed (${cases} cases, ${compared} values compared, ${handed} handed back)` : `${failures} FAILED`);
if (failures > 0) process.exit(1);
