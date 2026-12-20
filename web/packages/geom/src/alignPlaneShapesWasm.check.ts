// Checks geom.wasm's Align Plane fitting (../rust/src/align.rs, module 13: op 1303 alignFrames, op 1304 faceOnPlane,
// op 1305 frameOfPoints) against alignPlaneShapes.ts's TypeScript bodies: the same numbers to the bit, on seeded
// made-up frames, points and normals (random, half turns, turns in plan, parallel and flipped frames, collinear and
// near-collinear points, zero normals). The module's own answers are read with wasm.strict, so a module that hands
// over or traps is not hidden by its TypeScript; the routed exports are compared to the TypeScript too. Then times the
// TypeScript against the module for a typical case. Run from web/:
//   npx tsx packages/geom/src/alignPlaneShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Vec3 as V3 } from "@rodeo.build/vwx";
import * as A from "./alignPlaneShapes.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
let valid = { frames: 0, faces: 0, points: 0 };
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
const rnd = prng(0xa11c);
const pick = (n: number): number => Math.floor(rnd() * n);

/** Two values the same to the bit (NaN and -0 included), arrays with the same items in the same order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const v3 = (): V3 => [rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V3): V3 => scale(a, 1 / (Math.hypot(...a) || 1));
const big = (): V3 => scale(v3(), 1000);

/** A frame from a random origin and two random axes (the second square to the first, or not, as it falls). */
function randomFrame(): A.Frame {
  const x = unit(v3());
  const y = rnd() < 0.8 ? unit(sub(v3(), scale(x, dot(v3(), x)))) : unit(v3());
  return { origin: big(), x, y: y };
}

/** A turn of `v` by `deg` about `axis`, Rodrigues's formula. */
function turned(v: V3, axis: V3, deg: number): V3 {
  const k = unit(axis);
  const t = (deg * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  const kv: V3 = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
  return add(add(scale(v, c), scale(kv, s)), scale(k, dot(k, v) * (1 - c)));
}

/** A frame turned about a random axis, by a random angle, or by a half turn. */
function frameLike(from: A.Frame, half: boolean): A.Frame {
  const axis = v3();
  const f = (v: V3): V3 => (half ? turned(v, axis, 180) : turned(v, axis, rnd() * 360));
  return { origin: big(), x: f(from.x), y: f(from.y) };
}

const flatFrame = (f: A.Frame): number[] => [...f.origin, ...f.x, ...f.y];
const flatAlignment = (a: A.Alignment): number[] => [a.axis ? 1 : 0, ...(a.axis ?? [0, 0, 0]), a.deg, ...a.centre, ...a.move];

/** The module's eleven numbers (or none) as an array. */
const numbers = (v: unknown): number[] => Array.from(v as ArrayLike<number>);

// alignFrames: frames at random, turned about random axes, half turns, plan turns, the same frame, and a flipped one
for (let i = 0; i < 2200; i++) {
  const from = randomFrame();
  const kind = i % 6;
  const to = kind === 0 ? randomFrame() : kind === 1 ? frameLike(from, true) : kind === 2 ? frameLike(from, false) : kind === 3 ? { ...from, origin: big() } : kind === 4 ? { origin: big(), x: from.x, y: scale(from.y, -1) } : frameLike(from, pick(2) === 0);
  const want = A.alignFramesTs(from, to);
  const direct = numbers(wasm.strict(1303, [Float64Array.from(flatFrame(from)), Float64Array.from(flatFrame(to))]));
  check(same(direct, flatAlignment(want)), `alignFrames ${i} (kind ${kind}): module ${direct} TypeScript ${flatAlignment(want)}`);
  check(same(A.alignFrames(from, to), want), `alignFrames routed ${i}`);
  valid.frames++;
}

// faceOnPlane: random faces against random frames, with normals up, down, flat, zero and anti-parallel to the frame
for (let i = 0; i < 2200; i++) {
  const to = randomFrame();
  const up = A.upOf(to);
  const kind = i % 6;
  const normal = kind === 0 ? up : kind === 1 ? scale(up, -1) : kind === 2 ? to.x : kind === 3 ? [0, 0, 0] as V3 : kind === 4 ? add(scale(up, 0.001), v3()) : v3();
  const point = big();
  const want = A.faceOnPlaneTs(point, normal, to);
  const direct = numbers(wasm.strict(1304, [Float64Array.of(...point, ...normal), Float64Array.from(flatFrame(to))]));
  check(same(direct, flatAlignment(want)), `faceOnPlane ${i} (kind ${kind}): module ${direct} TypeScript ${flatAlignment(want)}`);
  check(same(A.faceOnPlane(point, normal, to), want), `faceOnPlane routed ${i}`);
  valid.faces++;
}

// frameOfPoints: random triples, collinear, near-collinear, coincident, and three on a plane
for (let i = 0; i < 2200; i++) {
  const a = big();
  const b = big();
  const kind = i % 5;
  const c = kind === 0 ? big() : kind === 1 ? add(a, scale(sub(b, a), rnd())) : kind === 2 ? add(add(a, scale(sub(b, a), 0.5)), scale(unit(v3()), 1e-5 * Math.hypot(...sub(b, a)))) : kind === 3 ? a : add(a, scale(sub(b, a), 0.5));
  const triple = kind === 4 ? [a, b, add(a, scale(unit(v3()), 0.0))] : [a, b, c];
  const want = A.frameOfPointsTs(triple[0], triple[1], triple[2]);
  const flat = Float64Array.of(...triple[0], ...triple[1], ...triple[2]);
  const direct = numbers(wasm.strict(1305, [flat]));
  const expect = want === null ? [] : flatFrame(want);
  check(same(direct, expect), `frameOfPoints ${i} (kind ${kind}): module ${direct} TypeScript ${expect}`);
  check(same(A.frameOfPoints(triple[0], triple[1], triple[2]), want), `frameOfPoints routed ${i}`);
  valid.points++;
}

// Typical case timing: the best of three runs of a loop of the fitting, TypeScript then module.
{
  const from = randomFrame();
  const to = frameLike(from, false);
  const p0 = big();
  const p1 = big();
  const p2 = big();
  const n = 100000;
  const best = (fn: () => unknown): number => {
    let b = Infinity;
    for (let r = 0; r < 3; r++) {
      const t0 = performance.now();
      for (let i = 0; i < n; i++) fn();
      b = Math.min(b, performance.now() - t0);
    }
    return (b * 1000) / n;
  };
  const row = (name: string, ts: () => unknown, mod: () => unknown): string => `${name} ${best(ts).toFixed(2)} us TypeScript, ${best(mod).toFixed(2)} us module`;
  console.log(`timing per call, best of 3 over ${n.toLocaleString("en")}:`);
  console.log(`  ${row("alignFrames", () => A.alignFramesTs(from, to), () => A.alignFrames(from, to))}`);
  console.log(`  ${row("faceOnPlane", () => A.faceOnPlaneTs(p0, p1, to), () => A.faceOnPlane(p0, p1, to))}`);
  console.log(`  ${row("frameOfPoints", () => A.frameOfPointsTs(p0, p1, p2), () => A.frameOfPoints(p0, p1, p2))}`);
}

console.log(`valid compared: alignFrames ${valid.frames}, faceOnPlane ${valid.faces}, frameOfPoints ${valid.points}, failures ${failures}`);
console.log(failures ? `${failures} failed` : "alignPlaneShapes module ok");
if (failures) process.exit(1);
