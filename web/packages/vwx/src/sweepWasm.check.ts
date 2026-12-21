// Checks pathFrames (op 870) and sweepFaces (op 872, vwx/rust/src/edit_sweep.rs) against pathFramesTs and sweepFacesTs (the
// TypeScript bodies in sweep.ts), to the bit: made-up paths of 0 to 12 points in 3D (repeated points, points on a line,
// points with NaN, runs that double back, closed and open, lock plane on and off), profiles of 3 to 9 points (convex and
// not), and scales of 0, 0.5, 1, 2 and 3.5. Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/sweepWasm.check.ts </dev/null
// (SWEEP_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { pathFrames, pathFramesTs, sweepFaces, sweepFacesTs } from "./sweep.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.SWEEP_ROUNDS ?? 20000);

const rnd = rng(870);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const COORDS = [0, 1, -1, 2, 0.5, 10, -37.25, 1e-9, NaN, 100];
const SCALES = [0, 0.5, 1, 2, 3.5];

let failures = 0;
const shown: string[] = [];
const counts = { paths: 0, sweeps: 0, sweepMessages: 0, handedOver: 0, faces: 0 };
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};

/** Calls the module strictly: a hand-over to the TypeScript counts as handed over, not as an answer. */
function strict(op: number, args: unknown[]): { value: unknown } | "handed" {
  try {
    return { value: wasm.strict(op, args) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) return "handed";
    throw e;
  }
}

function randomPath(m: number): number[][] {
  const pts: number[][] = [];
  for (let i = 0; i < m; i++) {
    const r = rnd();
    if (i > 0 && r < 0.1) pts.push([...pts[i - 1]]);
    else if (i > 1 && r < 0.25) {
      // on the line through the last two
      const a = pts[i - 2];
      const b = pts[i - 1];
      const t = pick([0.5, 2, -1, 3]);
      pts.push([0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * t));
    } else if (i > 1 && r < 0.35) {
      // doubling back: the run before reversed
      const a = pts[i - 2];
      const b = pts[i - 1];
      pts.push([0, 1, 2].map((k) => b[k] + (b[k] - a[k]) * 0.3));
    } else pts.push([pick(COORDS), pick(COORDS), rnd() < 0.5 ? 0 : pick(COORDS) * (rnd() < 0.5 ? 1 : 7)]);
  }
  return pts;
}

function randomRing(): number[] {
  const k = 3 + Math.floor(rnd() * 7);
  const ring: number[] = [];
  const convex = rnd() < 0.5;
  for (let i = 0; i < k; i++) {
    const a = (2 * Math.PI * i) / k;
    const rad = convex ? 5 : 3 + rnd() * 6;
    ring.push(Math.cos(a) * rad, Math.sin(a) * rad);
  }
  return ring;
}

function pathCheck(label: string, path: number[][], closed: boolean, lock: boolean): void {
  // no points: pathFrames stays TypeScript (its segs is -1 there, the module's 0), and a closed one throws in pathFramesTs
  if (path.length === 0) return;
  counts.paths++;
  const want = pathFramesTs(path, closed, lock);
  const got = strict(870, [path, closed, lock]);
  if (got === "handed") counts.handedOver++;
  else {
    const d = differ(got.value, want);
    if (d) fail(`${label} (pathFrames, op 870): ${d}`);
  }
  const d2 = differ(pathFrames(path, closed, lock), want);
  if (d2) fail(`${label} (routed pathFrames): ${d2}`);
}

function sweepCheck(label: string, ring: number[], path: number[][], closed: boolean, scale: number, lock: boolean): void {
  counts.sweeps++;
  const want = sweepFacesTs(ring, path, closed, scale, lock);
  if (typeof want === "string") counts.sweepMessages++;
  const got = strict(872, [ring, path, closed, scale, lock]);
  if (got === "handed") counts.handedOver++;
  else {
    if (Array.isArray(want)) counts.faces += want.length;
    const d = differ(got.value, want);
    if (d) fail(`${label} (sweepFaces, op 872): ${d}`);
  }
  const d2 = differ(sweepFaces(ring, path, closed, scale, lock), want);
  if (d2) fail(`${label} (routed sweepFaces): ${d2}`);
}

for (let i = 0; i < ROUNDS; i++) {
  const m = Math.floor(rnd() * 13);
  const path = randomPath(m);
  const closed = rnd() < 0.5;
  const lock = rnd() < 0.5;
  pathCheck(`path ${i} (${m} points, closed ${closed}, lock ${lock})`, path, closed, lock);
  sweepCheck(`sweep ${i} (${m} points, closed ${closed}, lock ${lock})`, randomRing(), path, closed, pick(SCALES), lock);
}

// the cases the editor meets: a square of runs swept round, a helix-like open run, a path that folds back, one point
const SQUARE = [
  [0, 0, 0],
  [100, 0, 0],
  [100, 100, 0],
  [0, 100, 0],
];
const SQUARE_RING = [-5, -5, 5, -5, 5, 5, -5, 5];
for (const closed of [true, false]) {
  for (const lock of [true, false]) {
    pathCheck(`square closed ${closed} lock ${lock}`, SQUARE, closed, lock);
    for (const scale of SCALES) sweepCheck(`square closed ${closed} lock ${lock} scale ${scale}`, SQUARE_RING, SQUARE, closed, scale, lock);
  }
}
const CLIMB = [
  [0, 0, 0],
  [10, 0, 10],
  [20, 5, 30],
  [20, 5, 60],
];
sweepCheck("climb, lock", SQUARE_RING, CLIMB, false, 1, true);
sweepCheck("climb, no lock", SQUARE_RING, CLIMB, false, 1, false);
sweepCheck("one point, open", SQUARE_RING, [[1, 2, 3]], false, 1, true);
sweepCheck("no points", SQUARE_RING, [], true, 1, true);
sweepCheck("folds back", SQUARE_RING, [[0, 0, 0], [10, 0, 0], [0, 0, 0]], false, 1, true);
sweepCheck("empty ring", [], SQUARE, true, 1, true);
pathCheck("no points", [], false, true);

// the time of both sides, warm, on a long path and a profile of 8
const time = (f: () => unknown): number => {
  for (let i = 0; i < 200; i++) f();
  const t0 = performance.now();
  for (let i = 0; i < 4000; i++) f();
  return ((performance.now() - t0) * 1000) / 4000;
};
const LONG = Array.from({ length: 100 }, (_, i) => [Math.cos(i * 0.3) * 50 + i, Math.sin(i * 0.3) * 40, i * 0.5]);
const RING8 = Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4) * 4, Math.sin((i * Math.PI) / 4) * 4]).flat();
console.log(
  `  pathFrames, 100 points (us a call, warm): ${time(() => pathFramesTs(LONG, false, true)).toFixed(2)} TS / ${time(() => pathFrames(LONG, false, true)).toFixed(2)} routed`,
);
console.log(
  `  sweepFaces, 8-point profile, 100 points (us a call, warm): ${time(() => sweepFacesTs(RING8, LONG, false, 1, true)).toFixed(2)} TS / ${time(() => sweepFaces(RING8, LONG, false, 1, true)).toFixed(2)} routed`,
);

for (const s of shown) console.log(`FAIL ${s}`);
console.log(
  `sweepWasm: compared ${counts.paths} paths and ${counts.sweeps} sweeps with the module (${counts.faces} faces, ${counts.sweepMessages} sweeps answered with a message), ${counts.handedOver} handed over`,
);
console.log(failures ? `sweepWasm: ${failures} failures` : "sweepWasm: all match");
if (failures) process.exit(1);
