// Checks geom.wasm's hatch lines (../rust/src/hatch_lines.rs: module 80, visible op 8000 and clipped op 8001; module 81,
// tile cells op 8100) against hatchLines.ts's TypeScript bodies, element for element with Object.is. Seeded made-up
// inputs: hatch families over boxes (normal, tiny, huge, empty boxes; periods and spacings from zero to huge; dashes 0,
// a fraction, 1, over 1, negative and NaN; angles 0, 45, 90 and odd), outlines (rectangles, star and notched
// polygons standing in for holes, circles of 180 points as the Hatch tool draws ellipses, tiny and huge ones, a
// two-point loop), and tile repeats (axis and slanted, tiny and big, frames with rotation, scale and mirror). The
// caps are hit on purpose: MAX_HATCH_SEGMENTS, MAX_TILE_CELLS, the Hatch tool's max, and the step bound
// (MAX_CLIP_STEPS, a period too small to draw). Every module answer is taken with wasm.strict (no fallback). Then
// times a redraw's worth (500 hatched objects) in both bodies, not gated. Run from web/:
//   npx tsx packages/geom/src/hatchLinesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import {
  MAX_HATCH_SEGMENTS,
  clippedHatchLines,
  clippedHatchLinesTs,
  packHatchFamilies,
  tileCellOrigins,
  tileCellOriginsTs,
  visibleHatchLines,
  visibleHatchLinesTs,
  type Box4,
  type Frame6,
  type HatchFamilyGeom,
  type Xy,
} from "./hatchLines.ts";

const VISIBLE_OP = 8000;
const CLIPPED_OP = 8001;
const TILE_OP = 8100;
const TIMED = 500;

await wasm.use(readFileSync(new URL("../geom.wasm", import.meta.url)));

let failures = 0;
let checks = 0;
function check(ok: boolean, msg: string): void {
  checks++;
  if (!ok) {
    failures++;
    if (failures <= 20) console.log(`FAIL ${msg}`);
  }
}

/** A seeded generator (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type R = () => number;
const uni = (r: R, a: number, b: number): number => a + (b - a) * r();
const pick = <T,>(r: R, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];

/** Bit-for-bit equal arrays (NaN equals NaN, -0 is not 0). */
function same(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

function randomBox(r: R): Box4 {
  const x0 = uni(r, -300, 300);
  const y0 = uni(r, -300, 300);
  const sc = pick(r, [1, 1, 0.001, 50]);
  const w = uni(r, 0, 400) * sc;
  const h = uni(r, 0, 300) * sc;
  if (r() < 0.05) return { x0, y0, x1: x0, y1: y0 + h };
  return { x0, y0, x1: x0 + w, y1: y0 + h };
}

function randomFamily(r: R): HatchFamilyGeom {
  const a = pick(r, [0, Math.PI / 4, Math.PI / 2, uni(r, -Math.PI, Math.PI)]);
  const plen = pick(r, [0, 1e-6, 0.5, 3, 40, 1e5]);
  const period = { x: plen * Math.cos(a), y: plen * Math.sin(a) };
  const spacing = pick(r, [0, 1e-4, 0.05, 0.5, 3, 40, 1e4]);
  const along = pick(r, [0, 0, 0.3, 7]) * uni(r, -1, 1);
  const offset = { x: -spacing * Math.sin(a) + along * Math.cos(a), y: spacing * Math.cos(a) + along * Math.sin(a) };
  const base = { x: uni(r, -300, 300), y: uni(r, -300, 300) };
  const dash = pick(r, [0, 0.25, 0.5, 0.999, 1, 1.5, -0.5, NaN]);
  return { base, offset, period, dash };
}

/** One visible-hatch case: the redraw's inputs for one object. */
function visibleCase(r: R) {
  const n = 1 + Math.floor(r() * 6);
  const lines: HatchFamilyGeom[] = [];
  for (let i = 0; i < n; i++) lines.push(randomFamily(r));
  const box = randomBox(r);
  const s = pick(r, [0.5, 1, 2.5, 8, 20]);
  const minGap = pick(r, [2, 2, 2, 0]);
  const max = pick(r, [MAX_HATCH_SEGMENTS, MAX_HATCH_SEGMENTS, 40, 0]);
  return { box, fams: packHatchFamilies(lines), s, minGap, max };
}

function randomOutline(r: R): Float64Array {
  const kind = pick(r, ["rect", "rect", "poly", "poly", "circle", "tiny", "huge", "two"]);
  const cx = uni(r, -100, 100);
  const cy = uni(r, -100, 100);
  const pts: number[] = [];
  if (kind === "rect" || kind === "tiny" || kind === "huge") {
    const sc = kind === "tiny" ? 1e-3 : kind === "huge" ? 1e3 : 1;
    const w = uni(r, 0.5, 200) * sc;
    const h = uni(r, 0.5, 200) * sc;
    const th = pick(r, [0, Math.PI / 4, Math.PI / 2, uni(r, -Math.PI, Math.PI)]);
    for (const [x, y] of [[0, 0], [w, 0], [w, h], [0, h]]) {
      pts.push(cx + x * Math.cos(th) - y * Math.sin(th), cy + x * Math.sin(th) + y * Math.cos(th));
    }
  } else if (kind === "poly") {
    // a star: radii vary round the centre, so the loop is not convex (its notches stand in for holes)
    const n = 3 + Math.floor(r() * 8);
    for (let i = 0; i < n; i++) {
      const t = (2 * Math.PI * i) / n + uni(r, -0.2, 0.2);
      const rad = uni(r, 5, 100);
      pts.push(cx + rad * Math.cos(t), cy + rad * Math.sin(t));
    }
  } else if (kind === "circle") {
    const rad = uni(r, 5, 80);
    for (let i = 0; i < 180; i++) {
      const t = (2 * Math.PI * i) / 180;
      pts.push(cx + rad * Math.cos(t), cy + rad * Math.sin(t));
    }
  } else {
    pts.push(cx, cy, cx + uni(r, 1, 50), cy + uni(r, 1, 50));
  }
  return Float64Array.from(pts);
}

function clippedCase(r: R) {
  const outline = randomOutline(r);
  const n = 1 + Math.floor(r() * 4);
  const lines: HatchFamilyGeom[] = [];
  for (let i = 0; i < n; i++) lines.push(randomFamily(r));
  const origin: Xy = { x: uni(r, -100, 100), y: uni(r, -100, 100) };
  const angle = pick(r, [0, 45, 90, 135, 270, uni(r, -180, 360)]);
  const scale = pick(r, [1, 0.5, 2, 0.001, 25.4]);
  const max = pick(r, [20000, 20000, 25, 0]);
  return { outline, fams: packHatchFamilies(lines), origin, angle, scale, max };
}

function tileCase(r: R) {
  const len = () => pick(r, [1e-3, 0.01, 1, 10, 1e3]);
  let u: Xy;
  let v: Xy;
  do {
    const a = uni(r, -Math.PI, Math.PI);
    const b = pick(r, [a + Math.PI / 2, a + uni(r, 0.2, 2.9)]);
    u = { x: len() * Math.cos(a), y: len() * Math.sin(a) };
    v = { x: len() * Math.cos(b), y: len() * Math.sin(b) };
  } while (!(Math.abs(u.x * v.y - v.x * u.y) > 0));
  const box = randomBox(r);
  const th = uni(r, -Math.PI, Math.PI);
  const sc = pick(r, [0.1, 1, 3]);
  const mirror = r() < 0.2 ? -1 : 1;
  const frame: Frame6 = {
    a: sc * Math.cos(th),
    b: sc * Math.sin(th),
    c: -sc * Math.sin(th) * mirror,
    d: sc * Math.cos(th) * mirror,
    e: uni(r, -200, 200),
    f: uni(r, -200, 200),
  };
  return { box, u, v, frame };
}

// ---- visible hatch lines: 1,200 seeded objects ----
let visibleCapped = 0;
let visibleSegs = 0;
for (let i = 0; i < 1200; i++) {
  if (i % 50 === 0) process.stderr.write(`visible round ${i}\n`);
  const c = visibleCase(rng(1000 + i));
  const ts = visibleHatchLinesTs(c.box, c.fams, c.s, c.minGap, c.max);
  const got = wasm.strict(VISIBLE_OP, [new Float64Array([c.box.x0, c.box.y0, c.box.x1, c.box.y1]), c.fams, new Float64Array([c.s, c.minGap, c.max])]) as unknown as [Float64Array, Float64Array];
  check(same(got[0], ts.ends) && same(got[1], ts.counts), `visible hatch case ${i}: module and TypeScript differ`);
  visibleSegs += ts.ends.length / 4;
  if (ts.ends.length / 4 >= c.max && c.max > 0) visibleCapped++;
}

// ---- clipped hatch lines (the Hatch tool's cut): 1,200 seeded outlines ----
let clippedNull = 0;
let clippedPieces = 0;
for (let i = 0; i < 1200; i++) {
  if (i % 50 === 0) process.stderr.write(`clipped round ${i}\n`);
  const c = clippedCase(rng(5000 + i));
  const ts = clippedHatchLinesTs(c.outline, c.fams, c.origin, c.angle, c.scale, c.max);
  const got = wasm.strict(CLIPPED_OP, [c.outline, c.fams, new Float64Array([c.origin.x, c.origin.y]), new Float64Array([c.angle, c.scale, c.max])]) as unknown;
  if (ts === null) {
    clippedNull++;
    check(got === null, `clipped case ${i}: TypeScript refuses, module does not`);
  } else {
    clippedPieces += ts.family.length;
    const g = got as [Float64Array, Float64Array];
    check(g !== null && same(g[0], ts.ends) && same(g[1], ts.family), `clipped case ${i}: module and TypeScript differ`);
  }
}

// the step bound: a period far too small to draw is refused by both bodies, quickly
{
  const outline = Float64Array.from([0, 0, 10, 0, 10, 10, 0, 10]);
  const fams = packHatchFamilies([{ base: { x: 0, y: 0 }, offset: { x: 0, y: 1 }, period: { x: 1e-12, y: 0 }, dash: 0.5 }]);
  const origin = { x: 0, y: 0 };
  const ts = clippedHatchLinesTs(outline, fams, origin, 0, 1, 20000);
  const got = wasm.strict(CLIPPED_OP, [outline, fams, new Float64Array([0, 0]), new Float64Array([0, 1, 20000])]);
  check(ts === null && got === null, "a period of 1e-12 is refused by both bodies");
}

// ---- tile cells: 1,200 seeded repeats ----
let tileCapped = 0;
let cellsTotal = 0;
for (let i = 0; i < 1200; i++) {
  if (i % 50 === 0) process.stderr.write(`tile round ${i}\n`);
  const c = tileCase(rng(9000 + i));
  const ts = tileCellOriginsTs(c.box, c.u, c.v, c.frame);
  const got = wasm.strict(TILE_OP, [
    new Float64Array([c.box.x0, c.box.y0, c.box.x1, c.box.y1]),
    new Float64Array([c.u.x, c.u.y]),
    new Float64Array([c.v.x, c.v.y]),
    new Float64Array([c.frame.a, c.frame.b, c.frame.c, c.frame.d, c.frame.e, c.frame.f]),
  ]) as unknown as Float64Array;
  check(same(got, ts), `tile case ${i}: module and TypeScript differ`);
  cellsTotal += ts.length / 2;
  if (ts.length / 2 >= 4000) tileCapped++;
}

// the dispatchers give the same answers as the module here
{
  const c = visibleCase(rng(77));
  const d = visibleHatchLines(c.box, c.fams, c.s, c.minGap, c.max);
  const t = visibleHatchLinesTs(c.box, c.fams, c.s, c.minGap, c.max);
  check(same(d.ends, t.ends) && same(d.counts, t.counts), "visibleHatchLines matches its TypeScript body");
  const o = clippedCase(rng(78));
  const dc = clippedHatchLines(o.outline, o.fams, o.origin, o.angle, o.scale, o.max);
  const tc = clippedHatchLinesTs(o.outline, o.fams, o.origin, o.angle, o.scale, o.max);
  check((dc === null && tc === null) || (dc !== null && tc !== null && same(dc.ends, tc.ends) && same(dc.family, tc.family)), "clippedHatchLines matches its TypeScript body");
  const tl = tileCase(rng(79));
  check(same(tileCellOrigins(tl.box, tl.u, tl.v, tl.frame), tileCellOriginsTs(tl.box, tl.u, tl.v, tl.frame)), "tileCellOrigins matches its TypeScript body");
}

console.log(
  `cases: visible 1,200 (segments ${visibleSegs.toLocaleString("en")}, at the cap ${visibleCapped}), clipped 1,200 (refused ${clippedNull}, pieces ${clippedPieces.toLocaleString("en")}), tiles 1,200 (cells ${cellsTotal.toLocaleString("en")}, at the cap ${tileCapped})`,
);

// ---- timing: a redraw's worth, 500 hatched objects, best of three warm, both bodies ----
function best(fn: () => void): number {
  fn();
  let b = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    const t0 = performance.now();
    fn();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
}
{
  const r = rng(424242);
  const objs = Array.from({ length: TIMED }, () => {
    const lines: HatchFamilyGeom[] = [];
    for (let i = 0; i < 3; i++) {
      const a = uni(r, 0, Math.PI);
      lines.push({ base: { x: uni(r, 0, 300), y: uni(r, 0, 200) }, offset: { x: -2 * Math.sin(a), y: 2 * Math.cos(a) }, period: { x: 3 * Math.cos(a), y: 3 * Math.sin(a) }, dash: pick(r, [0.5, 1]) });
    }
    return { box: { x0: 0, y0: 0, x1: 300, y1: 200 }, fams: packHatchFamilies(lines), s: 1.2 };
  });
  const tsMs = best(() => objs.forEach((o) => visibleHatchLinesTs(o.box, o.fams, o.s, 2, MAX_HATCH_SEGMENTS)));
  const modMs = best(() => objs.forEach((o) => visibleHatchLines(o.box, o.fams, o.s, 2, MAX_HATCH_SEGMENTS)));
  console.log(`timing, ${TIMED} hatched objects (3 families each), best of 3 warm: TypeScript ${tsMs.toFixed(2)} ms, module ${modMs.toFixed(2)} ms`);
}

if (failures > 0) {
  console.log(`FAILED ${failures} of ${checks} checks`);
  process.exit(1);
}
console.log(`all checks passed (${checks} checks)`);
