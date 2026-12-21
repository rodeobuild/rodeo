// Checks site.wasm's geometry of the Moon Year (module 49, op 4901, ../../rust/src/moon_year.rs) against the TypeScript it replaces
// (moonYear.ts's yearFrameTs): seeded made-up years (the start and end of a year in 2020 to 2030, the sun's samples from 0 to 80 of
// them at any altitude from -5 to 90, 0 to 14 full moons with distances from 355,000 to 410,000 km, distance curves of 0 to 1,500
// points, apsides of 0 to 6, 0 to 14 new moons, the marked date anywhere in the year), the distance on and off, and the widths from
// 40 to 500 mm. Each case must be answered by the module (wasm.strict does not hand it back) and match the TypeScript to the bit
// (Object.is): every point, the marked date's x, the supermoon flags and name anchors, the new moons' x and the month names' x. A
// typical year is timed both ways.
// Run from web/:
//   npx tsx packages/site/src/studies/moonYearWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "../wasm.ts";
import { decodeYear, yearFrame, yearFrameTs, type YearFrame, type YearInput } from "./moonYear.ts";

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
const rand = prng(20261225);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);

const DAY = 86_400_000;

function samePoints(g: readonly { x: number; y: number }[], w: readonly { x: number; y: number }[], what: string): string | null {
  if (g.length !== w.length) return `${what} count ${g.length} against ${w.length}`;
  for (let i = 0; i < w.length; i++) {
    if (!Object.is(g[i]!.x, w[i]!.x) || !Object.is(g[i]!.y, w[i]!.y)) return `${what} point ${i}: ${g[i]!.x},${g[i]!.y} against ${w[i]!.x},${w[i]!.y}`;
  }
  compared += 2 * w.length;
  return null;
}

function same(g: YearFrame, w: YearFrame): string | null {
  for (const [what, a, b] of [
    ["sun curve", g.sunCurve, w.sunCurve],
    ["tops", g.tops, w.tops],
    ["distance curve", g.distanceCurve, w.distanceCurve],
    ["apsides", g.apsides, w.apsides],
  ] as const) {
    const d = samePoints(a, b, what);
    if (d) return d;
  }
  if (!Object.is(g.markX, w.markX)) return `mark x ${g.markX} against ${w.markX}`;
  compared += 1;
  if (g.fullsLow.length !== w.fullsLow.length) return `low full count ${g.fullsLow.length} against ${w.fullsLow.length}`;
  for (let i = 0; i < w.fullsLow.length; i++) {
    const a = g.fullsLow[i]!;
    const b = w.fullsLow[i]!;
    if (a.supermoon !== b.supermoon) return `full ${i} supermoon flag differs`;
    if (!Object.is(a.nameY, b.nameY)) return `full ${i} name y ${a.nameY} against ${b.nameY}`;
    const d = samePoints([a.at], [b.at], `full ${i}`);
    if (d) return d;
  }
  if (g.newX.length !== w.newX.length) return `new moon count ${g.newX.length} against ${w.newX.length}`;
  for (let i = 0; i < w.newX.length; i++) if (!Object.is(g.newX[i], w.newX[i])) return `new moon ${i} x differs`;
  compared += w.newX.length;
  for (let i = 0; i < 12; i++) if (!Object.is(g.monthX[i], w.monthX[i])) return `month ${i} x ${g.monthX[i]} against ${w.monthX[i]}`;
  compared += 12;
  return null;
}

for (let c = 0; c < 400; c++) {
  const year = Math.floor(between(2020, 2031));
  const start = Date.UTC(year, 0, 1) - (rand() < 0.5 ? 0 : 3600_000 * Math.floor(between(-12, 14)));
  const end = Date.UTC(year + 1, 0, 1) - (rand() < 0.5 ? 0 : 3600_000 * Math.floor(between(-12, 14)));
  const W = rand() < 0.1 ? between(40, 500) : between(120, 260);
  const H = 0.42 * W;
  const lowTop = -(between(1, 4) * 2);
  const lowBottom = lowTop - 0.2 * W;
  const inYear = (): number => start + between(0, end - start);
  const input: YearInput = {
    w: W,
    h: H,
    lowTop,
    lowBottom,
    start,
    end,
    mark: inYear(),
    distance: rand() < 0.6,
    small: between(0.5, 3),
    sun: Array.from({ length: Math.floor(between(0, 80)) }, () => ({ ms: inYear(), altitude: between(-5, 90) })),
    fulls: Array.from({ length: Math.floor(between(0, 14)) }, () => ({ ms: inYear(), altitude: between(0, 90), km: between(355_000, 410_000) })),
    dists: Array.from({ length: Math.floor(between(0, 1500)) }, () => ({ ms: inYear(), km: between(355_000, 410_000) })),
    aps: Array.from({ length: Math.floor(between(0, 6)) }, () => ({ ms: inYear(), km: between(355_000, 410_000) })),
    news: Array.from({ length: Math.floor(between(0, 14)) }, inYear),
    months: Array.from({ length: 13 }, (_, m) => (m === 12 ? end : start + ((end - start) * m) / 12)),
  };
  const want = yearFrameTs(input);
  const flat: number[] = [W, H, lowTop, lowBottom, start, end, (end - start) / DAY, input.mark, input.distance ? 1 : 0, input.small];
  flat.push(input.sun.length);
  for (const q of input.sun) flat.push(q.ms, q.altitude);
  flat.push(input.fulls.length);
  for (const f of input.fulls) flat.push(f.ms, f.altitude, f.km);
  flat.push(input.dists.length);
  for (const d of input.dists) flat.push(d.ms, d.km);
  flat.push(input.aps.length);
  for (const a of input.aps) flat.push(a.ms, a.km);
  flat.push(input.news.length, ...input.news);
  flat.push(...input.months);
  let raw: unknown;
  try {
    raw = wasm.strict(4901, [Float64Array.from(flat)]);
  } catch (e) {
    handed++;
    console.log(`handed back: ${String(e)}`);
    continue;
  }
  const got = decodeYear(raw as Float64Array, input);
  const diff = same(got, want);
  check(diff === null, `case ${c} (${year}, ${input.sun.length} sun, ${input.fulls.length} full, ${input.dists.length} distances, distance ${input.distance}): ${diff}`);
  check(same(yearFrame(input), want) === null, `case ${c}: the routed call answers the same`);
  // the fast lane (the same op, numbers in and out, strict): the same answer to the bit
  const rawFast = wasm.fast(4901, Float64Array.from(flat), true);
  if (rawFast === NO_WASM) {
    check(false, `case ${c}: the fast lane answers`);
  } else {
    const diffFast = same(decodeYear(rawFast, input), want);
    check(diffFast === null, `case ${c}: fast lane: ${diffFast}`);
  }
  cases++;
}

// a typical year, both ways, the best of several warm runs
{
  const year = 2026;
  const start = Date.UTC(year, 0, 1);
  const end = Date.UTC(year + 1, 0, 1);
  const input: YearInput = {
    w: 160,
    h: 67.2,
    lowTop: -3,
    lowBottom: -35,
    start,
    end,
    mark: Date.UTC(year, 5, 21, 12),
    distance: true,
    small: 1.5,
    sun: Array.from({ length: 74 }, (_, i) => ({ ms: start + i * 5 * DAY, altitude: 30 + 25 * Math.sin(i / 11) })),
    fulls: Array.from({ length: 13 }, (_, i) => ({ ms: start + i * 29.5 * DAY, altitude: 40 + i, km: 360_000 + i * 2000 })),
    dists: Array.from({ length: 1461 }, (_, i) => ({ ms: start + i * 12 * 3_600_000, km: 370_000 + 20_000 * Math.sin(i / 100) })),
    aps: Array.from({ length: 26 }, (_, i) => ({ ms: start + i * 14 * DAY, km: i % 2 ? 357_000 : 406_000 })),
    news: Array.from({ length: 13 }, (_, i) => start + i * 29.5 * DAY),
    months: Array.from({ length: 13 }, (_, m) => (m === 12 ? end : start + ((end - start) * m) / 12)),
  };
  const reps = 300;
  let tsBest = Infinity;
  let modBest = Infinity;
  for (let r = 0; r < 4; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) yearFrameTs(input);
    tsBest = Math.min(tsBest, (performance.now() - t0) / reps);
    const t1 = performance.now();
    for (let i = 0; i < reps; i++) yearFrame(input);
    modBest = Math.min(modBest, (performance.now() - t1) / reps);
  }
  console.log(`timing, a year with 1,461 distance points and the sun every 5 days: TypeScript ${tsBest.toFixed(4)} ms, module ${modBest.toFixed(4)} ms`);
}

check(compared >= 10000, `at least 10,000 values compared (${compared})`);
console.log(failures === 0 ? `all checks passed (${cases} cases, ${compared} values compared, ${handed} handed back)` : `${failures} FAILED`);
if (failures > 0) process.exit(1);
