// Checks geom.wasm (the Rust in ../rust, module 1: geom.rs) against geom.ts's TypeScript bodies (distToPolylineTs,
// pointInPolygonTs, signedAreaTs, nearestSegmentTs, offsetSideTs, offsetPolylineTs): the same values to the bit, on
// seeded made-up polylines (closed and open, self-crossing, repeated points, arcs, and 0, 1 and 2 points), with points
// on and off the lines, and offsets of 0, ±0.5, ±3, 1e-12, 7.25, NaN and Infinity. Then times the TypeScript against the
// module on 10,000-point polylines. Run from web/:
//   npx tsx packages/geom/src/geomWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  distToPolyline,
  distToPolylineTs,
  nearestSegment,
  nearestSegmentTs,
  offsetPolyline,
  offsetPolylineTs,
  offsetSide,
  offsetSideTs,
  pointInPolygon,
  pointInPolygonTs,
  signedArea,
  signedAreaTs,
} from "./geom.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** Two values the same to the bit (NaN and -0 included), objects with the same keys in the same order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function compare(what: string, got: unknown, want: unknown): void {
  cases++;
  const ok = same(got, want);
  check(ok, `${what}: ${JSON.stringify(got)} vs ${JSON.stringify(want)}`);
  if (ok && (Array.isArray(want) ? want.length > 0 : want !== null && want !== false)) nonEmpty++;
}

/** A polyline of kind k: grid points (repeats and collinear runs), free points, a self-crossing walk, or an arc. */
function polyline(rnd: () => number, kind: number, n: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    if (kind === 0) out.push({ x: Math.round((rnd() * 2 - 1) * 8) / 2, y: Math.round((rnd() * 2 - 1) * 8) / 2 });
    else if (kind === 1) out.push({ x: (rnd() * 2 - 1) * 10, y: (rnd() * 2 - 1) * 10 });
    else if (kind === 2) out.push({ x: Math.sin(i * 1.7) * 6 + (rnd() - 0.5), y: Math.cos(i * 2.3) * 4 + (rnd() - 0.5) });
    else {
      const t = (i / Math.max(1, n - 1)) * Math.PI * 1.5;
      out.push({ x: Math.round(Math.cos(t) * 5 * 4) / 4, y: Math.round(Math.sin(t) * 5 * 4) / 4 });
    }
  }
  if (kind === 0 && n > 2 && rnd() < 0.5) out.push({ ...out[0]! });
  return out;
}

const rnd = prng(20261219);
const offsets = [0, 0.5, -0.5, 3, -3, 1e-12, 7.25, NaN, Infinity];
const shapes: { pts: Pt[]; closed: boolean }[] = [];
for (let k = 0; k < 4; k++) {
  for (let n = 0; n <= 14; n++) {
    for (const closed of [false, true]) {
      shapes.push({ pts: polyline(rnd, (k + n) % 4, n), closed });
    }
  }
}
for (let k = 0; k < 60; k++) shapes.push({ pts: polyline(rnd, k % 4, 3 + Math.floor(rnd() * 20)), closed: k % 2 === 0 });

const queries: Pt[] = [];
for (let i = 0; i < 24; i++) queries.push({ x: Math.round((rnd() * 2 - 1) * 12) / 2, y: (rnd() * 2 - 1) * 12 });
queries.push({ x: 0, y: 0 }, { x: 1e6, y: -1e6 }, { x: NaN, y: 0 });

for (const [si, { pts, closed }] of shapes.entries()) {
  for (const [qi, p] of queries.entries()) {
    if ((si + qi) % 3 !== 0) continue;
    compare(`distToPolyline shape ${si} query ${qi}`, distToPolyline(p, pts, closed), distToPolylineTs(p, pts, closed));
    compare(`pointInPolygon shape ${si} query ${qi}`, pointInPolygon(p, pts), pointInPolygonTs(p, pts));
    compare(`nearestSegment shape ${si} query ${qi}`, nearestSegment(p, pts, closed), nearestSegmentTs(p, pts, closed));
    compare(`offsetSide shape ${si} query ${qi}`, offsetSide(p, pts, closed), offsetSideTs(p, pts, closed));
  }
  compare(`signedArea shape ${si}`, signedArea(pts), signedAreaTs(pts));
  for (const d of offsets) {
    compare(`offsetPolyline shape ${si}, d ${d}`, offsetPolyline(pts, closed, d), offsetPolylineTs(pts, closed, d));
  }
}

// the module's own operations, strict (a module that fails is not hidden by its TypeScript)
const flat = (pts: Pt[]) => Float64Array.from(pts.flatMap((p) => [p.x, p.y]));
for (const { pts, closed } of shapes.slice(0, 40)) {
  const direct = wasm.strict(101, [[1.5, -2], flat(pts), closed]);
  compare("module distToPolyline", direct, distToPolylineTs({ x: 1.5, y: -2 }, pts, closed));
  compare("module signedArea", wasm.strict(103, [flat(pts)]), signedAreaTs(pts));
  const want = offsetPolylineTs(pts, closed, 0.5);
  compare("module offsetPolyline", wasm.strict(106, [flat(pts), closed, 0.5]), want === null ? null : want.flatMap((p) => [p.x, p.y]));
}

// ---- timings: 10,000-point polylines, TypeScript against the module
const big: Pt[] = [];
const brng = prng(77);
let walk = { x: 0, y: 0 };
for (let i = 0; i < 10000; i++) {
  walk = { x: walk.x + (brng() - 0.5) * 2, y: walk.y + (brng() - 0.5) * 2 };
  big.push(walk);
}
const closedBig = [...big, big[0]!];
const q = { x: 3.25, y: -7.5 };
const time = (f: () => unknown): number => {
  const t0 = performance.now();
  for (let i = 0; i < 200; i++) f();
  return (performance.now() - t0) / 200;
};
const tsDist = time(() => distToPolylineTs(q, big, false));
const wDist = time(() => distToPolyline(q, big, false));
const tsIn = time(() => pointInPolygonTs(q, closedBig));
const wIn = time(() => pointInPolygon(q, closedBig));
const tsOff = time(() => offsetPolylineTs(big, false, 0.75));
const wOff = time(() => offsetPolyline(big, false, 0.75));
check(same(offsetPolyline(big, false, 0.75), offsetPolylineTs(big, false, 0.75)), "the 10,000-point offset is the same");
console.log(`timing, 10,000 points, mean of 200 warm runs (ms): distToPolyline TS ${tsDist.toFixed(3)}, module ${wDist.toFixed(3)}; pointInPolygon TS ${tsIn.toFixed(3)}, module ${wIn.toFixed(3)}; offsetPolyline TS ${tsOff.toFixed(3)}, module ${wOff.toFixed(3)}`);

console.log(`${cases} cases compared, ${nonEmpty} non-empty`);
console.log(failures ? `${failures} failed` : "geomWasm.check: all checks passed");
if (failures) process.exit(1);
