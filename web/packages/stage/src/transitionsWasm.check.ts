// Checks stage.wasm (the Rust in ../rust/src/transitions.rs, module 53, ops 5301 to 5308) against transitions.ts's
// TypeScript bodies (posesAtTs and so on), on seeded made-up scenes: pieces overlapping, touching, far apart, rotated
// (quarter turns and odd angles), zero-size, negative and NaN sizes, many pieces, scenes with ids missing from one side,
// ids that are not pieces, flown-out poses (with the flag absent or false), NaN coordinates; sweeps at several step
// counts. Compares the routed exports with the TypeScript bodies and with main's transitions.ts (transitionsMain.ref.ts,
// frozen), to the bit (every number, keys in order, via differ). Counts the answers the module gave (not NO_WASM).
// Then times the TypeScript against the module for a sweep of 40 pieces, a scrub step, posesAt, spikes and overlap.
// Run from web/:
//   npx tsx packages/stage/src/transitionsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  clashesAt,
  clashesAtTs,
  footprint,
  footprintTs,
  moveMatrix,
  moveMatrixTs,
  overlap,
  overlapTs,
  parseSceneData,
  posesAt,
  posesAtTs,
  rectangleOf,
  rectangleOfTs,
  spikes,
  spikesTs,
  sweep,
  sweepTs,
  type Piece,
  type Pose,
  type Scene,
} from "./transitions.ts";
import * as main from "./transitionsMain.ref.ts";

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
const probe = wasm.call(5303, [Float64Array.of(0, 0, 1, 0, 0, 1), Float64Array.of(0, 0, 1, 0, 0, 1)]);
if (probe === NO_WASM) {
  console.log("FAIL stage.wasm did not take op 5303: the module is not in use");
  process.exit(1);
}

let failures = 0;
let answers = 0;
let compared = 0;
let clashes = 0;
function same(what: string, got: unknown, want: unknown): void {
  compared++;
  const d = differ(got, want);
  if (d !== "") {
    failures++;
    if (failures <= 20) console.log(`FAIL ${what}: ${d}`);
  }
}

// seeded made-up inputs (mulberry32)
let seed = 1;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
function angle(): number {
  return rnd() < 0.35 ? pick([0, 90, 180, 270, -90, 360, 45, 30.5, -0, -180, 540]) : rnd() * 720 - 360;
}
function size(): number {
  const r = rnd();
  if (r < 0.04) return 0;
  if (r < 0.06) return -pick([5, 300]);
  if (r < 0.07) return NaN;
  return 150 + rnd() * 2400;
}
function coord(range: number): number {
  return rnd() < 0.02 ? NaN : (rnd() * 2 - 1) * range;
}

function makePieces(n: number, range: number): Piece[] {
  const out: Piece[] = [];
  for (let i = 0; i < n; i++) {
    const id = rnd() < 0.05 && i > 0 ? out[0].id : `p${i}`; // a few duplicate ids
    out.push({ id, name: `Piece ${i}`, w: size(), h: size(), x0: coord(range), y0: coord(range), deg0: angle() });
  }
  return out;
}

function makeScene(pieces: Piece[], range: number, present: number): Scene {
  const poses: Record<string, Pose> = {};
  for (const p of pieces) {
    if (rnd() > present) continue;
    const pose: Pose = { x: coord(range), y: coord(range), deg: angle() };
    const r = rnd();
    if (r < 0.15) pose.out = true;
    else if (r < 0.25) pose.out = false;
    poses[p.id] = pose;
  }
  if (rnd() < 0.2) poses[`ghost${Math.floor(rnd() * 3)}`] = { x: coord(range), y: coord(range), deg: angle(), out: rnd() < 0.5 };
  return { id: "s", name: "Scene", note: "", color: "#000000", poses };
}

const RANGES = [60, 800, 4000];
const T_LIST = [0, 1, 0.5, 0.49, 0.25, 0.75, 1 / 24, 0.3];
const STEP_LIST = [24, 1, 2, 3, 0, 2.5, NaN, 10];
const COUNTS = [0, 1, 2, 3, 5, 12];

// parseSceneData: the same text gives the same scenes object (its scenes keep their pose tables for posesAt), new text new ones
{
  const scenes = [makeScene(makePieces(4, 1000), 1000, 0.5), makeScene(makePieces(4, 1000), 1000, 0.5)];
  const json = JSON.stringify({ pieces: makePieces(4, 1000), scenes, current: scenes[0]!.id });
  const d1 = parseSceneData(json);
  same("parseSceneData same text, same object", parseSceneData(json) === d1, true);
  same("parseSceneData new text, new object", parseSceneData(`${json} `) === d1, false);
  same("parseSceneData content", parseSceneData(`${json} `), d1);
  same("parseSceneData of no text", parseSceneData(undefined).scenes, []);
  same("parseSceneData of bad text", parseSceneData("{").pieces, []);
}

// 1. posesAt, footprint, moveMatrix
for (let iter = 0; iter < 400; iter++) {
  const range = pick(RANGES);
  const pieces = makePieces(pick(COUNTS), range);
  const a = makeScene(pieces, range, rnd());
  const b = makeScene(pieces, range, rnd());
  for (const t of T_LIST) {
    const got = posesAt(a, b, t);
    answers++;
    same(`posesAt ${iter} t=${t}`, got, posesAtTs(a, b, t));
    same(`posesAt main ${iter} t=${t}`, got, main.posesAt(a, b, t));
  }
  for (const p of pieces) {
    const pose = { x: coord(range), y: coord(range), deg: angle() };
    const got = footprint(p, pose);
    answers++;
    same(`footprint ${iter} ${p.id}`, got, footprintTs(p, pose));
    same(`footprint main ${iter} ${p.id}`, got, main.footprint(p, pose));
    const q = { x: coord(range), y: coord(range), deg: angle() };
    same(`moveMatrix ${iter}`, moveMatrix(pose, q), moveMatrixTs(pose, q));
    same(`moveMatrix main ${iter}`, moveMatrix(pose, q), main.moveMatrix(pose, q));
  }
}

// 2. overlap: random footprints, touching edges, identical, nested, degenerate
for (let iter = 0; iter < 2000; iter++) {
  const range = pick(RANGES);
  const pa = makePieces(1, range)[0];
  const pb = makePieces(1, range)[0];
  const qa = footprintTs(pa, { x: coord(range), y: coord(range), deg: angle() });
  const qb = footprintTs(pb, { x: coord(range), y: coord(range), deg: angle() });
  const got = overlap(qa, qb);
  answers++;
  same(`overlap ${iter}`, got, overlapTs(qa, qb));
  same(`overlap main ${iter}`, got, main.overlap(qa, qb));
}
{
  const sq = (x: number, y: number, s: number): Pt[] => [
    { x, y },
    { x: x + s, y },
    { x: x + s, y: y + s },
    { x, y: y + s },
  ];
  const cases: [Pt[], Pt[]][] = [
    [sq(0, 0, 10), sq(10, 0, 10)], // touching edges
    [sq(0, 0, 10), sq(10, 10, 10)], // touching corners
    [sq(0, 0, 10), sq(0, 0, 10)], // identical
    [sq(0, 0, 10), sq(2, 2, 3)], // nested
    [sq(0, 0, 10), sq(20, 0, 10)], // apart
    [sq(0, 0, 0), sq(0, 0, 10)], // zero-size
    [sq(NaN, 0, 10), sq(0, 0, 10)], // NaN
    [[], sq(0, 0, 10)], // empty
    [[{ x: 1, y: 1 }], [{ x: 1, y: 1 }]], // one point
  ];
  for (const [a, b] of cases) {
    answers++;
    same("overlap case", overlap(a, b), overlapTs(a, b));
    same("overlap main case", overlap(a, b), main.overlap(a, b));
  }
}

// 3. clashesAt and sweep over pieces in scenes
for (let iter = 0; iter < 300; iter++) {
  const range = pick(RANGES);
  const pieces = makePieces(pick(COUNTS.concat([40])), range);
  const a = makeScene(pieces, range, rnd());
  const b = makeScene(pieces, range, rnd());
  for (const t of T_LIST) {
    const got = clashesAt(a, b, pieces, t);
    answers++;
    clashes += got.length;
    same(`clashesAt ${iter} t=${t}`, got, clashesAtTs(a, b, pieces, t));
    same(`clashesAt main ${iter} t=${t}`, got, main.clashesAt(a, b, pieces, t));
  }
  for (const steps of STEP_LIST) {
    const got = sweep(a, b, pieces, steps);
    answers++;
    clashes += got.length;
    same(`sweep ${iter} steps=${steps}`, got, sweepTs(a, b, pieces, steps));
    same(`sweep main ${iter} steps=${steps}`, got, main.sweep(a, b, pieces, steps));
  }
  same(`sweep default ${iter}`, sweep(a, b, pieces), main.sweep(a, b, pieces));
}

// 4. spikes (stage frames at a few places and turns)
for (let iter = 0; iter < 300; iter++) {
  const range = pick(RANGES);
  const pieces = makePieces(pick(COUNTS), range);
  const scene = makeScene(pieces, range, rnd());
  const frame = { x: coord(range), y: coord(range), upDeg: pick([90, 0, 270, 45, angle()]) };
  const got = spikes(scene, pieces, frame);
  answers++;
  same(`spikes ${iter}`, got, spikesTs(scene, pieces, frame));
  same(`spikes main ${iter}`, got, main.spikes(scene, pieces, frame));
}

// 5. rectangleOf: rectangles turned, jittered, other quadrilaterals, wrong counts, wantW absent, exact and NaN
for (let iter = 0; iter < 3000; iter++) {
  const range = pick(RANGES);
  const piece = makePieces(1, range)[0];
  const pts = footprintTs(piece, { x: coord(range), y: coord(range), deg: angle() });
  const jitter = rnd() < 0.3 ? rnd() * 2 : 0;
  const cornered = pts.map((p) => ({ x: p.x + (rnd() * 2 - 1) * jitter, y: p.y + (rnd() * 2 - 1) * jitter }));
  const shapes: Pt[][] = [pts, cornered, pts.slice(0, 3), pts.concat([pts[0]]), [], [pts[0], pts[0], pts[0], pts[0]]];
  const wants: (number | undefined)[] = [undefined, piece.w, piece.h, rnd() * 3000, NaN];
  for (const shape of shapes) {
    for (const w of wants) {
      const got = rectangleOf(shape, w);
      answers++;
      same(`rectangleOf ${iter}`, got, rectangleOfTs(shape, w));
      same(`rectangleOf main ${iter}`, got, main.rectangleOf(shape, w));
    }
  }
}

console.log(`${compared} comparisons, ${answers} routed answers, ${clashes} clashes among them, ${failures} differences`);

// Timing: best of 3 warm runs in Node, TypeScript (wasm handed back) against the module.
function timeIt(label: string, run: () => void, reps: number): void {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) run();
    best = Math.min(best, performance.now() - t0);
  }
  console.log(`${label}: ${((best / reps) * 1000).toFixed(2)} µs per call`);
}

{
  const range = 4000;
  const pieces = makePieces(40, range);
  const a = makeScene(pieces, range, 1);
  const b = makeScene(pieces, range, 1);
  const frame = { x: 0, y: 0, upDeg: 90 };
  // The module-off path: the same arguments through the TypeScript bodies.
  const rounds = 20;
  timeIt("sweep 40 pieces, TypeScript", () => sweepTs(a, b, pieces), rounds);
  timeIt("sweep 40 pieces, module", () => sweep(a, b, pieces), rounds);
  timeIt("clashesAt one scrub step, 40 pieces, TypeScript", () => clashesAtTs(a, b, pieces, 0.5), 200);
  timeIt("clashesAt one scrub step, 40 pieces, module", () => clashesAt(a, b, pieces, 0.5), 200);
  timeIt("posesAt 40 pieces, TypeScript", () => posesAtTs(a, b, 0.5), 2000);
  timeIt("posesAt 40 pieces, module", () => posesAt(a, b, 0.5), 2000);
  timeIt("spikes 40 pieces, TypeScript", () => spikesTs(a, pieces, frame), 500);
  timeIt("spikes 40 pieces, module", () => spikes(a, pieces, frame), 500);
  const p0 = footprintTs(pieces[0], { x: 1, y: 2, deg: 33 });
  const p1 = footprintTs(pieces[1], { x: 40, y: 90, deg: 12 });
  timeIt("overlap, TypeScript", () => overlapTs(p0, p1), 20000);
  timeIt("overlap, module", () => overlap(p0, p1), 20000);
}

if (failures > 0) {
  console.log(`${failures} differences`);
  process.exit(1);
}
console.log("transitionsWasm.check: all equal");
