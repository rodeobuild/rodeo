// Checks site.wasm's geometry of the Sun Path (module 47, op 4701, ../../rust/src/sun_path.rs) against the TypeScript it replaces
// (sunPath.ts's pathFrameTs): seeded made-up diagrams in both hemispheres, the three projections, skies of 20 to 300 mm, the
// minor look on and off, the hour lines on (their 17 curves last) and off, the sun up, down and not drawn, and curves of 0 to 30
// pairs (the year's paths, the hour lines and whole days). Each case must be answered by the module (wasm.strict does not hand it
// back) and match the TypeScript to the bit (Object.is): every curve point, the wash, the rings, the spokes, the compass and degree
// anchors, the hour anchors and the sun. A typical diagram is timed both ways.
// Run from web/:
//   npx tsx packages/site/src/studies/sunPathWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "../wasm.ts";
import { pathFrame, pathFrameTs, decodePath, type CurvePairs, type PathFrame, type PathFrameInput, type Projection } from "./sunPath.ts";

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
const rand = prng(20261223);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);

const PROJECTIONS: Projection[] = ["stereographic", "equidistant", "orthographic"];

function samePoints(g: readonly { x: number; y: number }[], w: readonly { x: number; y: number }[], what: string): string | null {
  if (g.length !== w.length) return `${what} count ${g.length} against ${w.length}`;
  for (let i = 0; i < w.length; i++) {
    if (!Object.is(g[i]!.x, w[i]!.x) || !Object.is(g[i]!.y, w[i]!.y)) return `${what} point ${i}: ${g[i]!.x},${g[i]!.y} against ${w[i]!.x},${w[i]!.y}`;
  }
  compared += 2 * w.length;
  return null;
}

function same(g: PathFrame, w: PathFrame): string | null {
  if (g.curves.length !== w.curves.length) return `curve count ${g.curves.length} against ${w.curves.length}`;
  for (let i = 0; i < w.curves.length; i++) {
    const d = samePoints(g.curves[i]!, w.curves[i]!, `curve ${i}`);
    if (d) return d;
  }
  if ((g.wash === null) !== (w.wash === null)) return `wash ${g.wash === null ? "none" : "set"} against ${w.wash === null ? "none" : "set"}`;
  if (g.wash && w.wash) {
    const d = samePoints(g.wash, w.wash, "wash");
    if (d) return d;
  }
  if (g.rings.length !== w.rings.length) return `ring count ${g.rings.length} against ${w.rings.length}`;
  for (let i = 0; i < w.rings.length; i++) {
    const a = g.rings[i]!;
    const b = w.rings[i]!;
    if (!Object.is(a.altitude, b.altitude) || !Object.is(a.radius, b.radius)) return `ring ${i} differs`;
    const d = samePoints([a.label], [b.label], `ring ${i} label`);
    if (d) return d;
  }
  if (g.spokes.length !== w.spokes.length) return `spoke count ${g.spokes.length} against ${w.spokes.length}`;
  for (let i = 0; i < w.spokes.length; i++) {
    const a = g.spokes[i]!;
    const b = w.spokes[i]!;
    if (a.bearing !== b.bearing || a.major !== b.major || a.spoke !== b.spoke) return `spoke ${i} differs`;
    for (const [what, p, q] of [["end", a.end, b.end], ["tick start", a.tickStart, b.tickStart], ["tick end", a.tickEnd, b.tickEnd]] as const) {
      const d = samePoints([p], [q], `spoke ${i} ${what}`);
      if (d) return d;
    }
  }
  const dc = samePoints(g.compass, w.compass, "compass name");
  if (dc) return dc;
  if (g.degrees.length !== w.degrees.length) return `degree count ${g.degrees.length} against ${w.degrees.length}`;
  for (let i = 0; i < w.degrees.length; i++) {
    if (g.degrees[i]!.bearing !== w.degrees[i]!.bearing) return `degree ${i} bearing differs`;
    const d = samePoints([g.degrees[i]!.at], [w.degrees[i]!.at], `degree ${i}`);
    if (d) return d;
  }
  for (let i = 0; i < w.hours.length; i++) {
    const a = g.hours[i]!;
    const b = w.hours[i]!;
    if (!Object.is(a.altitude, b.altitude) || !Object.is(a.azimuth, b.azimuth)) return `hour ${i} differs`;
    const d = samePoints([a.anchor], [b.anchor], `hour ${i} anchor`);
    if (d) return d;
  }
  return samePoints([g.sun], [w.sun], "sun");
}

function randomCurve(): CurvePairs {
  const n = rand() < 0.1 ? 0 : Math.floor(between(1, 31));
  const dec = between(-25, 25);
  return Array.from({ length: n }, (_, i) => (rand() < 0.6 ? ([dec, i / 6] as const) : ([between(-25, 25), between(0, 24)] as const)));
}

for (let c = 0; c < 700; c++) {
  const latitude = c % 2 === 0 ? between(0, 70) : between(-70, 0);
  const hourLines = rand() < 0.6;
  const nBase = Math.floor(between(0, 6));
  const hourFirst = nBase;
  const nCurves = hourLines ? nBase + 17 + Math.floor(between(0, 4)) : nBase + Math.floor(between(0, 4));
  const sunOn = rand() < 0.5;
  const input: PathFrameInput = {
    projection: PROJECTIONS[Math.floor(rand() * 3)]!,
    radius: rand() < 0.1 ? between(20, 300) : between(40, 120),
    north: rand() < 0.3 ? 0 : between(-180, 180),
    latitude,
    minor: rand() < 0.3,
    hourLines,
    hourFirst,
    text: between(1, 4),
    small: between(0.5, 3),
    sun: sunOn ? { altitude: rand() < 0.2 ? between(-20, 0) : between(0, 90), azimuth: between(0, 360) } : null,
    curves: Array.from({ length: nCurves }, randomCurve),
  };
  const want = pathFrameTs(input);
  const flat: number[] = [{ stereographic: 0, equidistant: 1, orthographic: 2 }[input.projection], input.radius, input.north, latitude, input.minor ? 1 : 0, hourLines ? 1 : 0, hourFirst, input.text, input.small, sunOn ? 1 : 0, input.sun?.altitude ?? 0, input.sun?.azimuth ?? 0, nCurves];
  for (const pairs of input.curves) {
    flat.push(pairs.length);
    for (const [d, h] of pairs) flat.push(d, h);
  }
  let raw: unknown;
  try {
    raw = wasm.strict(4701, [Float64Array.from(flat)]);
  } catch (e) {
    handed++;
    console.log(`handed back: ${String(e)}`);
    continue;
  }
  const got = decodePath(raw as Float64Array, input);
  const diff = same(got, want);
  check(diff === null, `case ${c} (${input.projection}, lat ${latitude.toFixed(2)}, minor ${input.minor}, hour lines ${hourLines}, sun ${sunOn}): ${diff}`);
  check(same(pathFrame(input), want) === null, `case ${c}: the routed call answers the same`);
  // the fast lane (the same op, numbers in and out, strict): the same answer to the bit
  const rawFast = wasm.fast(4701, Float64Array.from(flat), true);
  if (rawFast === NO_WASM) check(false, `case ${c}: the fast lane answers`);
  else check(same(decodePath(rawFast, input), want) === null, `case ${c}: fast lane agrees`);
  cases++;
}

// a typical diagram, both ways, the best of several warm runs
{
  const year = (dec: number): CurvePairs => Array.from({ length: 145 }, (_, i) => [dec, i / 6] as const);
  const hourCurves: CurvePairs[] = Array.from({ length: 17 }, (_, i) => Array.from({ length: 13 }, (_k, k) => [-23.44 + (2 * 23.44 * k) / 12, 4 + i] as const));
  const hourMarks: CurvePairs[] = Array.from({ length: 17 }, (_, i) => [[23.44, 4 + i] as const]);
  const input: PathFrameInput = {
    projection: "stereographic",
    radius: 55,
    north: 0,
    latitude: 51.5,
    minor: false,
    hourLines: true,
    hourFirst: 5,
    text: 2,
    small: 1.4,
    sun: { altitude: 40, azimuth: 200 },
    curves: [year(23.44), year(-23.44), year(0), year(10), year(-10), ...hourCurves, ...hourMarks, year(3)],
  };
  const reps = 300;
  let tsBest = Infinity;
  let modBest = Infinity;
  for (let r = 0; r < 4; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) pathFrameTs(input);
    tsBest = Math.min(tsBest, (performance.now() - t0) / reps);
    const t1 = performance.now();
    for (let i = 0; i < reps; i++) pathFrame(input);
    modBest = Math.min(modBest, (performance.now() - t1) / reps);
  }
  console.log(`timing, a diagram of 40 curves (the year's paths, the hour lines and the sun): TypeScript ${tsBest.toFixed(4)} ms, module ${modBest.toFixed(4)} ms`);
}

check(compared >= 10000, `at least 10,000 values compared (${compared})`);
console.log(failures === 0 ? `all checks passed (${cases} cases, ${compared} values compared, ${handed} handed back)` : `${failures} FAILED`);
if (failures > 0) process.exit(1);
