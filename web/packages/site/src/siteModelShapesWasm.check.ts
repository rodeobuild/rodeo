// Checks site.wasm (the Rust in ../rust, module 0: site_model.rs, ops 1 to 4) against siteModelShapes.ts's TypeScript
// bodies (triangulateTs, surfaceOfTs, contourLinesTs and heightLookup's closure): the same values to the bit, on seeded
// made-up terrains (flat, sloped, spiky, with holes, collinear and duplicate points), surfaces cut to made-up borders
// (including self-crossing, tiny and huge rings), and the heights at places inside, on and off the surfaces. Then times
// the TypeScript against the module: a 10,000-point triangulation, and the surface's contours and heights. Run from web/:
//   npx tsx packages/site/src/siteModelShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure site.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  contourLines,
  contourLinesTs,
  flatPts2,
  flatPts3,
  heightLookup,
  heightsAt,
  surfaceOf,
  surfaceOfTs,
  triangulate,
  triangulateTs,
  type Pt3,
  type Surface,
} from "./siteModelShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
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

/** Two values the same to the bit (NaN and -0 included), arrays and objects with the same keys in the same order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Made-up points of one kind, n of them (or fewer, after holes and duplicates), in plan within about 1000 mm. */
function terrain(rand: () => number, kind: number, n: number): Pt3[] {
  const out: Pt3[] = [];
  const ox = (rand() - 0.5) * 2000;
  const oy = (rand() - 0.5) * 2000;
  for (let i = 0; i < n; i++) {
    const x = ox + rand() * 1000;
    const y = oy + rand() * 1000;
    let z = 0;
    if (kind === 0) z = rand() * 5;
    else if (kind === 1) z = 0.05 * x - 0.02 * y;
    else if (kind === 2) z = rand() < 0.1 ? rand() * 400 : rand();
    else if (kind === 3) {
      if (rand() < 0.3) continue;
      z = Math.sin(x / 90) * 3 + Math.cos(y / 70) * 2;
    } else if (kind === 4) {
      // collinear: every point on one line
      const t = rand();
      out.push([ox + t * 1000, oy + t * 500, t * 10]);
      continue;
    } else if (kind === 5) {
      // a grid, with each point repeated: duplicates and points exactly on one circle
      const g = Math.floor(Math.sqrt(n)) || 1;
      const gx = (i % g) * 50;
      const gy = Math.floor(i / g) * 50;
      out.push([gx, gy, (gx + gy) / 100]);
      if (rand() < 0.5) out.push([gx, gy, (gx + gy) / 100]);
      continue;
    } else z = Math.round(rand() * 6) / 2;
    out.push([x, y, z]);
  }
  return out;
}

/** A made-up ring: self-crossing, tiny, huge or a plain polygon over the terrain. */
function ring(rand: () => number, kind: number): Pt[] {
  const k = 3 + Math.floor(rand() * 7);
  const out: Pt[] = [];
  for (let i = 0; i < k; i++) {
    const a = (i / k) * Math.PI * 2 + rand() * 0.3;
    const r = kind === 1 ? 0.01 + rand() * 0.02 : kind === 2 ? 1e5 + rand() * 1e5 : 300 + rand() * 900;
    out.push({ x: r * Math.cos(a) + (rand() - 0.5) * 300, y: r * Math.sin(a) + (rand() - 0.5) * 300 });
  }
  if (kind === 3) {
    // a bow tie, which crosses itself
    out.reverse();
    out.push({ x: out[0].x + 800, y: out[0].y - 800 });
  }
  return out;
}

const HANDED: symbol = Symbol("handed");
/** A strict call's answer, or HANDED when the module hands its input to the TypeScript. */
function strictOr(op: number, input: unknown[]): unknown {
  try {
    return wasm.strict(op, input);
  } catch {
    return HANDED;
  }
}

for (let seed = 1; seed <= 240; seed++) {
  const rand = prng(seed * 7919);
  const kind = seed % 7;
  const n = 3 + Math.floor(rand() * 260);
  const pts = terrain(rand, kind, n);
  // triangulation, on the points as given
  const want = triangulateTs(pts);
  const got = strictOr(1, [flatPts3(pts)]);
  check(got !== HANDED && same(got, want), `triangulate seed ${seed} kind ${kind} n ${pts.length}`);
  cases++;
  if (want.length) nonEmpty++;

  // the surface, cut to a border on every third seed
  const border = seed % 3 === 0 ? ring(rand, seed % 4) : null;
  const wantSurf = surfaceOfTs(pts, border);
  const gotSurf = strictOr(2, [flatPts3(pts), border && border.length >= 3 ? flatPts2(border) : undefined]);
  check(gotSurf !== HANDED && same(gotSurf, wantSurf), `surfaceOf seed ${seed} kind ${kind} border ${border ? border.length : 0}`);
  cases++;
  if (wantSurf) nonEmpty++;
  if (!wantSurf) continue;

  // the contours at a few levels, one of them exactly a point's height
  const surface: Surface = wantSurf;
  const zs = surface.points.map((p) => p[2]);
  const lo = Math.min(...zs);
  const hi = Math.max(...zs);
  const levels = [lo + (hi - lo) * rand(), lo + (hi - lo) * 0.5, zs[0] ?? 0, lo - 1, hi + 1];
  for (const level of levels) {
    const wantLines = contourLinesTs(surface, level);
    const gotLines = strictOr(3, [flatPts3(surface.points), surface.triangles, level]);
    check(gotLines !== HANDED && same(gotLines, wantLines), `contourLines seed ${seed} level ${level}`);
    cases++;
    if (wantLines.length) nonEmpty++;
    // and the routed export gives the same
    check(same(contourLines(surface, level), wantLines), `contourLines export seed ${seed}`);
  }

  // heights at places on, inside and off the surface
  const at = heightLookup(surface);
  const q: Pt[] = [];
  for (let i = 0; i < 60; i++) {
    const p = surface.points[Math.floor(rand() * surface.points.length)];
    q.push({ x: p[0] + (rand() - 0.5) * 40, y: p[1] + (rand() - 0.5) * 40 });
  }
  q.push({ x: 1e9, y: 0 }, { x: -1e9, y: -1e9 });
  for (const p of surface.points.slice(0, 20)) q.push({ x: p[0], y: p[1] });
  const wantH = q.map((p) => at(p.x, p.y));
  const gotH = strictOr(4, [flatPts3(surface.points), surface.triangles, flatPts2(q)]);
  check(gotH !== HANDED && same(gotH, wantH), `heightsAt seed ${seed}`);
  check(same(heightsAt(surface, q), wantH), `heightsAt export seed ${seed}`);
  cases++;
  if (wantH.some((h) => h !== null)) nonEmpty++;
}

// the TypeScript hands these back: a point that is not finite (the module answers handed over, the export gives the TypeScript's)
{
  const bad: Pt3[] = [
    [0, 0, 1],
    [10, 0, Number.NaN],
    [0, 10, 2],
    [10, 10, 3],
  ];
  const viaWrapper = triangulate(bad);
  check(same(viaWrapper, triangulateTs(bad)), "triangulate hands a non-finite point back");
  check(strictOr(1, [flatPts3(bad)]) === HANDED, "triangulate's module hands a non-finite point to the TypeScript");
  const s = surfaceOf(bad, null);
  check(same(s, surfaceOfTs(bad, null)), "surfaceOf hands a non-finite point back");
  cases++;
}

// timings: a 10,000-point triangulation and the contours and heights of its surface
{
  const rand = prng(99);
  const pts = terrain(rand, 0, 10000);
  const time = (f: () => unknown): number => {
    let best = Number.POSITIVE_INFINITY;
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      f();
      best = Math.min(best, performance.now() - t0);
    }
    return best;
  };
  const tsTri = time(() => triangulateTs(pts));
  const modTri = time(() => wasm.strict(1, [flatPts3(pts)]));
  console.log(`timing triangulate 10,000 points: TS ${tsTri.toFixed(1)} ms, module ${modTri.toFixed(1)} ms`);
  const surface = surfaceOfTs(pts, null) as Surface;
  const tsCon = time(() => contourLinesTs(surface, 2));
  const modCon = time(() => wasm.strict(3, [flatPts3(surface.points), surface.triangles, 2]));
  console.log(`timing contourLines: TS ${tsCon.toFixed(2)} ms, module ${modCon.toFixed(2)} ms`);
  const at = heightLookup(surface);
  const q: Pt[] = Array.from({ length: 20000 }, () => ({ x: rand() * 1000 - 500, y: rand() * 1000 - 500 }));
  const tsH = time(() => q.map((p) => at(p.x, p.y)));
  const modH = time(() => wasm.strict(4, [flatPts3(surface.points), surface.triangles, flatPts2(q)]));
  console.log(`timing heights of 20,000 places: TS ${tsH.toFixed(2)} ms, module ${modH.toFixed(2)} ms`);
}

console.log(`siteModelShapes: ${cases} cases, ${nonEmpty} non-empty`);
if (failures) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("siteModelShapes wasm ok");
