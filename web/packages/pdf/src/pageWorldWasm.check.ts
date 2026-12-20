// Checks pdf.wasm's operation 164 (rust/src/page.rs, placeTidy: every path job of a page mapped to world units and
// tidied in one call) against placeTidyTs, to the bit. Run from web/:
//   npx tsx packages/pdf/src/pageWorldWasm.check.ts </dev/null
// 1,500 made-up pages under the three maps (underlay frames, rotated and scaled, mirrored, with millimetre and tiny or
// huge scales; `ox + x * k`; `x * k`): empty subpaths, duplicate points, closing points that repeat the first, points
// a hair apart, NaN, infinities, -0, tiny and huge values. Every answer must equal the TypeScript's, and strict mode
// must never hand a call over (the inputs are always well formed). Then the timing of a 1,000,000-point page.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx/types";
import { HandedToTypeScript } from "@rodeo.build/format";
import { pageMapWorld, placeTidy, placeTidyArgs, placeTidyTs, unpackPlaced, type PageMap, type PathJob } from "./pageWorld.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../pdf.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `pdf.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

type Rng = () => number;
function rng32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T,>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;

/** A made-up page coordinate: mostly ordinary, sometimes tiny, huge, NaN, infinite or -0. */
function coord(rng: Rng): number {
  const r = rng();
  if (r < 0.01) return NaN;
  if (r < 0.015) return rng() < 0.5 ? Infinity : -Infinity;
  if (r < 0.04) return -0;
  if (r < 0.1) return (rng() - 0.5) * 1e-12;
  if (r < 0.15) return (rng() - 0.5) * 1e200;
  return (rng() - 0.5) * 2000;
}

/** Jobs of a made-up page: empty subpaths, repeats, closing points, points a hair apart. */
function randomJobs(rng: Rng): PathJob[] {
  const jobs: PathJob[] = [];
  const n = Math.floor(rng() * 12);
  for (let j = 0; j < n; j++) {
    const count = rng() < 0.1 ? 0 : Math.floor(rng() * 40);
    const pts: Pt[] = [];
    for (let i = 0; i < count; i++) {
      if (i > 0 && rng() < 0.2) {
        pts.push({ x: pts[i - 1]!.x, y: pts[i - 1]!.y });
        continue;
      }
      pts.push({ x: coord(rng), y: coord(rng) });
    }
    const closed = rng() < 0.5;
    if (closed && pts.length > 2 && rng() < 0.5) pts.push({ x: pts[0]!.x, y: pts[0]!.y });
    if (pts.length > 0 && rng() < 0.2) pts.push({ x: pts[0]!.x + 1e-10, y: pts[0]!.y - 1e-10 });
    jobs.push({ points: pts, closed });
  }
  return jobs;
}

/** A made-up map of any of the three kinds. */
function randomMap(rng: Rng): PageMap {
  const r = rng();
  if (r < 0.5) {
    const a = rng() * Math.PI * 2;
    const s = pick(rng, [1, 0.5, 2, 1e-6, 1e6, 0.7071067811865476]);
    const mirror = rng() < 0.2 ? -1 : 1;
    return {
      kind: "frame",
      frame: {
        origin: { x: (rng() - 0.5) * 1000, y: (rng() - 0.5) * 1000 },
        ex: { x: s * Math.cos(a), y: s * Math.sin(a) },
        ey: { x: -mirror * s * Math.sin(a), y: mirror * s * Math.cos(a) },
      },
      mm: pick(rng, [1, 25.4, 1 / 72, 0.001, 1e-9, 1e9]),
    };
  }
  if (r < 0.8) {
    return { kind: "offset", ox: (rng() - 0.5) * 500, oy: (rng() - 0.5) * 500, k: pick(rng, [0.3527777777777778, 1, 0, -1, 2.5e-9, 1e12, NaN]) };
  }
  return { kind: "scale", k: pick(rng, [0.3527777777777778, 1, 0, -1, 1e-300, 1e300]) };
}

let handed = 0;
let points = 0;
/** The first difference between two answers, or null when they are the same to the bit. */
function firstDiff(a: Pt[][], b: Pt[][]): string | null {
  if (a.length !== b.length) return `${a.length} jobs against ${b.length}`;
  for (let j = 0; j < a.length; j++) {
    if (a[j]!.length !== b[j]!.length) return `job ${j}: ${a[j]!.length} points against ${b[j]!.length}`;
    for (let k = 0; k < a[j]!.length; k++) {
      const p = a[j]![k]!;
      const q = b[j]![k]!;
      if (!Object.is(p.x, q.x) || !Object.is(p.y, q.y)) return `job ${j} point ${k}: (${p.x}, ${p.y}) against (${q.x}, ${q.y})`;
    }
  }
  return null;
}

{
  const rng = rng32(0x164a);
  let bad: string | null = null;
  let cases = 0;
  for (let c = 0; c < 1500 && !bad; c++) {
    const jobs = randomJobs(rng);
    const map = randomMap(rng);
    const expected = placeTidyTs(jobs, pageMapWorld(map));
    for (const j of jobs) points += j.points.length;
    let got: Pt[][];
    try {
      got = unpackPlaced(wasm.strict(164, placeTidyArgs(jobs, map)));
    } catch (e) {
      if (e instanceof HandedToTypeScript) {
        handed++;
        continue;
      }
      throw e;
    }
    const diff = firstDiff(got, expected);
    if (diff) bad = `case ${c}: ${diff}`;
    // placeTidy as the editor calls it (the module in use) must give the same
    if (!bad && c % 10 === 0) {
      const via = placeTidy(jobs, map);
      const d2 = firstDiff(via, expected);
      if (d2) bad = `case ${c} via placeTidy: ${d2}`;
    }
    cases++;
  }
  check(bad === null, `${cases} made-up pages through operation 164, the same points to the bit${bad ? `: ${bad}` : ""}`);
  check(handed === 0, `strict mode never handed a well-formed page to the TypeScript (${handed} handed)`);
  check(points > 0, `${points.toLocaleString("en")} points compared`);
}

// A malformed input is handed to the TypeScript, not answered (strict mode throws for it).
{
  let threw = false;
  try {
    wasm.strict(164, [new Float64Array([1, 2, 3]), [1], [0], [2, 1]]);
  } catch (e) {
    threw = e instanceof HandedToTypeScript;
  }
  check(threw, "an odd number of coordinates is handed to the TypeScript");
}

// Timing: a page of 1,000 subpaths of 1,000 points (1,000,000 points) under an underlay frame.
{
  const rng = rng32(0x7a11);
  const jobs: PathJob[] = [];
  for (let j = 0; j < 1000; j++) {
    const pts: Pt[] = [];
    for (let i = 0; i < 1000; i++) pts.push({ x: rng() * 600, y: rng() * 800 });
    jobs.push({ points: pts, closed: j % 2 === 0 });
  }
  const map: PageMap = { kind: "frame", frame: { origin: { x: 10, y: 20 }, ex: { x: 0.7071067811865476, y: 0.7071067811865476 }, ey: { x: -0.7071067811865476, y: 0.7071067811865476 } }, mm: 0.3527777777777778 };
  const time = (f: () => unknown): number => {
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  const expected = placeTidyTs(jobs, pageMapWorld(map));
  const tsRuns = [0, 1, 2].map(() => time(() => placeTidyTs(jobs, pageMapWorld(map))));
  const first = time(() => placeTidy(jobs, map));
  const modRuns = [0, 1, 2].map(() => time(() => placeTidy(jobs, map)));
  const same = firstDiff(placeTidy(jobs, map), expected) === null;
  check(same, "the 1,000,000-point page gives the same points");
  console.log(`timing, 1,000,000 points (ms): TypeScript best ${Math.min(...tsRuns).toFixed(1)} (runs ${tsRuns.map((x) => x.toFixed(1)).join(", ")}); module first call ${first.toFixed(1)}, best ${Math.min(...modRuns).toFixed(1)} (runs ${modRuns.map((x) => x.toFixed(1)).join(", ")})`);
}

console.log(failures === 0 ? "all page placing checks passed" : `${failures} failures`);
process.exit(failures === 0 ? 0 : 1);
