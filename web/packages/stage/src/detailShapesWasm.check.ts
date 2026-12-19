// Checks stage.wasm (the Rust in ../rust, module 0: detail.rs, ops 1, 2, 3, 6, 7 and 11) against detailShapes.ts's TypeScript
// bodies (breakLineTs and so on): the same values to the bit, on seeded made-up lines, bands, outlines and rows: lines
// from nothing to very long, zero and negative sizes, every insulation side, courses and units from tiny to large, and
// point sets of 0 to 12 points at the origin and far away. Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/detailShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  battLoopsTs,
  breakLineTs,
  plantRowTs,
  placed,
  placedTs,
  flatPts,
  ptsOfFlat,
  unitCourses,
  unitsOfFlat,
  rigidInsulationTs,
  unitCoursesTs,
  type InsulationSide,
  type UnitCourse,
} from "./detailShapes.ts";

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

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

const HANDED: symbol = Symbol("handed");
/** A strict call's answer, or HANDED when the module hands its input to the TypeScript. */
function strictOr(op: number, input: unknown[]): unknown {
  try {
    return wasm.strict(op, input);
  } catch (err) {
    if (err instanceof HandedToTypeScript) return HANDED;
    throw err;
  }
}

const SIDES: InsulationSide[] = ["left", "centre", "right"];
const SIDE_INDEX: Record<InsulationSide, number> = { left: 0, centre: 1, right: 2 };

/** One made-up point: the origin, far away, or a spread of the given size. */
function pointOf(rand: () => number, size: number): Pt {
  const r = (a: number, b: number) => a + rand() * (b - a);
  const k = rand();
  if (k < 0.08) return { x: 0, y: 0 };
  if (k < 0.14) return { x: r(1e6, 9e6), y: r(-9e6, -1e6) };
  return { x: r(-size, size), y: r(-size, size) };
}

/** A line's end (sometimes the same point as the start, for zero length). */
function endOf(rand: () => number, a: Pt, size: number): Pt {
  return rand() < 0.06 ? { x: a.x, y: a.y } : pointOf(rand, size);
}

const TS_NAMES = ["breakLine", "battLoops", "rigidInsulation", "placed", "unitCourses", "plantRow"] as const;

for (let seed = 1; seed <= 2000; seed++) {
  const rand = prng(seed * 7919);
  const r = (a: number, b: number) => a + rand() * (b - a);
  const size = rand() < 0.1 ? 1e5 : rand() < 0.2 ? 5 : 3000;
  const a = pointOf(rand, size);
  const b = endOf(rand, a, size);
  // a size or a thickness: zero, negative, small, or the usual few hundred mm
  const thick = rand() < 0.05 ? 0 : rand() < 0.04 ? -r(1, 40) : rand() < 0.3 ? r(0.5, 5) : r(5, 300);
  const side = SIDES[Math.floor(rand() * 3)]!;

  // breakLine(a, b, size)
  {
    const want = breakLineTs(a, b, thick);
    cases++;
    if (want && want.length) nonEmpty++;
    const got = strictOr(1, [[a.x, a.y], [b.x, b.y], thick]);
    if (got === HANDED) handed++;
    else check(same(got, want), `breakLine seed ${seed}`);
  }

  // battLoops(a, b, thickness, side); a run past 2000 thicknesses long is left out, as the TypeScript would build
  // millions of points for it
  const longRun = thick > 0 && Math.hypot(a.x - b.x, a.y - b.y) / thick > 2000;
  if (!longRun) {
    const want = battLoopsTs(a, b, thick, side);
    cases++;
    if (want && want.length) nonEmpty++;
    const got = strictOr(2, [[a.x, a.y], [b.x, b.y], thick, SIDE_INDEX[side]]);
    if (got === HANDED) handed++;
    else check(same(got, want), `battLoops seed ${seed}`);
  }

  // rigidInsulation(a, b, thickness, side)
  if (!longRun) {
    const want = rigidInsulationTs(a, b, thick, side);
    cases++;
    if (want) nonEmpty++;
    const got = strictOr(3, [[a.x, a.y], [b.x, b.y], thick, SIDE_INDEX[side]]);
    if (got === HANDED) handed++;
    else check(same(got, want), `rigidInsulation seed ${seed}`);
  }

  // placed(pts, at, angle)
  {
    const n = Math.floor(rand() * 13);
    const pts: Pt[] = Array.from({ length: n }, () => pointOf(rand, size));
    const at = pointOf(rand, size);
    const angle = rand() < 0.3 ? 0 : rand() < 0.2 ? [Math.PI / 2, Math.PI, -Math.PI / 4, 2 * Math.PI][Math.floor(rand() * 4)]! : r(-7, 7);
    const want = placedTs(pts, at, angle);
    cases++;
    if (want.length) nonEmpty++;
    const got = strictOr(6, [flatPts(pts), [at.x, at.y], angle]);
    if (got === HANDED) handed++;
    else check(same(ptsOfFlat(got as Float64Array), want), `placed seed ${seed}`);
  }

  // unitCourses(a, b, c)
  {
    const c: UnitCourse = {
      length: rand() < 0.08 ? 0 : rand() < 0.1 ? r(0.5, 2) : rand() < 0.5 ? 215 : r(20, 900),
      height: rand() < 0.05 ? 0 : rand() < 0.1 ? r(0.5, 3) : rand() < 0.5 ? 65 : r(10, 300),
      joint: rand() < 0.2 ? 0 : rand() < 0.5 ? 10 : r(0, 40),
      courses: rand() < 0.05 ? 0 : rand() < 0.3 ? r(1, 3.9) : Math.floor(r(1, 40)),
    };
    const want = unitCoursesTs(a, b, c);
    cases++;
    if (want && want.length) nonEmpty++;
    const got = strictOr(7, [[a.x, a.y], [b.x, b.y], c.length, c.height, c.joint, c.courses]);
    if (got === HANDED) handed++;
    else check(same(got === null ? null : unitsOfFlat(got as Float64Array), want), `unitCourses seed ${seed}`);
  }

  // plantRow(a, b, spacing)
  {
    const spacing = rand() < 0.05 ? 0 : rand() < 0.1 ? r(0.5, 3) : r(40, 900);
    const want = plantRowTs(a, b, spacing);
    cases++;
    if (want && want.length) nonEmpty++;
    const got = strictOr(11, [[a.x, a.y], [b.x, b.y], spacing]);
    if (got === HANDED) handed++;
    else check(same(got, want), `plantRow seed ${seed}`);
  }
}

// Timing: the TypeScript against the module, on a 6 m wall of 215 by 65 bricks and a 200-point row
const wall = { length: 215, height: 65, joint: 10, courses: 40 };
const from = { x: 100, y: 200 };
const to = { x: 6100, y: 200 };
const pts = Array.from({ length: 200 }, (_, i) => ({ x: Math.cos(i) * 500, y: Math.sin(i) * 500 }));
const time = (f: () => unknown): number => {
  f();
  const t0 = performance.now();
  for (let n = 0; n < 2000; n++) f();
  return (performance.now() - t0) / 2000;
};
const tsWall = time(() => unitCoursesTs(from, to, wall));
const wasmWall = time(() => unitCourses(from, to, wall));
const tsPlaced = time(() => placedTs(pts, { x: 10, y: 20 }, 0.7));
const wasmPlaced = time(() => placed(pts, { x: 10, y: 20 }, 0.7));
console.log(`timing, unitCourses 6 m wall: ${(tsWall * 1000).toFixed(2)} µs TypeScript, ${(wasmWall * 1000).toFixed(2)} µs module`);
console.log(`timing, placed 200 points: ${(tsPlaced * 1000).toFixed(2)} µs TypeScript, ${(wasmPlaced * 1000).toFixed(2)} µs module`);

console.log(`cases ${cases} (${TS_NAMES.length} functions), non-empty ${nonEmpty}, handed to TypeScript ${handed}, failures ${failures}`);
if (failures) process.exit(1);
