// Checks site.wasm's road builders (the Rust in ../rust/src/road_shapes.rs, module 9, ops 901 to 904) against the
// TypeScript they replace (roadShapes.ts's straightRoadTs, curvedRoadTs, teeRoadTs and polyRoadTs), the same values to
// the bit: made-up sizes (zero, negative, NaN, infinite, tiny, ordinary, large) for every option and kind, sweeps from
// zero through a whole turn, tee curbs as wide as the fillets, and made-up paths (none, one point, two, many, collinear,
// repeated, negative, tiny, huge, open and closed). Each case must be answered by the module (wasm.strict does not hand
// it back) and must match the TypeScript, nulls included. Then times the TypeScript against the module on a typical
// object. Run from web/:
//   npx tsx packages/site/src/roadShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { flatPts2 } from "./siteModelShapes.ts";
import {
  curvedRoad,
  curvedRoadTs,
  polyRoad,
  polyRoadTs,
  roadPlanOf,
  straightRoad,
  straightRoadTs,
  teeRoad,
  teeRoadTs,
  type RoadPlan,
} from "./roadShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handed = 0;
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

/** Two values the same to the bit (NaN and -0 included), arrays and objects with the same keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Made-up sizes: mostly ordinary, sometimes zero, negative, tiny, large, NaN or infinite. */
function size(r: () => number, lo: number, hi: number): number {
  const pick = r();
  if (pick < 0.05) return 0;
  if (pick < 0.1) return -(lo + r() * hi);
  if (pick < 0.13) return 1e-9 + r() * 1e-7;
  if (pick < 0.16) return 1e6 * (1 + r());
  if (pick < 0.17) return NaN;
  if (pick < 0.175) return Infinity;
  return lo + r() * (hi - lo);
}

function randomPath(r: () => number): Pt[] {
  const kind = Math.floor(r() * 9);
  const n = [0, 1, 2, 3, 4, 6, 10, 2, 5][kind]!;
  const pts: Pt[] = [];
  const scale = r() < 0.1 ? 1e-7 : r() < 0.1 ? 1e5 : 10 + r() * 40;
  for (let i = 0; i < n; i++) {
    if (kind === 6) pts.push({ x: i * scale * 0.5, y: 0 }); // collinear
    else if (kind === 7 && i > 0) pts.push(pts[0]!); // repeated
    else pts.push({ x: (r() - 0.3) * scale, y: (r() - 0.6) * scale });
  }
  if (kind === 5 && pts.length > 1) pts.push({ ...pts[1]! }); // repeated corner
  return pts;
}

/** One case: a builder's answer as the TypeScript gives it, and the module's own answer for the same input. */
function runCase(what: string, routed: unknown, ts: RoadPlan | null, op: number, args: unknown[]): void {
  cases++;
  check(same(routed, ts), `${what}: the routed builder matches its TypeScript`);
  let raw: unknown;
  try {
    raw = wasm.strict(op, args);
  } catch {
    handed++;
    return;
  }
  check(same(roadPlanOf(raw), ts), `${what}: module matches its TypeScript`);
  if (ts && (ts.paving.length || ts.curbs.length || ts.bands.length || ts.edges.length || ts.joints.length || ts.loci.length)) nonEmpty++;
}

// straightRoad: length, paving, curb, joints
const LENGTHS = [0, 1e-9, 0.5, 12, 30, -4, NaN, Infinity];
const PAVINGS = [0, 3, 6.5, -1];
const CURBS = [0, 0.2, 1.5, -0.1];
for (const length of LENGTHS)
  for (const paving of PAVINGS)
    for (const curb of CURBS)
      for (const joints of [false, true]) {
        const what = `straight ${length}/${paving}/${curb}/${joints}`;
        runCase(what, straightRoad(length, paving, curb, joints), straightRoadTs(length, paving, curb, joints), 901, [length, paving, curb, joints ? 1 : 0]);
      }

// curvedRoad: radius, width, curb, sweep, joints
const RADII = [0.5, 5, 12, 40, 0, -3];
const WIDTHS = [0, 2, 6, 15];
const CURVED_CURBS = [0, 0.2, 1];
const SWEEPS = [0, 45, -90, 90, 180, 270, 359.9, 360, -359, 1e-9, NaN];
for (const radius of RADII)
  for (const width of WIDTHS)
    for (const curb of CURVED_CURBS)
      for (const sweep of SWEEPS)
        for (const joints of [false, true]) {
          const what = `curved ${radius}/${width}/${curb}/${sweep}/${joints}`;
          runCase(what, curvedRoad(radius, width, curb, sweep, joints), curvedRoadTs(radius, width, curb, sweep, joints), 902, [
            radius,
            width,
            curb,
            sweep,
            joints ? 1 : 0,
          ]);
        }

// teeRoad: radius, throat, gutter, curb, gutterCurb, joints
for (const radius of [0.5, 4, 8, 0])
  for (const throat of [2, 6, 0])
    for (const gutter of [3, 10, -1])
      for (const curb of [0, 0.3, 4, 9])
        for (const gutterCurb of [false, true])
          for (const joints of [false, true]) {
            const what = `tee ${radius}/${throat}/${gutter}/${curb}/${gutterCurb}/${joints}`;
            runCase(what, teeRoad(radius, throat, gutter, curb, gutterCurb, joints), teeRoadTs(radius, throat, gutter, curb, gutterCurb, joints), 903, [
              radius,
              throat,
              gutter,
              curb,
              gutterCurb ? 1 : 0,
              joints ? 1 : 0,
            ]);
          }

// polyRoad: fixed paths: none, one point, two, a square, a closed octagon, collinear, repeated corners
const fixedPaths: { path: Pt[]; closed: boolean }[] = [
  { path: [], closed: false },
  { path: [{ x: 0, y: 0 }], closed: false },
  { path: [{ x: 0, y: 0 }, { x: 12, y: 0 }], closed: false },
  { path: [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 12, y: 9 }, { x: 0, y: 9 }], closed: true },
  { path: [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 12, y: 9 }], closed: false },
  { path: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 9, y: 0 }, { x: 15, y: 0 }], closed: false },
  { path: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 6 }], closed: false },
  { path: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ x: 10 * Math.cos(i * 0.785), y: 10 * Math.sin(i * 0.785) })), closed: true },
  { path: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 0, y: 1 }], closed: true },
];
for (const { path, closed } of fixedPaths)
  for (const paving of [0, 3, 6])
    for (const curb of [0, 0.4, 1.2])
      for (const joints of [false, true]) {
        runCase(`poly fixed ${path.length}/${closed}/${paving}/${curb}/${joints}`, polyRoad(path, closed, paving, curb, joints), polyRoadTs(path, closed, paving, curb, joints), 904, [
          flatPts2(path),
          closed ? 1 : 0,
          paving,
          curb,
          joints ? 1 : 0,
        ]);
      }

// random paths and random sizes
for (let seed = 1; seed <= 1500; seed++) {
  const r = prng(seed * 7919);
  const path = randomPath(r);
  const closed = r() < 0.4;
  const paving = size(r, 0.5, 8);
  const curb = r() < 0.3 ? 0 : size(r, 0.05, 2);
  const joints = r() < 0.5;
  runCase(`poly random seed ${seed}`, polyRoad(path, closed, paving, curb, joints), polyRoadTs(path, closed, paving, curb, joints), 904, [
    flatPts2(path),
    closed ? 1 : 0,
    paving,
    curb,
    joints ? 1 : 0,
  ]);
}
for (let seed = 1; seed <= 1500; seed++) {
  const r = prng(seed * 104729);
  const kind = Math.floor(r() * 3);
  if (kind === 0) {
    const [l, p, c, j] = [size(r, 1, 40), size(r, 0.5, 9), size(r, 0, 2), r() < 0.5] as const;
    runCase(`straight random seed ${seed}`, straightRoad(l, p, c, j), straightRoadTs(l, p, c, j), 901, [l, p, c, j ? 1 : 0]);
  } else if (kind === 1) {
    const [rad, w, c, s] = [size(r, 1, 40), size(r, 0.5, 9), size(r, 0, 2), size(r, 1, 360) * (r() < 0.2 ? -1 : 1)] as const;
    const j = r() < 0.5;
    runCase(`curved random seed ${seed}`, curvedRoad(rad, w, c, s, j), curvedRoadTs(rad, w, c, s, j), 902, [rad, w, c, s, j ? 1 : 0]);
  } else {
    const [rad, t, g, c] = [size(r, 1, 12), size(r, 0.5, 9), size(r, 1, 9), size(r, 0, 12)] as const;
    const gc = r() < 0.5;
    const j = r() < 0.5;
    runCase(`tee random seed ${seed}`, teeRoad(rad, t, g, c, gc, j), teeRoadTs(rad, t, g, c, gc, j), 903, [rad, t, g, c, gc ? 1 : 0, j ? 1 : 0]);
  }
}

console.log(`road module cases: ${cases}, non-empty: ${nonEmpty}, handed back: ${handed}`);
check(handed === 0, "no case handed back to TypeScript");

// timing: a typical object, TypeScript and module (a 30 m square poly road, paving 6 m, curb 0.3 m, and a quarter curve)
const square: Pt[] = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 30 }, { x: 0, y: 30 }];
function time(run: () => unknown): number {
  for (let i = 0; i < 20; i++) run();
  const reps = 200;
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) run();
  return (performance.now() - t0) / reps;
}
const polyTs = time(() => polyRoadTs(square, true, 6, 0.3, true));
const polyMod = time(() => polyRoad(square, true, 6, 0.3, true));
console.log(`timing poly road (ms per call, 30 m square, paving 6, curb 0.3, joints): TypeScript ${polyTs.toFixed(4)}, module ${polyMod.toFixed(4)}`);
const curveTs = time(() => curvedRoadTs(20, 6, 0.3, 90, true));
const curveMod = time(() => curvedRoad(20, 6, 0.3, 90, true));
console.log(`timing curved road (ms per call, radius 20, width 6, curb 0.3, quarter turn, joints): TypeScript ${curveTs.toFixed(4)}, module ${curveMod.toFixed(4)}`);

if (failures) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("roadShapes wasm ok");
