// Checks geom.wasm (rust/src/custom_shape_math.rs, module 17, ops 1700 to 1702) against the TypeScript bodies of
// customShapeMath.ts (paintOverTs, segmentsCrossTs, selfCrossesTs) on seeded made-up cases: paint with coverage and mask
// at 0, 255 and in between, with and without a mask, with transparent and partly transparent pixels; segments that touch at
// an end, overlap collinearly, cross, miss, or have a zero length; outlines with repeated points and touching ends. Each call
// runs the routed export with wasm.strict, so a trap or a hand-off fails rather than falling back, and every value must match
// to the bit. It then times the TypeScript against the module on a 2,000 by 2,000 paint and a 2,000-point outline (best of
// three, warm). Run from web/:
//   node --expose-gc --import tsx packages/geom/src/customShapeMathWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  paintOver,
  paintOverTs,
  segmentsCross,
  segmentsCrossTs,
  selfCrosses,
  selfCrossesTs,
  type Mask,
  type Raster,
} from "./customShapeMath.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "geom.wasm starts");
console.log(`geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 1700 && op <= 1702) {
    moduleCalls++;
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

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

type Gen = () => number;

const sameBytes = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

function raster(rng: Gen, w: number, h: number, kind: number): Raster {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i++) {
    // kind 0: opaque, kind 1: transparent pixels, kind 2: anything
    if (kind === 0) data[i] = i % 4 === 3 ? 255 : Math.floor(rng() * 256);
    else if (kind === 1) data[i] = i % 4 === 3 ? (rng() < 0.5 ? 0 : Math.floor(rng() * 256)) : Math.floor(rng() * 256);
    else data[i] = Math.floor(rng() * 256);
  }
  return { width: w, height: h, data };
}

function coverageOf(rng: Gen, n: number, kind: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (kind === 0) out[i] = rng() < 0.3 ? 0 : rng() < 0.3 ? 255 : Math.floor(rng() * 256);
    else out[i] = Math.floor(rng() * 256);
  }
  return out;
}

function maskOf(rng: Gen, n: number): Mask {
  const data = new Uint8Array(n);
  for (let i = 0; i < n; i++) data[i] = rng() < 0.5 ? 255 : Math.floor(rng() * 256);
  return { width: 0, height: 0, data };
}

let paints = 0;
const rng = prng(20261222);
for (let c = 0; c < 400; c++) {
  const w = 1 + Math.floor(rng() * 24);
  const h = 1 + Math.floor(rng() * 24);
  const src = raster(rng, w, h, c % 3);
  const cov = coverageOf(rng, w * h, c % 2);
  const colour = { r: Math.floor(rng() * 256), g: Math.floor(rng() * 256), b: Math.floor(rng() * 256) };
  const mask = c % 2 === 0 ? maskOf(rng, w * h) : null;
  const ts = paintOverTs({ ...src, data: new Uint8ClampedArray(src.data) }, cov, colour, mask);
  const routed = paintOver({ ...src, data: new Uint8ClampedArray(src.data) }, cov, colour, mask);
  check(routed.width === ts.width && routed.height === ts.height, `paint ${c} size`);
  check(sameBytes(routed.data, ts.data), `paint ${c}: ${w}x${h} mask ${mask !== null}`);
  paints++;
}
// alpha 0, 255 and in between over the same picture, by hand
{
  const src = raster(rng, 4, 1, 2);
  const cov = new Uint8Array([0, 255, 128, 1]);
  const red = { r: 200, g: 10, b: 30 };
  const ts = paintOverTs({ ...src, data: new Uint8ClampedArray(src.data) }, cov, red, null);
  const routed = paintOver({ ...src, data: new Uint8ClampedArray(src.data) }, cov, red, null);
  check(sameBytes(routed.data, ts.data), "paint alpha 0, 255 and 128");
  paints++;
}

// segments: touching ends, collinear overlaps, crossings, misses, zero-length segments, repeated points
const pt = (x: number, y: number): Pt => ({ x, y });
let segments = 0;
const shapesOfSegments: Pt[][] = [
  [pt(0, 0), pt(2, 2), pt(2, 0), pt(0, 2)],
  [pt(0, 0), pt(2, 0), pt(2, 0), pt(0, 0)],
  [pt(0, 0), pt(1, 0), pt(2, 0), pt(3, 0)],
];
for (let c = 0; c < 600; c++) {
  const grid = (): number => Math.floor(rng() * 7) - 3;
  const a = pt(grid(), grid());
  const b = pt(grid(), grid());
  const d = pt(grid(), grid());
  const e = pt(grid(), grid());
  const ts = segmentsCrossTs(a, b, d, e);
  check(segmentsCross(a, b, d, e) === ts, `segments ${c}`);
  segments++;
}
for (let c = 0; c < 200; c++) {
  const s = rng() * 1e9 - 5e8;
  const a = pt(s, rng() * 3), b = pt(s + 1e9, rng()), d = pt(rng() * 1e-9, rng() * 1e9), e = pt(-rng() * 1e9, -rng() * 1e9);
  check(segmentsCross(a, b, d, e) === segmentsCrossTs(a, b, d, e), `huge segments ${c}`);
  segments++;
}

// outlines: random, repeated points, touching ends, collinear overlaps (the editor's shapes and tool paths)
let outlines = 0;
let crossing = 0;
for (let c = 0; c < 400; c++) {
  const n = c < shapesOfSegments.length ? 0 : 3 + Math.floor(rng() * 30);
  const pts: Pt[] = c < shapesOfSegments.length ? shapesOfSegments[c] : [];
  for (let i = 0; i < n; i++) pts.push(pt(Math.floor(rng() * 9) - 4, Math.floor(rng() * 9) - 4));
  if (c % 5 === 1 && pts.length > 2) pts.push({ ...pts[0] });
  const ts = selfCrossesTs(pts);
  check(selfCrosses(pts) === ts, `outline ${c} with ${pts.length} points`);
  if (ts) crossing++;
  outlines++;
}
// a closed rectangle, a square with its midpoints (collinear), and a 2,000-point zig-zag
const square = [pt(0, 0), pt(1, 0), pt(1, 1), pt(0, 1)];
check(selfCrosses(square) === selfCrossesTs(square), "square");
const mid = [pt(0, 0), pt(1, 0), pt(2, 0), pt(2, 1), pt(0, 1)];
check(selfCrosses(mid) === selfCrossesTs(mid), "collinear pieces");
outlines += 2;

console.log(
  `custom shape maths: ${paints} paints, ${segments} segment pairs, ${outlines} outlines (${crossing} cross), ${moduleCalls} module calls`,
);
check(moduleCalls > 1000, "the module answered the cases");

// ---- timing ------------------------------------------------------------------------------

function timeBest(body: () => unknown, runs = 3): number {
  let best = Infinity;
  for (let r = 0; r < runs; r++) {
    const t0 = performance.now();
    body();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}

const trng = prng(5);
const W = 2000;
const H = 2000;
const bigSrc = raster(trng, W, H, 0);
const bigCov = coverageOf(trng, W * H, 0);
const bigMask = maskOf(trng, W * H);
const bigColour = { r: 40, g: 120, b: 200 };
const tsPaint = timeBest(() => paintOverTs({ ...bigSrc, data: new Uint8ClampedArray(bigSrc.data) }, bigCov, bigColour, bigMask));
const modPaint = timeBest(() => paintOver({ ...bigSrc, data: new Uint8ClampedArray(bigSrc.data) }, bigCov, bigColour, bigMask));
check(sameBytes(
  paintOver({ ...bigSrc, data: new Uint8ClampedArray(bigSrc.data) }, bigCov, bigColour, bigMask).data,
  paintOverTs({ ...bigSrc, data: new Uint8ClampedArray(bigSrc.data) }, bigCov, bigColour, bigMask).data,
), "the timed paint agrees");
console.log(`paint 2,000 x 2,000 with a mask: TypeScript ${tsPaint.toFixed(1)} ms, module ${modPaint.toFixed(1)} ms (best of 3, warm)`);

const path: Pt[] = [];
for (let i = 0; i < 2000; i++) path.push(pt(Math.cos((i * Math.PI * 2) / 2000) * 1000, Math.sin((i * Math.PI * 2) / 2000) * 1000));
check(selfCrosses(path) === selfCrossesTs(path), "the timed outline agrees");
const tsSelf = timeBest(() => selfCrossesTs(path));
const modSelf = timeBest(() => selfCrosses(path));
console.log(`selfCrosses, 2,000 points: TypeScript ${tsSelf.toFixed(2)} ms, module ${modSelf.toFixed(2)} ms (best of 3, warm)`);

console.log(failures === 0 ? "custom shape maths checks: all passed" : `custom shape maths checks: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
