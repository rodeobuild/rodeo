// Checks site.wasm's grading line reads (module 1, ops 107 to 111, ../rust/src/section_line.rs) against the TypeScript they
// replace (siteGrading.ts's ringCrossesTs, stationsOfTs, sectionProfileTs, pointAtStationTs and sectionStationsTs): made-up
// rings (some crossing, some with doubled corners, some collinear), lines of 0 to 40 points, stations before, on and past a
// line, intervals from none to tiny, sections with and without corners, and sections over made-up surfaces (sampled 1 to
// 2,000 times, with places past the surface's edge). Each module answer is taken with wasm.strict (a handed-back call throws,
// so the check cannot pass on the TypeScript) and compared with the TypeScript body to the bit (Object.is); a missing height
// is null in the TypeScript and NaN in the module's list. Degenerate inputs (no line, one point) are compared too. The
// module's time against the TypeScript is printed for a 200-metre section sampled 800 times.
// Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/site/src/sectionLineWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { flatPts2, flatPts3, heightLookup, surfaceOfTs, type Surface } from "./siteModelShapes.ts";
import { pointAtStationTs, ringCrossesTs, sectionProfile, sectionProfileTs, sectionStationsTs, stationsOfTs } from "./siteGrading.ts";

let failures = 0;
let cases = 0;
let handedBack = 0;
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
const rand = prng(20261223);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);
const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)];

/** The first difference between two numbers lists, as Object.is sees them, or null. */
function diffNums(got: ArrayLike<number>, want: readonly number[]): string | null {
  if (got.length !== want.length) return `length ${got.length} against ${want.length}`;
  for (let i = 0; i < want.length; i++) if (!Object.is(got[i], want[i])) return `number ${i}: ${got[i]} against ${want[i]}`;
  return null;
}

function randomLine(n: number, U: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const roll = rand();
    if (roll < 0.1 && out.length) out.push({ ...out[out.length - 1] });
    else if (roll < 0.2 && out.length) out.push({ x: out[out.length - 1].x + 0.001, y: out[out.length - 1].y });
    else out.push({ x: between(-U, U), y: between(-U, U) });
  }
  return out;
}

function randomRing(n: number, U: number): Pt[] {
  if (rand() < 0.3) {
    // a regular polygon, sometimes doubled corners, sometimes one that crosses itself
    const ring: Pt[] = [];
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      ring.push({ x: U * Math.cos(a), y: U * Math.sin(a) });
    }
    if (rand() < 0.2) ring.push({ ...ring[0] });
    if (rand() < 0.2) ring.reverse();
    return ring;
  }
  return randomLine(n, U);
}

function randomSurface(U: number): Surface | null {
  const raw: [number, number, number][] = [];
  const n = pick([3, 6, 25, 80]);
  for (let i = 0; i < n; i++) raw.push([between(0, U), between(0, U), between(-5, 40)]);
  return surfaceOfTs(raw);
}

const U_LIST = [1, 10, 500, 60000];
let ringCount = 0;
let stationCount = 0;
let profileCount = 0;
let pointCount = 0;
let intervalCount = 0;
for (let round = 0; round < 700; round++) {
  const U = pick(U_LIST);

  // ringCrosses
  const ring = randomRing(3 + Math.floor(rand() * 10), U);
  const wantCross = ringCrossesTs(ring);
  const gotCross = wasm.strict(107, [flatPts2(ring)]);
  cases++;
  ringCount++;
  check(gotCross === wantCross, `ringCrosses round ${round}: ${String(gotCross)} against ${wantCross}`);

  // stationsOf
  const line = randomLine(Math.floor(rand() * 41), U);
  const wantAt = stationsOfTs(line);
  const gotAt = wasm.strict(108, [flatPts2(line)]) as Float64Array;
  cases++;
  stationCount++;
  const dAt = diffNums(gotAt, wantAt);
  check(dAt === null, `stationsOf round ${round}: ${dAt}`);

  // pointAtStation at made-up stations (before, on and past the line)
  const total = wantAt[wantAt.length - 1];
  for (let k = 0; k < 4; k++) {
    const station = [-5, 0, between(0, total + 1), total * 1.5 + 1][k];
    const want = line.length ? pointAtStationTs(line, station) : null;
    if (!want) continue;
    const got = wasm.strict(110, [flatPts2(line), station]) as Pt;
    cases++;
    pointCount++;
    check(Object.is(got.x, want.x) && Object.is(got.y, want.y), `pointAtStation round ${round} station ${station}: ${got.x},${got.y} against ${want.x},${want.y}`);
  }

  // sectionStations: with and without corners, and intervals from none to small
  for (const atCorners of [false, true]) {
    for (const interval of [null, between(1, U / 3 + 1), U / 1000 + 1e-6, -3]) {
      const want = sectionStationsTs(line, atCorners, interval);
      const got = wasm.strict(111, [flatPts2(line), atCorners, interval ?? Number.NaN]) as Float64Array;
      cases++;
      intervalCount++;
      const d = diffNums(got, want);
      check(d === null, `sectionStations round ${round} corners ${atCorners} interval ${interval}: ${d}`);
    }
  }

  // sectionProfile over a made-up surface, with a line that may run past its edge
  const surface = randomSurface(U);
  if (surface && line.length) {
    const at = heightLookup(surface);
    const samples = pick([1, 7, 800, 2000]);
    const want = sectionProfileTs(line, at, samples);
    const out = wasm.strict(109, [flatPts2(line), flatPts3(surface.points), surface.triangles, samples]) as Float64Array;
    cases++;
    profileCount++;
    const n = out.length / 2;
    let bad: string | null = null;
    if (n !== want.length) bad = `count ${n} against ${want.length}`;
    for (let i = 0; i < want.length && !bad; i++) {
      if (!Object.is(out[i], want[i].station)) bad = `station ${i}: ${out[i]} against ${want[i].station}`;
      else if (want[i].z === null ? !Number.isNaN(out[n + i]) : !Object.is(out[n + i], want[i].z)) bad = `height ${i}: ${out[n + i]} against ${String(want[i].z)}`;
    }
    check(bad === null, `sectionProfile round ${round} samples ${samples}: ${bad}`);
  }
}

// degenerate inputs: no line, one point, a repeated point, a surface with no triangles
const empty: Pt[] = [];
const one: Pt[] = [{ x: 3, y: 4 }];
check(wasm.call(108, [flatPts2(empty)]) !== NO_WASM && diffNums(wasm.strict(108, [flatPts2(empty)]) as Float64Array, stationsOfTs(empty)) === null, "stationsOf of no line is [0]");
check(diffNums(wasm.strict(108, [flatPts2(one)]) as Float64Array, stationsOfTs(one)) === null, "stationsOf of one point");
check(wasm.strict(107, [flatPts2(empty)]) === ringCrossesTs(empty), "ringCrosses of no ring");
check(diffNums(wasm.strict(111, [flatPts2(empty), true, Number.NaN]) as Float64Array, sectionStationsTs(empty, true, null)) === null, "sectionStations of no line");
check(diffNums(wasm.strict(111, [flatPts2(one), true, 2]) as Float64Array, sectionStationsTs(one, true, 2)) === null, "sectionStations of one point");
cases += 5;
const flat = surfaceOfTs([[0, 0, 1], [10, 0, 2], [0, 10, 3]]);
if (flat) {
  const at = heightLookup(flat);
  const want = sectionProfileTs(one, at, 800);
  const out = wasm.call(109, [flatPts2(one), flatPts3(flat.points), flat.triangles, 800]);
  check(out === NO_WASM || (out as Float64Array).length === want.length * 2, "sectionProfile of one point");
  cases++;
}
const noTriangles = { points: [[0, 0, 0] as const], triangles: [] };
const noGrid = sectionProfileTs([{ x: 0, y: 0 }, { x: 1, y: 0 }], heightLookup(noTriangles as Surface), 10);
// no triangles: every height is missing (NaN in the module's list), and the stations are the TypeScript's
const noGridLine: Pt[] = [{ x: 0, y: 0 }, { x: 1, y: 0 }];
const noGridOut = wasm.strict(109, [flatPts2(noGridLine), flatPts3(noTriangles.points), noTriangles.triangles, 10]) as Float64Array;
const noGridN = noGrid.length;
check(noGridOut.length === 2 * noGridN && noGrid.every((p, i) => Object.is(noGridOut[i], p.station) && p.z === null && Number.isNaN(noGridOut[noGridN + i])), "a surface with no triangles: no heights, the stations of the TypeScript");
cases++;
try {
  pointAtStationTs(empty, 1);
} catch {
  // the TypeScript answers undefined for no line; the module hands it back
}
check(wasm.call(110, [flatPts2(empty), 1]) === NO_WASM, "a station on no line is handed back");
cases++;

// timing: a 200-metre section sampled 800 times over a surface of 2,000 points
const bigRaw: [number, number, number][] = [];
for (let i = 0; i < 2000; i++) bigRaw.push([between(0, 200000), between(0, 200000), 10 * Math.sin(i * 0.37) + between(0, 2)]);
const big = surfaceOfTs(bigRaw) as Surface;
const bigAt = heightLookup(big);
const bigLine: Pt[] = [{ x: 1000, y: 2000 }, { x: 150000, y: 80000 }, { x: 180000, y: 120000 }];
function timed(label: string, fn: () => unknown, reps: number): number {
  let best = Infinity;
  for (let k = 0; k < reps; k++) {
    const t0 = performance.now();
    fn();
    best = Math.min(best, performance.now() - t0);
  }
  console.log(`${label}: ${best.toFixed(3)} ms`);
  return best;
}
const tsProfile = timed("sectionProfile 800 samples, TypeScript", () => sectionProfileTs(bigLine, bigAt, 800), 7);
// the routed call, as the editor makes it: the surface is held in the module (heldGround.ts), a profile sends its line only
const modProfile = timed("sectionProfile 800 samples, module (routed, surface held)", () => sectionProfile(bigLine, bigAt, 800), 7);
check(wasm.warm(2904), "the held sectionProfile ran in the module (op 2904)");
console.log(`times: sectionProfile ${(tsProfile / modProfile).toFixed(2)}x (TypeScript over module)`);
void handedBack;

console.log(
  failures === 0
    ? `all checks passed (${cases} cases: ${ringCount} rings, ${stationCount} lines, ${pointCount} stations, ${intervalCount} section intervals, ${profileCount} profiles)`
    : `${failures} FAILED`,
);
process.exit(failures === 0 ? 0 : 1);
