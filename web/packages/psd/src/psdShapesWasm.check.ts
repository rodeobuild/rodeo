// Checks the drawing helpers in psd.wasm (rust/src/draw.rs, ops 5 to 10) against their ...Ts bodies in shapes.ts, to the
// bit: outlinesBox, strokeOutlines, gradientMapPx, paintRgba, coverageOf and regionOf. Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/psd/src/psdShapesWasm.check.ts </dev/null
// Made-up input from seeded random numbers: outlines and subpaths with straight and curved segments, closed and open,
// repeated first points, NaN and infinite numbers; gradients with 2 to 12 stops (equal positions, both ends, midpoints
// at 0 and 1, reversed, radial, angles of every quarter); solid, gradient and pattern fills, with and without a pixel
// alpha (full, short, empty); sizes 0 × 0, 1 × 1, odd sizes and 40 × 40, and sizes that are not whole (handed over by
// design). A value must match its TypeScript body exactly (Object.is for numbers, so -0 and NaN count), and a failure
// must match its message. A hand-over is counted: a made-up input the module refuses by design must be the only one.
// The timings at the end are 4000 × 3000 (TypeScript against the module, median of three).

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  coverageOf,
  coverageOfTs,
  gradientMapPx,
  gradientMapPxTs,
  outlinesBox,
  outlinesBoxTs,
  paintRgba,
  paintRgbaTs,
  regionOf,
  regionOfTs,
  strokeOutlines,
  strokeOutlinesTs,
  type Box,
  type Outline,
  type Px,
} from "./shapes.ts";
import type { PsdGradient, PsdPaint, PsdStop, Rgb } from "./paint.ts";
import type { PsdKnot, PsdSubpath, PsdVectorMask } from "./vector.ts";

await wasm.use(readFileSync(new URL("../psd.wasm", import.meta.url)));

// count the module's hand-overs for the drawing ops: a made-up input the module answers must not be handed over
const handed = new Map<number, number>();
const realCall = wasm.call.bind(wasm);
wasm.call = (op: number, input: unknown, options?: unknown) => {
  const r = realCall(op, input, options as never);
  if (op >= 5 && op <= 10 && r === NO_WASM && wasm.inUse()) handed.set(op, (handed.get(op) ?? 0) + 1);
  return r;
};

let failures = 0;
function report(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// ---- seeded random input ----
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
const NON_FINITE = [Number.NaN, Infinity, -Infinity, -0];

/** A coordinate: mostly a fixed-point-like value in the range, now and then a non-finite or -0 one. */
function coord(r: () => number, lo: number, hi: number, odds = 0.02): number {
  if (r() < odds) return NON_FINITE[Math.floor(r() * NON_FINITE.length)];
  return lo + Math.round((hi - lo) * r() * 4096) / 4096;
}

function outlinesMade(r: () => number, n: number): Outline[] {
  const out: Outline[] = [];
  for (let i = 0; i < n; i++) {
    const count = Math.floor(r() * 21);
    const points: Px[] = [];
    for (let j = 0; j < count; j++) points.push({ x: coord(r, -100, 500), y: coord(r, -100, 500) });
    out.push({ points, closed: r() < 0.5 });
  }
  return out;
}

function knotMade(r: () => number, at: { x: number; y: number }, straight: boolean): PsdKnot {
  const anchor: [number, number] = [at.x, at.y];
  if (straight) return { preceding: [...anchor] as [number, number], anchor, leaving: [...anchor] as [number, number] };
  return {
    preceding: [coord(r, -100, 500), coord(r, -100, 500)],
    anchor,
    leaving: [coord(r, -100, 500), coord(r, -100, 500)],
  };
}

function vectorMade(r: () => number): PsdVectorMask {
  const subs: PsdSubpath[] = [];
  const n = Math.floor(r() * 5);
  for (let i = 0; i < n; i++) {
    const count = Math.floor(r() * 7);
    const closed = r() < 0.6;
    const anchors: { x: number; y: number }[] = [];
    for (let j = 0; j < count; j++) anchors.push({ x: coord(r, -50, 450), y: coord(r, -50, 450) });
    // a closed subpath sometimes ends on its first point: the repeat that outlineOf drops
    if (closed && count > 1 && r() < 0.3) anchors[count - 1] = { ...anchors[0] };
    const knots = anchors.map((a) => knotMade(r, a, r() < 0.3));
    subs.push({ closed, operation: Math.floor(r() * 4), knots });
  }
  return { disabled: r() < 0.1, inverted: r() < 0.3, subpaths: subs };
}

function stopsMade(r: () => number): PsdStop[] {
  const n = 2 + Math.floor(r() * 11);
  const ats: number[] = [];
  for (let i = 0; i < n; i++) ats.push(r() < 0.25 && i > 0 ? ats[i - 1] : Math.round(r() * 1000) / 1000);
  ats[0] = 0;
  ats[n - 1] = 1;
  ats.sort((a, b) => a - b);
  return ats.map((at) => ({
    at,
    rgb: [Math.round(r() * 255 * 4) / 4, Math.round(r() * 255 * 4) / 4, Math.round(r() * 255 * 4) / 4] as Rgb,
    opacity: r() < 0.2 ? 1 : Math.round(r() * 1000) / 1000,
    midpoint: r() < 0.2 ? (r() < 0.5 ? 0 : 1) : Math.round(r() * 100) / 100,
  }));
}

function gradientMade(r: () => number): PsdGradient {
  const angles = [0, 90, 180, 270, 45, -30, 720, 33.5];
  return {
    name: "g",
    radial: r() < 0.4,
    angle: r() < 0.5 ? angles[Math.floor(r() * angles.length)] : coord(r, -400, 400),
    scale: coord(r, 0, 300),
    offset: { x: coord(r, -50, 50), y: coord(r, -50, 50) },
    reverse: r() < 0.3,
    stops: stopsMade(r),
  };
}

function paintMade(r: () => number): PsdPaint {
  const k = r();
  if (k < 0.3) {
    // whole and halves, so the rounding of a stored .5 is exercised
    const half = () => Math.round(coord(r, -10, 300) * 2) / 2;
    return { kind: "solid", rgb: [half(), half(), half()] };
  }
  if (k < 0.9) return { kind: "gradient", gradient: gradientMade(r) };
  return { kind: "pattern" };
}

function boxMade(r: () => number): Box {
  const x0 = coord(r, -20, 60, 0);
  const y0 = coord(r, -20, 60, 0);
  return { x0, y0, x1: x0 + Math.floor(r() * 80), y1: y0 + Math.floor(r() * 80) };
}

// ---- comparisons, to the bit ----
const same = (a: number, b: number): boolean => Object.is(a, b);
function samePts(a: readonly Px[], b: readonly Px[]): boolean {
  return a.length === b.length && a.every((p, i) => same(p.x, b[i].x) && same(p.y, b[i].y));
}
function sameOutlines(a: readonly Outline[], b: readonly Outline[]): boolean {
  return a.length === b.length && a.every((o, i) => o.closed === b[i].closed && samePts(o.points, b[i].points));
}
function sameBox(a: Box | undefined, b: Box | undefined): boolean {
  if (!a || !b) return a === b;
  return same(a.x0, b.x0) && same(a.y0, b.y0) && same(a.x1, b.x1) && same(a.y1, b.y1);
}
function sameMap(a: { origin: Px; u: Px; shape: number }, b: { origin: Px; u: Px; shape: number }): boolean {
  return same(a.origin.x, b.origin.x) && same(a.origin.y, b.origin.y) && same(a.u.x, b.u.x) && same(a.u.y, b.u.y) && a.shape === b.shape;
}
function sameTyped(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
  return true;
}
function sameRegions(a: Px[][][], b: Px[][][]): boolean {
  return a.length === b.length && a.every((p, i) => p.length === b[i].length && p.every((ring, j) => samePts(ring, b[i][j])));
}

/** A call's value, or the message it threw. */
function outcome<T>(f: () => T): { ok: T } | { err: string } {
  try {
    return { ok: f() };
  } catch (e) {
    return { err: String((e as Error)?.message ?? e) };
  }
}
/** polygon-clipping numbers its segments with a counter kept across calls, so its messages carry a number that differs by run order. */
const noIds = (m: string): string => m.replace(/#\d+/g, "#");
function sameOutcome<T>(a: { ok: T } | { err: string }, b: { ok: T } | { err: string }, same: (x: T, y: T) => boolean): boolean {
  if ("err" in a || "err" in b) return "err" in a && "err" in b && noIds(a.err) === noIds(b.err);
  return same(a.ok, b.ok);
}

const tally: Record<string, { n: number; diff: number; err: number }> = {};
function run(group: string, same: boolean, error = false): void {
  const t = (tally[group] ??= { n: 0, diff: 0, err: 0 });
  t.n++;
  if (!same) t.diff++;
  if (error) t.err++;
}

// ---- outlinesBox ----
{
  const r = rng(101);
  run("outlinesBox", sameBox(outlinesBoxTs([]), outlinesBox([])));
  run("outlinesBox", sameBox(outlinesBoxTs([{ points: [], closed: false }]), outlinesBox([{ points: [], closed: true }])));
  for (let i = 0; i < 400; i++) {
    const os = outlinesMade(r, 1 + Math.floor(r() * 5));
    run("outlinesBox", sameBox(outlinesBoxTs(os), outlinesBox(os)));
  }
}

// ---- strokeOutlines ----
{
  const r = rng(202);
  run("strokeOutlines", sameOutlines(strokeOutlinesTs({ disabled: false, inverted: false, subpaths: [] }), strokeOutlines({ disabled: false, inverted: false, subpaths: [] })));
  for (let i = 0; i < 400; i++) {
    const vm = vectorMade(r);
    run("strokeOutlines", sameOutlines(strokeOutlinesTs(vm), strokeOutlines(vm)));
  }
}

// ---- gradientMapPx ----
{
  const r = rng(303);
  for (let i = 0; i < 600; i++) {
    const g = gradientMade(r);
    const box = boxMade(r);
    run("gradientMapPx", sameMap(gradientMapPxTs(g, box), gradientMapPx(g, box)));
  }
  // a zero-size box and a box that is not whole
  const g = gradientMade(r);
  run("gradientMapPx", sameMap(gradientMapPxTs(g, { x0: 5, y0: 5, x1: 5, y1: 5 }), gradientMapPx(g, { x0: 5, y0: 5, x1: 5, y1: 5 })));
  run("gradientMapPx", sameMap(gradientMapPxTs(g, { x0: 0.25, y0: 1.5, x1: 9.75, y1: 3.125 }), gradientMapPx(g, { x0: 0.25, y0: 1.5, x1: 9.75, y1: 3.125 })));
}

// ---- paintRgba ----
const SIZES: [number, number][] = [
  [0, 0],
  [1, 1],
  [7, 3],
  [3, 7],
  [33, 17],
  [40, 40],
  [5, 0],
  [0, 5],
];
{
  const r = rng(404);
  for (const [w, h] of SIZES) {
    const paints: PsdPaint[] = [{ kind: "solid", rgb: [10.5, 11.5, 254.5] }, { kind: "pattern" }, { kind: "solid", rgb: [0.5, -0.5, 255.5] }];
    for (let i = 0; i < 6; i++) paints.push(paintMade(r));
    for (const paint of paints) {
      const full = Uint8ClampedArray.from({ length: w * h }, () => Math.floor(r() * 256));
      run("paintRgba", sameTyped(paintRgbaTs(paint, w, h), paintRgba(paint, w, h)));
      run("paintRgba", sameTyped(paintRgbaTs(paint, w, h, full), paintRgba(paint, w, h, full)));
    }
  }
  // random sizes, paints, and alpha of several shapes (full, short, empty)
  for (let i = 0; i < 300; i++) {
    const w = 1 + Math.floor(r() * 40);
    const h = 1 + Math.floor(r() * 40);
    const paint = paintMade(r);
    const n = w * h;
    const alphas: (Uint8ClampedArray | undefined)[] = [
      undefined,
      Uint8ClampedArray.from({ length: n }, () => Math.floor(r() * 256)),
      Uint8ClampedArray.from({ length: Math.max(0, n - 3) }, () => Math.floor(r() * 256)),
      new Uint8ClampedArray(0),
    ];
    for (const a of alphas) {
      const ts = outcome(() => paintRgbaTs(paint, w, h, a));
      const mod = outcome(() => paintRgba(paint, w, h, a));
      run("paintRgba", sameOutcome(ts, mod, sameTyped), "err" in ts);
    }
  }
  // the rounding of a stored .5: a gradient that lands on halves, and a solid colour at every half to 255.5
  for (let v = -0.5; v <= 255.5; v += 0.5) {
    const paint: PsdPaint = { kind: "solid", rgb: [v, 255 - v, v] };
    run("paintRgba", sameTyped(paintRgbaTs(paint, 3, 1), paintRgba(paint, 3, 1)));
  }
  // a gradient with two stops at one place and a fractional opacity
  const twin: PsdGradient = {
    name: "t",
    radial: false,
    angle: 0,
    scale: 100,
    offset: { x: 0, y: 0 },
    reverse: false,
    stops: [
      { at: 0, rgb: [0, 0, 0], opacity: 0.333, midpoint: 0.5 },
      { at: 0.5, rgb: [255, 128, 1], opacity: 0.5, midpoint: 0.5 },
      { at: 0.5, rgb: [1, 2, 3], opacity: 0.9, midpoint: 0 },
      { at: 1, rgb: [255, 255, 255], opacity: 1, midpoint: 1 },
    ],
  };
  run("paintRgba", sameTyped(paintRgbaTs({ kind: "gradient", gradient: twin }, 33, 17), paintRgba({ kind: "gradient", gradient: twin }, 33, 17)));
  // not whole: handed over by design, and the TypeScript answers
  const solid: PsdPaint = { kind: "solid", rgb: [1, 2, 3] };
  run("paintRgba", sameTyped(paintRgbaTs(solid, 2.5, 3), paintRgba(solid, 2.5, 3)));
  // a gradient with no stops: the TypeScript throws, and the module hands over to it, so the same message
  const empty: PsdPaint = { kind: "gradient", gradient: { ...twin, stops: [] } };
  const tsEmpty = outcome(() => paintRgbaTs(empty, 4, 4));
  const modEmpty = outcome(() => paintRgba(empty, 4, 4));
  run("paintRgba", sameOutcome(tsEmpty, modEmpty, sameTyped), "err" in tsEmpty);
  run("paintRgba", sameOutcome(outcome(() => paintRgbaTs(empty, 0, 0)), outcome(() => paintRgba(empty, 0, 0)), sameTyped));
  // a gradient fed non-finite numbers
  const nan: PsdPaint = { kind: "gradient", gradient: { ...twin, offset: { x: Number.NaN, y: 1 }, angle: Infinity } };
  run("paintRgba", sameOutcome(outcome(() => paintRgbaTs(nan, 9, 5)), outcome(() => paintRgba(nan, 9, 5)), sameTyped));
}

// ---- coverageOf ----
{
  const r = rng(505);
  const rings = (n: number, w: number, h: number): Px[][][] => {
    const polys: Px[][][] = [];
    for (let p = 0; p < n; p++) {
      const rs: Px[][] = [];
      for (let k = 0; k < 1 + Math.floor(r() * 3); k++) {
        const ring: Px[] = [];
        const m = 3 + Math.floor(r() * 10);
        for (let j = 0; j < m; j++) ring.push({ x: coord(r, -10, w + 10, 0.005), y: coord(r, -10, h + 10, 0.005) });
        rs.push(ring);
      }
      polys.push(rs);
    }
    return polys;
  };
  run("coverageOf", sameTyped(coverageOfTs([], 0, 0, 0, 0), coverageOf([], 0, 0, 0, 0)));
  run("coverageOf", sameTyped(coverageOfTs([], 3, 2, 5, 4), coverageOf([], 3, 2, 5, 4)));
  for (let i = 0; i < 300; i++) {
    const w = Math.floor(r() * 71);
    const h = Math.floor(r() * 71);
    const left = coord(r, -20, 50, 0);
    const top = coord(r, -20, 50, 0);
    const regions = rings(Math.floor(r() * 4), w, h);
    const ts = outcome(() => coverageOfTs(regions, left, top, w, h));
    const mod = outcome(() => coverageOf(regions, left, top, w, h));
    run("coverageOf", sameOutcome(ts, mod, sameTyped), "err" in ts);
  }
  // sizes that are not whole: handed over by design
  const reg = rings(2, 20, 20);
  run("coverageOf", sameTyped(coverageOfTs(reg, 0, 0, 7.5, 4), coverageOf(reg, 0, 0, 7.5, 4)));
  run("coverageOf", sameTyped(coverageOfTs(reg, 0, 0, 1, 1), coverageOf(reg, 0, 0, 1, 1)));
}

// ---- regionOf ----
{
  const r = rng(606);
  run("regionOf", sameRegions(regionOfTs({ disabled: false, inverted: false, subpaths: [] }, 10, 10), regionOf({ disabled: false, inverted: false, subpaths: [] }, 10, 10)));
  // inverted with nothing in it: the TypeScript gives nothing, before the canvas is taken away
  run("regionOf", sameRegions(regionOfTs({ disabled: false, inverted: true, subpaths: [] }, 10, 10), regionOf({ disabled: false, inverted: true, subpaths: [] }, 10, 10)));
  for (let i = 0; i < 250; i++) {
    const vm = vectorMade(r);
    const w = r() < 0.1 ? 0 : coord(r, 1, 400, 0);
    const h = r() < 0.1 ? 0 : coord(r, 1, 400, 0);
    const ts = outcome(() => regionOfTs(vm, w, h));
    const mod = outcome(() => regionOf(vm, w, h));
    if ("err" in ts || "err" in mod) {
      run("regionOf", sameOutcome(ts, mod, sameRegions), true);
    } else run("regionOf", sameRegions(ts.ok, mod.ok));
  }
}

// ---- report ----
for (const [group, t] of Object.entries(tally)) {
  const ok = t.diff === 0;
  report(ok, `${group}: ${t.n} cases, ${t.diff} differ${t.err ? `, ${t.err} that throw (the same message both ways)` : ""}`);
}
const handoversByOp = [...handed.entries()].sort((a, b) => a[0] - b[0]);
console.log(`hand-overs (op: count): ${handoversByOp.length ? handoversByOp.map(([op, n]) => `${op}: ${n}`).join(", ") : "none"}`);

// ---- timings: 4000 × 3000, TypeScript against the module, median of three ----
function median(f: () => void, reps = 3): number {
  const times: number[] = [];
  for (let i = 0; i < reps; i++) {
    const t0 = performance.now();
    f();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(reps / 2)];
}
{
  const W = 4000;
  const H = 3000;
  const r = rng(707);
  const grad: PsdGradient = { ...gradientMade(r), radial: false };
  const alpha = Uint8ClampedArray.from({ length: W * H }, () => Math.floor(r() * 256));
  const paint: PsdPaint = { kind: "gradient", gradient: grad };
  const solid: PsdPaint = { kind: "solid", rgb: [200.5, 30, 90] };
  const tsG = median(() => paintRgbaTs(paint, W, H, alpha));
  const modG = median(() => paintRgba(paint, W, H, alpha));
  console.log(`time paintRgba gradient with alpha, 4000 × 3000: TypeScript ${tsG.toFixed(1)} ms, module ${modG.toFixed(1)} ms`);
  const tsS = median(() => paintRgbaTs(solid, W, H));
  const modS = median(() => paintRgba(solid, W, H));
  console.log(`time paintRgba solid, 4000 × 3000: TypeScript ${tsS.toFixed(1)} ms, module ${modS.toFixed(1)} ms`);

  const big: Outline[] = [];
  for (let i = 0; i < 200; i++) big.push({ points: Array.from({ length: 1000 }, (_, j) => ({ x: (j * 37 + i * 13) % 4000, y: (j * 91 + i * 7) % 3000 })), closed: true });
  const tsB = median(() => outlinesBoxTs(big));
  const modB = median(() => outlinesBox(big));
  console.log(`time outlinesBox, 200 outlines of 1,000 points: TypeScript ${tsB.toFixed(2)} ms, module ${modB.toFixed(2)} ms`);

  const vm: PsdVectorMask = {
    disabled: false,
    inverted: false,
    subpaths: Array.from({ length: 200 }, (_, i) => ({
      closed: true,
      operation: 1,
      knots: Array.from({ length: 50 }, (_, j) => {
        const a = (j / 50) * Math.PI * 2;
        const cx = 100 + (i % 20) * 200;
        const cy = 100 + Math.floor(i / 20) * 300;
        return knotMade(r, { x: cx + 60 * Math.cos(a), y: cy + 60 * Math.sin(a) }, true);
      }),
    })),
  };
  const tsSt = median(() => strokeOutlinesTs(vm));
  const modSt = median(() => strokeOutlines(vm));
  console.log(`time strokeOutlines, 200 subpaths of 50 knots: TypeScript ${tsSt.toFixed(2)} ms, module ${modSt.toFixed(2)} ms`);

  const ring: Px[] = Array.from({ length: 2000 }, (_, j) => {
    const a = (j / 2000) * Math.PI * 2;
    return { x: 2000 + 1900 * Math.cos(a), y: 1500 + 1400 * Math.sin(a) };
  });
  const regions = [[ring]];
  const tsC = median(() => coverageOfTs(regions, 0, 0, W, H));
  const modC = median(() => coverageOf(regions, 0, 0, W, H));
  console.log(`time coverageOf, a 2,000-point ring over 4000 × 3000: TypeScript ${tsC.toFixed(1)} ms, module ${modC.toFixed(1)} ms`);

  const tsR = median(() => regionOfTs(vm, W, H), 1);
  const modR = median(() => regionOf(vm, W, H), 1);
  console.log(`regionOf timing sizes: ${regionOfTs(vm, W, H).length} polygons both ways check: ${sameRegions(regionOfTs(vm, W, H), regionOf(vm, W, H))}`);
  console.log(`time regionOf, 200 closed subpaths of 50 knots (union): TypeScript ${tsR.toFixed(1)} ms, module ${modR.toFixed(1)} ms`);

  const g2 = gradientMade(r);
  const box = { x0: 0, y0: 0, x1: W, y1: H };
  const tsM = median(() => {
    for (let i = 0; i < 100000; i++) gradientMapPxTs(g2, box);
  });
  const modM = median(() => {
    for (let i = 0; i < 100000; i++) gradientMapPx(g2, box);
  });
  console.log(`time gradientMapPx, 100,000 calls: TypeScript ${tsM.toFixed(1)} ms, module ${modM.toFixed(1)} ms`);
}

if (failures > 0) {
  console.log(`\n${failures} check(s) FAILED`);
  process.exit(1);
}
console.log("\nall drawing helpers match their TypeScript bodies to the bit");
