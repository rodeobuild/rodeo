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
  bboxOfPoints,
  bboxOfPointsTs,
  segmentTouchesBBox,
  segmentTouchesBBoxTs,
  ellipsePoints,
  ellipsePointsTs,
  duplicateOffsets,
  duplicateOffsetsTs,
  distributeOffsets,
  distributeOffsetsTs,
  filletLines,
  filletLinesTs,
  type LineSeg,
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

// ---- geom.ts's loops (ops 107 to 112): bboxOfPoints, segmentTouchesBBox, ellipsePoints, duplicateOffsets,
// distributeOffsets and filletLines, on the seeded shapes above, with boxes, segments, ellipse steps and offset counts.
// Strict calls only where the module can answer (a NaN count hands over to the TypeScript, so it is checked through
// the wrapper alone).
const flatOf = (pts: readonly Pt[]): number[] => pts.flatMap((p) => [p.x, p.y]);
const boxArr = (b: { x0: number; y0: number; x1: number; y1: number } | null): number[] | null =>
  b === null ? null : [b.x0, b.y0, b.x1, b.y1];
for (const { pts } of shapes) {
  compare(`module bboxOfPoints ${pts.length}`, wasm.strict(107, [flat(pts)]), boxArr(bboxOfPointsTs(pts)));
  compare(`bboxOfPoints wrapper ${pts.length}`, bboxOfPoints(pts), bboxOfPointsTs(pts));
  if (pts.length > 0 && pts.length <= 32) {
    // the fast lane (op 107 by fastInto, strict): four numbers out, or none for no points
    const out = new Float64Array(4);
    const k = wasm.fastInto(107, flat(pts), out, true);
    compare(`fast bboxOfPoints ${pts.length}`, k === 4 ? [out[0], out[1], out[2], out[3]] : null, boxArr(bboxOfPointsTs(pts)));
  }
}
const segs: { a: Pt; b: Pt }[] = [];
for (let i = 0; i < 240; i++) {
  const { pts } = shapes[i % shapes.length]!;
  const a = pts[0] ?? { x: 0, y: 0 };
  const b = pts[pts.length - 1] ?? { x: 1, y: 1 };
  segs.push({ a: { x: a.x + (rnd() - 0.5) * 4, y: a.y }, b: { x: b.x, y: b.y + (rnd() - 0.5) * 4 } });
}
for (const [si, { a, b }] of segs.entries()) {
  const box = {
    x0: Math.min(a.x, b.x) - rnd() * 6 + (si % 5 === 0 ? 3 : 0),
    y0: Math.min(a.y, b.y) - rnd() * 6,
    x1: Math.max(a.x, b.x) + rnd() * 6,
    y1: Math.max(a.y, b.y) + rnd() * 6 - (si % 7 === 0 ? 9 : 0),
  };
  compare(`module segmentTouchesBBox ${si}`, wasm.strict(108, [[a.x, a.y], [b.x, b.y], [box.x0, box.y0, box.x1, box.y1]]), segmentTouchesBBoxTs(a, b, box));
  compare(`segmentTouchesBBox wrapper ${si}`, segmentTouchesBBox(a, b, box), segmentTouchesBBoxTs(a, b, box));
}
const steps = [0, 1, 2, 3, 7, 16, 40, 2.5];
const sweeps = [360, -360, 90, -270, 1e-3, 720, -45, 180, 0];
for (let i = 0; i < 160; i++) {
  const c = { x: (rnd() * 2 - 1) * 50, y: (rnd() * 2 - 1) * 50 };
  const rx = 0.5 + rnd() * 20;
  const ry = i % 3 === 0 ? rx : 0.5 + rnd() * 9;
  const start = (rnd() * 2 - 1) * 720;
  const sweep = sweeps[i % sweeps.length]!;
  const n = steps[i % steps.length]!;
  const want = ellipsePointsTs(c, rx, ry, start, sweep, n);
  compare(`module ellipsePoints ${i}`, wasm.strict(109, [[c.x, c.y], rx, ry, start, sweep, n]), flatOf(want));
  compare(`ellipsePoints wrapper ${i}`, ellipsePoints(c, rx, ry, start, sweep, n), want);
}
for (const [i, n] of [0, 1, 2, 3, 5, 12, 2.5, -1, 0.5].entries()) {
  for (const [dx, dy] of [[1.5, -2], [0, 0], [1e9, 3e-9], [-0, 7]]) {
    compare(`module duplicateOffsets ${i}`, wasm.strict(110, [dx, dy, n]), flatOf(duplicateOffsetsTs(dx, dy, n)));
    compare(`module distributeOffsets ${i}`, wasm.strict(111, [dx, dy, n]), flatOf(distributeOffsetsTs(dx, dy, n)));
    compare(`duplicateOffsets wrapper ${i}`, duplicateOffsets(dx, dy, n), duplicateOffsetsTs(dx, dy, n));
    compare(`distributeOffsets wrapper ${i}`, distributeOffsets(dx, dy, n), distributeOffsetsTs(dx, dy, n));
  }
}
// a count that is not finite hands over to the TypeScript: the wrapper gives the TypeScript's answer
compare("duplicateOffsets NaN count", duplicateOffsets(1, 1, NaN), duplicateOffsetsTs(1, 1, NaN));
// an infinite count throws in the TypeScript (Array.from); the wrapper throws the same error
{
  let want = "";
  let got = "";
  try {
    distributeOffsetsTs(1, 1, Infinity);
  } catch (e) {
    want = (e as Error).name;
  }
  try {
    distributeOffsets(1, 1, Infinity);
  } catch (e) {
    got = (e as Error).name;
  }
  compare("distributeOffsets infinite count throws", got, want);
  check(want === "RangeError", "the TypeScript throws a RangeError for an infinite count");
}

// lines for fillets: crossings, parallels, touching ends, shared corners and zero-length lines
const lines: LineSeg[] = [];
for (let i = 0; i < 90; i++) {
  const a = { x: Math.round((rnd() * 2 - 1) * 8) / 2, y: Math.round((rnd() * 2 - 1) * 8) / 2 };
  const b = i % 9 === 0 ? { ...a } : i % 5 === 0 && lines.length ? { ...lines[lines.length - 1]!.b } : { x: (rnd() * 2 - 1) * 10, y: (rnd() * 2 - 1) * 10 };
  const huge = i % 4 === 3;
  lines.push({ a: huge ? { x: a.x * 1e9, y: a.y * 1e9 } : a, b });
}
const fRadii = [0.5, 3, 0, -1, 1e9, 1e-9, 2.25];
for (let i = 0; i < 2000; i++) {
  const l1 = lines[Math.floor(rnd() * lines.length)]!;
  const l2 = lines[Math.floor(rnd() * lines.length)]!;
  const click1 = { x: (rnd() * 2 - 1) * 10, y: (rnd() * 2 - 1) * 10 };
  const click2 = { x: (rnd() * 2 - 1) * 10, y: (rnd() * 2 - 1) * 10 };
  const radius = i % 17 === 0 ? NaN : fRadii[i % fRadii.length]!;
  const want = filletLinesTs(l1, click1, l2, click2, radius);
  const raw = want === null ? null : [want.centre.x, want.centre.y, want.radius, want.startAngle, want.sweepAngle, want.line1.a.x, want.line1.a.y, want.line1.b.x, want.line1.b.y, want.line2.a.x, want.line2.a.y, want.line2.b.x, want.line2.b.y];
  compare(`module filletLines ${i}`, wasm.strict(112, [[l1.a.x, l1.a.y, l1.b.x, l1.b.y], [click1.x, click1.y], [l2.a.x, l2.a.y, l2.b.x, l2.b.y], [click2.x, click2.y], radius]), raw);
  compare(`filletLines wrapper ${i}`, filletLines(l1, click1, l2, click2, radius), want);
}

// timings for the loops, 10,000 points and 2,000 ellipse steps
const bigTime = (f: () => unknown): number => {
  const t0 = performance.now();
  for (let i = 0; i < 200; i++) f();
  return (performance.now() - t0) / 200;
};
const bigLoop: Pt[] = Array.from({ length: 10000 }, (_, i) => ({ x: Math.sin(i) * 100, y: Math.cos(i * 0.7) * 100 }));
const bbTs = bigTime(() => bboxOfPointsTs(bigLoop));
const bbW = bigTime(() => bboxOfPoints(bigLoop));
const elTs = bigTime(() => ellipsePointsTs({ x: 0, y: 0 }, 5, 3, 0, 300, 2000));
const elW = bigTime(() => ellipsePoints({ x: 0, y: 0 }, 5, 3, 0, 300, 2000));
console.log(`timing, loops, mean of 200 warm runs (ms): bboxOfPoints 10,000 TS ${bbTs.toFixed(4)}, module ${bbW.toFixed(4)}; ellipsePoints 2,000 steps TS ${elTs.toFixed(4)}, module ${elW.toFixed(4)}`);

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
