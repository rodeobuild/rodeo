// Checks site.wasm's parking builders (the Rust in ../rust/src/parking_shapes.rs, module 12, ops 1201 and 1202) against the
// TypeScript they replace (parkingShapes.ts's parkingAlongPathTs and parkingAreaTs), the same values to the bit: made-up
// paths (none, one point, closed and open, collinear, repeated corners, zigzags) with every side choice and numbering,
// and made-up areas (rectangles, triangles, L shapes, random polygons, degenerate outlines) under row angles, lanes,
// space angles of zero, negative, acute, right and over a right angle, with and without stripes, perimeters and
// numbering. Each case must be answered by the module (wasm.strict does not hand it back) and must match the TypeScript,
// messages included; the module's stall places and angles are checked against the numbers the TypeScript writes. The two
// size bounds (a run of too many spaces, an area of too many candidates) are cases too. Then times the TypeScript
// against the module on typical objects. Run from web/:
//   npx tsx packages/site/src/parkingShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { flatPts2 } from "./siteModelShapes.ts";
import { polylinesOf } from "./curbShapes.ts";
import { parkingAlongPath, parkingAlongPathTs, parkingArea, parkingAreaTs, upright, type AlongPath, type Area, type ParkingPlan } from "./parkingShapes.ts";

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

/** Made-up sizes: mostly ordinary, sometimes zero, negative, tiny or large. */
function size(r: () => number, lo: number, hi: number): number {
  const pick = r();
  if (pick < 0.05) return 0;
  if (pick < 0.1) return -(lo + r() * hi);
  if (pick < 0.13) return 1e-9 + r() * 1e-7;
  if (pick < 0.16) return 1e4 * (1 + r());
  return lo + r() * (hi - lo);
}

function randomPath(r: () => number, maxN = 8): Pt[] {
  const kind = Math.floor(r() * 6);
  const n = Math.floor(r() * (maxN + 1));
  const scale = r() < 0.1 ? 1e-6 : r() < 0.1 ? 1e4 : 5 + r() * 60;
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    if (kind === 1) pts.push({ x: i * scale * 0.5, y: 0 }); // collinear
    else if (kind === 2 && i > 0) pts.push({ ...pts[i - 1]! }); // repeated
    else if (kind === 3) pts.push({ x: (i % 2) * scale, y: i * scale * 0.4 }); // zigzag
    else pts.push({ x: (r() - 0.4) * scale, y: (r() - 0.5) * scale });
  }
  return pts;
}

function randomAlong(r: () => number): AlongPath {
  return {
    width: size(r, 1, 4),
    length: size(r, 2, 7),
    left: r() < 0.7,
    right: r() < 0.6,
    numbering: r() < 0.5,
    startAt: r() < 0.2 ? 0.4 : Math.floor(r() * 50) + 1,
  };
}

function randomArea(r: () => number): Area {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  return {
    rowAngle: pick([0, 30, 90, -45, 200, 12.5]),
    lane: pick([0, 3, -1, 6]),
    width: size(r, 1.5, 3.5),
    length: size(r, 3, 6),
    spaceAngle: pick([0, -5, 20, 45, 60, 90, 120]),
    stripe: r() < 0.6,
    perimeter: r() < 0.5,
    numbering: r() < 0.5,
    startAt: r() < 0.2 ? 2.6 : Math.floor(r() * 30) + 1,
  };
}

function randomOutline(r: () => number): Pt[] {
  const kind = Math.floor(r() * 5);
  const w = size(r, 8, 60);
  const h = size(r, 6, 40);
  if (kind === 0) return [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
  if (kind === 1) return [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w / 3, y: h }];
  if (kind === 2) return [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h / 3 }, { x: w / 3, y: h / 3 }, { x: w / 3, y: h }, { x: 0, y: h }];
  if (kind === 3) return randomPath(r, 7);
  return [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: 0 }];
}

// ---- along a path ----
function runAlong(path: Pt[], closed: boolean, p: AlongPath, h: number, what: string): void {
  cases++;
  const ts = parkingAlongPathTs(path, closed, p, h);
  check(same(parkingAlongPath(path, closed, p, h), ts), `${what}: parkingAlongPath() matches parkingAlongPathTs`);
  let raw: unknown;
  try {
    raw = wasm.strict(1201, [flatPts2(path), closed ? 1 : 0, p.width, p.length, p.left ? 1 : 0, p.right ? 1 : 0]);
  } catch {
    handed++;
    return;
  }
  const v = raw as [number, unknown, ArrayLike<number>];
  if (typeof ts === "string") {
    check(v[0] === 1 && v[1] === ts, `${what}: the message`);
    return;
  }
  const l = v[1] as [ArrayLike<number>, ArrayLike<number>];
  check(v[0] === 0 && same(polylinesOf(l[0], l[1]), ts.lines), `${what}: module matches parkingAlongPathTs (lines)`);
  check(v[2].length === 3 * ts.stalls, `${what}: the module's stall count`);
  if (p.numbering) {
    for (let i = 0; i < ts.stalls; i++) {
      const t = ts.texts[i]!;
      check(t.at.x === v[2][3 * i] && t.at.y === v[2][3 * i + 1] && t.angle === upright(v[2][3 * i + 2]!), `${what}: stall ${i} place and angle`);
    }
  }
  nonEmpty++;
}

const ALONG_PATHS: Pt[][] = [
  [],
  [{ x: 0, y: 0 }],
  [{ x: 0, y: 0 }, { x: 0, y: 0 }],
  [{ x: 0, y: 0 }, { x: 30, y: 0 }],
  [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 25 }],
  [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 25 }, { x: 0, y: 25 }],
  [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 9 }, { x: 2, y: 9 }],
  [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 9, y: 0 }, { x: 15, y: 0 }],
  [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 0, y: 3 }, { x: 8, y: 6 }],
];
for (const path of ALONG_PATHS)
  for (const closed of [false, true])
    for (const [left, right] of [
      [true, false],
      [false, true],
      [true, true],
      [false, false],
    ] as const)
      for (const width of [0, 2.5, 0.4])
        for (const numbering of [false, true])
          runAlong(path, closed, { width, length: 5, left, right, numbering, startAt: 3.7 }, 1.8, `along ${path.length}/${closed}/${left}/${right}/${width}/${numbering}`);
for (let seed = 1; seed <= 1200; seed++) {
  const r = prng(seed * 6007);
  runAlong(randomPath(r), r() < 0.4, randomAlong(r), size(r, 0.5, 3), `along random seed ${seed}`);
}
// a run that would hold more spaces than the total allows, both bodies
runAlong([{ x: 0, y: 0 }, { x: 100, y: 0 }], false, { width: 0.001, length: 5, left: true, right: false, numbering: false, startAt: 1 }, 1, "along run bound");

// ---- an area ----
function runArea(outline: Pt[], p: Area, h: number, what: string): void {
  cases++;
  const ts = parkingAreaTs(outline, p, h);
  check(same(parkingArea(outline, p, h), ts), `${what}: parkingArea() matches parkingAreaTs`);
  let raw: unknown;
  try {
    raw = wasm.strict(1202, [flatPts2(outline), p.rowAngle, p.lane, p.width, p.length, p.spaceAngle, p.stripe ? 1 : 0, p.numbering ? 1 : 0]);
  } catch {
    handed++;
    return;
  }
  const v = raw as [number, unknown, ArrayLike<number>];
  if (typeof ts === "string") {
    check(v[0] === 1 && v[1] === ts, `${what}: the message`);
    return;
  }
  const l = v[1] as [ArrayLike<number>, ArrayLike<number>];
  check(v[0] === 0 && same(polylinesOf(l[0], l[1]), ts.lines), `${what}: module matches parkingAreaTs (lines)`);
  check(v[2].length === 2 * ts.stalls, `${what}: the module's stall count`);
  if (p.numbering) {
    for (let i = 0; i < ts.stalls; i++) {
      const t = ts.texts[i]!;
      check(t.at.x === v[2][2 * i] && t.at.y === v[2][2 * i + 1], `${what}: stall ${i} place`);
    }
  }
  nonEmpty++;
}

const AREAS: Pt[][] = [
  [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }],
  [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 20, y: 50 }],
  [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 20 }, { x: 30, y: 20 }, { x: 30, y: 40 }, { x: 0, y: 40 }],
  [{ x: 0, y: 0 }, { x: 4, y: 0 }],
  [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 0 }],
];
for (const area of AREAS)
  for (const rowAngle of [0, 30, 90])
    for (const spaceAngle of [0, 45, 60, 90, 120])
      for (const stripe of [false, true])
        for (const numbering of [false, true])
          runArea(area, { rowAngle, lane: 6, width: 2.5, length: 5, spaceAngle, stripe, perimeter: true, numbering, startAt: 1 }, 1.8, `area ${area.length}/${rowAngle}/${spaceAngle}/${stripe}/${numbering}`);
for (let seed = 1; seed <= 1000; seed++) {
  const r = prng(seed * 8803);
  runArea(randomOutline(r), randomArea(r), size(r, 0.5, 3), `area random seed ${seed}`);
}
// an area whose candidate spaces would take too many tests: refused the same way in both bodies
runArea(AREAS[0]!.map((q) => ({ x: q.x * 5, y: q.y * 5 })), { rowAngle: 0, lane: 1, width: 1e-4, length: 5, spaceAngle: 90, stripe: true, perimeter: false, numbering: false, startAt: 1 }, 1, "area candidate bound");

console.log(`parking module cases: ${cases}, non-empty: ${nonEmpty}, handed back: ${handed}`);
check(handed === 0, "no case handed back to TypeScript");

// timing: typical objects (a 40 m path of two sides, stalls 2.5 m wide, 5 m long; and an 80 by 50 m area at 60 degrees)
const path: Pt[] = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }];
const along: AlongPath = { width: 2.5, length: 5, left: true, right: true, numbering: true, startAt: 1 };
function time(run: () => unknown): number {
  for (let i = 0; i < 20; i++) run();
  const reps = 200;
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) run();
  return (performance.now() - t0) / reps;
}
const aTs = time(() => parkingAlongPathTs(path, false, along, 1.8));
const aMod = time(() => parkingAlongPath(path, false, along, 1.8));
console.log(`timing parkingAlongPath (ms per call, 40 by 30 m path, both sides, numbered): TypeScript ${aTs.toFixed(3)}, module ${aMod.toFixed(3)}`);
const area: Pt[] = [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 50 }, { x: 0, y: 50 }];
const ar: Area = { rowAngle: 0, lane: 6, width: 2.5, length: 5, spaceAngle: 60, stripe: true, perimeter: true, numbering: true, startAt: 1 };
const bTs: number = time(() => parkingAreaTs(area, ar, 1.8)) as number;
const bMod: number = time(() => parkingArea(area, ar, 1.8)) as number;
console.log(`timing parkingArea (ms per call, 80 by 50 m, 60 degrees, numbered): TypeScript ${bTs.toFixed(3)}, module ${bMod.toFixed(3)}`);
const sample: ParkingPlan | string = parkingArea(area, ar, 1.8);
if (typeof sample !== "string") console.log(`typical area holds ${sample.stalls} spaces`);

if (failures) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("parkingShapes wasm ok");
