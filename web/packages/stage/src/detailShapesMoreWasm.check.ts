// Checks stage.wasm (the Rust in ../rust/src/detail_shapes.rs, module 0 ops 4, 5, 8, 9, 10, 12, 13, 14, 15) against the
// TypeScript bodies in detailShapes.ts (steelOutlineTs, lumberSectionTs, boltSideTs, weldSymbolTs, plantPlanTs, screwSideTs,
// nailSideTs, anchorSideTs, stippleDotsTs): the same values to the bit, on seeded made-up inputs: every steel shape and
// size (thicknesses that fit and that don't), lumber widths and depths of 0 up, fasteners from zero up to lengths shorter
// and longer than their minimums, weld symbols with each kind, side and all-round, plants of both styles, and stipple
// rectangles from empty to 2000 by 1000 mm with gradients. Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/detailShapesMoreWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  anchorSideTs,
  boltSideTs,
  lumberSectionTs,
  nailSideTs,
  plantPlanTs,
  screwSideTs,
  steelOutlineTs,
  stippleDotsTs,
  weldSymbolTs,
  type LumberMark,
  type PlantStyle,
  type WeldKind,
  type WeldSide,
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

/** Runs one op: the module's answer against the TypeScript's, counting the case, whether it is non-empty, and hand-offs. */
function compare(op: number, input: unknown[], want: unknown, label: string): void {
  cases++;
  if (want !== null && !(Array.isArray(want) && want.length === 0)) nonEmpty++;
  const got = strictOr(op, input);
  if (got === HANDED) handed++;
  else check(same(got, want), label);
}

const SHAPES = ["w", "c", "l", "t", "z", "i", "rt", "st", "rd"] as const;
const LUMBER: LumberMark[] = ["continuous", "blocking"];
const KINDS: WeldKind[] = ["fillet", "vgroove"];
const SIDES: WeldSide[] = ["arrow", "other", "both"];
const STYLES: PlantStyle[] = ["scalloped", "circle"];

const SEEDS = 1500;
for (let seed = 1; seed <= SEEDS; seed++) {
  const rand = prng(seed * 15485863);
  const r = (a: number, b: number) => a + rand() * (b - a);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  const a = { x: rand() < 0.1 ? 0 : r(-5000, 5000), y: rand() < 0.1 ? 0 : r(-5000, 5000) };
  const b = { x: rand() < 0.1 ? a.x : r(-5000, 5000), y: rand() < 0.1 ? a.y : r(-5000, 5000) };

  // steelOutline(shape, size): thicknesses that fit and that don't, zero sizes
  {
    const depth = rand() < 0.05 ? 0 : r(10, 900);
    const width = rand() < 0.05 ? 0 : r(10, 500);
    const web = rand() < 0.1 ? 0 : r(0.5, Math.max(1, Math.min(depth, width)) / 2.5);
    const flange = rand() < 0.1 ? 0 : r(0.5, Math.max(1, depth) / 3);
    const shape = pick(SHAPES);
    const want = steelOutlineTs(shape, { depth, width, web, flange });
    compare(4, [shape, [depth, width, web, flange]], want, `steelOutline seed ${seed}`);
  }

  // lumberSection(width, depth, mark)
  {
    const width = rand() < 0.1 ? 0 : r(-10, 300);
    const depth = rand() < 0.1 ? 0 : r(1, 400);
    const mark = pick(LUMBER);
    compare(5, [width, depth, mark], lumberSectionTs(width, depth, mark), `lumberSection seed ${seed}`);
  }

  // boltSide, screwSide, nailSide, anchorSide: from a to b, diameter d (lengths from none to long)
  {
    const diameter = rand() < 0.05 ? 0 : r(2, 30);
    const bb = rand() < 0.2 ? { x: a.x + r(0, 200), y: a.y } : b;
    compare(8, [[a.x, a.y], [bb.x, bb.y], diameter], boltSideTs(a, bb, diameter), `boltSide seed ${seed}`);
    compare(12, [[a.x, a.y], [bb.x, bb.y], diameter], screwSideTs(a, bb, diameter), `screwSide seed ${seed}`);
    compare(13, [[a.x, a.y], [bb.x, bb.y], diameter], nailSideTs(a, bb, diameter), `nailSide seed ${seed}`);
    compare(14, [[a.x, a.y], [bb.x, bb.y], diameter], anchorSideTs(a, bb, diameter), `anchorSide seed ${seed}`);
  }

  // weldSymbol(tip, elbow, kind, side, size, allAround)
  {
    const kind = pick(KINDS);
    const side = pick(SIDES);
    const size = rand() < 0.05 ? 0 : r(1, 25);
    const allAround = rand() < 0.4;
    compare(
      9,
      [[a.x, a.y], [b.x, b.y], kind, side, size, allAround ? 1 : 0],
      weldSymbolTs(a, b, kind, side, size, allAround),
      `weldSymbol seed ${seed}`,
    );
  }

  // plantPlan(at, spread, style)
  {
    const spread = rand() < 0.05 ? 0 : r(50, 6000);
    const style = pick(STYLES);
    compare(10, [[a.x, a.y], spread, style], plantPlanTs(a, spread, style), `plantPlan seed ${seed}`);
  }

  // stippleDots(a, b, perArea, gradient): from nothing to 2000 by 1000 mm
  {
    const sa = { x: r(-1000, 1000), y: r(-1000, 1000) };
    const sb = { x: sa.x + (rand() < 0.05 ? 0 : r(-2000, 2000)), y: sa.y + (rand() < 0.05 ? 0 : r(-1000, 1000)) };
    const perArea = rand() < 0.05 ? 0 : r(0.00002, 0.002);
    const gradient = rand() < 0.5;
    compare(15, [[sa.x, sa.y], [sb.x, sb.y], perArea, gradient ? 1 : 0], stippleDotsTs(sa, sb, perArea, gradient), `stippleDots seed ${seed}`);
  }
}

// Timing: the TypeScript against the module, a W shape, a bolt, a stipple of about 2000 dots (each call, warm, best of 50)
const timeIt = (f: () => unknown, reps: number): number => {
  f();
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    for (let n = 0; n < reps; n++) f();
    best = Math.min(best, (performance.now() - t0) / reps);
  }
  return best;
};
const tA = { x: 0, y: 0 };
const tB = { x: 2000, y: 1000 };
const size = { depth: 310, width: 205, web: 8, flange: 14 };
await wasm.use(null);
const tsSteel = timeIt(() => steelOutlineTs("w", size), 200);
const tsBolt = timeIt(() => boltSideTs(tA, tB, 16), 2000);
const tsStipple = timeIt(() => stippleDotsTs(tA, tB, 0.001, false), 200);
await wasm.use(bytes);
const modSteel = timeIt(() => strictOr(4, ["w", [310, 205, 8, 14]]), 200);
const modBolt = timeIt(() => strictOr(8, [[0, 0], [2000, 1000], 16]), 2000);
const modStipple = timeIt(() => strictOr(15, [[0, 0], [2000, 1000], 0.001, 0]), 200);

console.log(`detail shapes (ops 4, 5, 8 to 10, 12 to 15): ${cases} cases, ${nonEmpty} non-empty, ${handed} handed, ${failures} failures`);
console.log(
  `timing (ms per call): steelOutline W TypeScript ${tsSteel.toFixed(4)}, module ${modSteel.toFixed(4)}; ` +
    `boltSide TypeScript ${tsBolt.toFixed(4)}, module ${modBolt.toFixed(4)}; ` +
    `stippleDots 2000 dots TypeScript ${tsStipple.toFixed(4)}, module ${modStipple.toFixed(4)}`,
);
if (failures > 0) process.exitCode = 1;
