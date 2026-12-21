// Checks stage.wasm (the Rust in ../rust, module 2: stage_layout.rs, ops 201 to 203) against stageLayout.ts's TypeScript
// bodies (longestSideTs, stageLayoutTs, minimizeLegsTs): the same values to the bit, on seeded made-up stages: outlines
// that are tiny (under the minimum area), irregular, rectangular, long and thin; deck sizes from tiny to large, zero and
// negative; plans with many legs, braces, and legs that stand close together. The minimizeLegs answer is the module's
// keep flags applied by keptPlans, compared with minimizeLegsTs. Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/stageLayoutWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { keptPlans, longestSideTs, minimizeLegsTs, pieceSolidTs, stageLayoutTs, stepsSolidTs } from "./stageLayout.ts";
import type { StagePlan, StageStructure } from "./stageShapes.ts";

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

const pairs = (pts: readonly Pt[]) => pts.map((p) => [p.x, p.y]);

/** A made-up closed outline: a rectangle, a star-like ring, a thin strip, or a few random points. */
function outlineOf(rand: () => number, size: number): Pt[] {
  const r = (a: number, b: number) => a + rand() * (b - a);
  const k = rand();
  const cx = r(-size, size);
  const cy = r(-size, size);
  if (k < 0.3) {
    const w = r(0.5, size);
    const h = rand() < 0.3 ? r(0.5, 20) : r(0.5, size);
    const a = rand() * Math.PI;
    const c = Math.cos(a);
    const s = Math.sin(a);
    return [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
    ].map(([x, y]) => ({ x: cx + x * c - y * s, y: cy + x * s + y * c }));
  }
  const n = 3 + Math.floor(rand() * 9);
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * 2 * Math.PI;
    const rad = size * (0.3 + rand() * 0.7);
    pts.push({ x: cx + rad * Math.cos(t), y: cy + rad * Math.sin(t) });
  }
  if (rand() < 0.2) pts.push({ ...pts[0]! }); // a closing repeat
  return pts;
}

for (let seed = 1; seed <= 1500; seed++) {
  const rand = prng(seed * 4241);
  const r = (a: number, b: number) => a + rand() * (b - a);
  const size = rand() < 0.1 ? 4 : rand() < 0.2 ? 80 : rand() < 0.8 ? 3000 : 20000;
  const outline = outlineOf(rand, size);

  // longestSide(outline)
  {
    const want = longestSideTs(outline);
    cases++;
    if (want !== 0) nonEmpty++;
    const got = strictOr(201, [pairs(outline)]);
    if (got === HANDED) handed++;
    else check(same(got, want), `longestSide seed ${seed}`);
  }

  // stageLayout(outline, width, depth): a deck from a tenth of the size to the whole shape; the module's cell count is
  // bounded (8000 cells, then the message) and the TypeScript's clipping does one call per cell, so the decks stay coarse
  {
    const width = rand() < 0.04 ? 0 : rand() < 0.04 ? -r(1, 500) : rand() < 0.3 ? r(1, 20) : size * r(0.1, 0.8);
    const depth = rand() < 0.04 ? 0 : rand() < 0.3 ? r(1, 20) : size * r(0.1, 0.8);
    let want: ReturnType<typeof stageLayoutTs> | undefined;
    try {
      want = stageLayoutTs(outline, width, depth);
    } catch {
      // a self-crossing outline makes polygon-clipping throw in the TypeScript too: the module hands such input over
      want = undefined;
    }
    cases++;
    const got = strictOr(202, [pairs(outline), width, depth]);
    if (want === undefined) {
      check(got === HANDED, `stageLayout seed ${seed}: the TypeScript throws, so the module must hand it over`);
      handed++;
      continue;
    }
    if (typeof want !== "string") nonEmpty++;
    if (got === HANDED) handed++;
    else check(same(got, want), `stageLayout seed ${seed}`);
  }

  // minimizeLegs(plans, diameter): plans of hidden outlines (braces of two points, legs of more) and loci
  {
    const plans: StagePlan[] = [];
    const nPlans = 1 + Math.floor(rand() * 4);
    for (let p = 0; p < nPlans; p++) {
      const hidden: Pt[][] = [];
      const nHidden = Math.floor(rand() * 7);
      for (let h = 0; h < nHidden; h++) {
        const len = rand() < 0.3 ? 2 : 3 + Math.floor(rand() * 3);
        const base = { x: r(0, 400), y: r(0, 400) };
        hidden.push(Array.from({ length: len }, () => ({ x: base.x + r(-30, 30), y: base.y + r(-30, 30) })));
      }
      const loci: Pt[] = Array.from({ length: Math.floor(rand() * 7) }, () => ({ x: r(0, 400), y: r(0, 400) }));
      plans.push({ hidden, loci, count: 0 } as unknown as StagePlan);
    }
    const diameter = rand() < 0.05 ? 0 : r(5, 60);
    const want = minimizeLegsTs(plans, diameter);
    cases++;
    if (want.some((pl) => pl.count > 0)) nonEmpty++;
    const flags = strictOr(203, [plans.map((pl) => [pl.hidden.map((pts) => pairs(pts)), pl.loci.map((q) => [q.x, q.y])]), diameter]);
    if (flags === HANDED) handed++;
    else check(same(keptPlans(plans, flags as [boolean[], boolean[]][]), want), `minimizeLegs seed ${seed}`);
  }
}

// pieceSolid (op 204) and stepsSolid (op 205): the module against the TypeScript bodies on made-up pieces and steps
// (star outlines of both windings, 2-point and degenerate rings, legs, every structure, tops above the height, NaN)
{
  const rand = prng(41);
  const structures = ["simple", "border", "deckOnly", "legsBasic", "legsHeavy"];
  const square = (cx: number, cy: number, s: number): Pt[] => [
    { x: cx, y: cy },
    { x: cx + s, y: cy },
    { x: cx + s, y: cy + s },
    { x: cx, y: cy + s },
  ];
  for (let k = 0; k < 400; k++) {
    const n = k % 23 === 0 ? 2 : 3 + Math.floor(rand() * 6);
    const outline: Pt[] = Array.from({ length: n }, (_, i) => {
      const a = (i / n) * 2 * Math.PI;
      const r = 500 + rand() * 1500;
      return { x: Math.cos(a) * r, y: Math.sin(a) * r * (k % 2 ? -1 : 1) };
    });
    const hidden: Pt[][] = Array.from({ length: Math.floor(rand() * 5) }, (_, i) =>
      i % 4 === 3 ? [{ x: rand() * 900, y: rand() * 900 }, { x: rand() * 900, y: rand() * 900 }] : square(rand() * 2000 - 1000, rand() * 2000 - 1000, 40 + rand() * 120),
    );
    const plan = { hidden, loci: [], count: 0 } as unknown as StagePlan;
    const structure = structures[k % structures.length]!;
    const height = k % 61 === 0 ? 0 : 100 + rand() * 900;
    const top = k % 7 === 0 ? height * (1 + rand()) : rand() * 120;
    const input = [outline.map((p) => [p.x, p.y]), hidden.map((pts) => pts.map((p) => [p.x, p.y])), structure, height, top];
    const got = strictOr(204, input);
    const want = pieceSolidTs(outline, plan, structure as StageStructure, height, top);
    if (got === HANDED) handed++;
    else {
      cases++;
      nonEmpty += want.length ? 1 : 0;
      check(same(got, want), `pieceSolid case ${k} (${structure})`);
    }
  }
  // the NaN height goes to the TypeScript, which must give what it gave
  check(strictOr(204, [[[0, 0], [1, 0], [0, 1]], [], "simple", NaN, 0]) === HANDED, "pieceSolid with a NaN height is handed to the TypeScript");
  for (let k = 0; k < 300; k++) {
    const at = { x: rand() * 20000 - 10000, y: rand() * 20000 - 10000 };
    const angle = rand() * 2 * Math.PI;
    const width = 600 + rand() * 1200;
    const steps = Math.floor(rand() * 6);
    const depth = 200 + rand() * 400;
    const topStep = k % 2 === 0;
    const height = 50 + rand() * 1000;
    const got = strictOr(205, [[at.x, at.y], angle, width, steps, depth, topStep, height]);
    const want = stepsSolidTs(at, angle, width, steps, depth, topStep, height);
    if (got === HANDED) handed++;
    else {
      cases++;
      nonEmpty += want.length ? 1 : 0;
      check(same(got, want), `stepsSolid case ${k}`);
    }
  }
}

// Timing: the TypeScript against the module, on a 12 m stage of 1.22 by 2.44 m decks and a 6-leg plan set
const big: Pt[] = [
  { x: 0, y: 0 },
  { x: 12000, y: 0 },
  { x: 12000, y: 6000 },
  { x: 0, y: 6000 },
];
const time = (f: () => unknown): number => {
  f();
  const t0 = performance.now();
  for (let n = 0; n < 200; n++) f();
  return (performance.now() - t0) / 200;
};
const tsLayout = time(() => stageLayoutTs(big, 1220, 2440));
const wasmLayout = time(() => strictOr(202, [pairs(big), 1220, 2440]));
const tsLong = time(() => longestSideTs(big));
const wasmLong = time(() => strictOr(201, [pairs(big)]));
console.log(`timing, stageLayout 12 m by 6 m: ${(tsLayout * 1000).toFixed(1)} µs TypeScript, ${(wasmLayout * 1000).toFixed(1)} µs module`);
console.log(`timing, longestSide on 4 points: ${(tsLong * 1000).toFixed(2)} µs TypeScript, ${(wasmLong * 1000).toFixed(2)} µs module`);
{
  const legs: Pt[][] = [
    [{ x: 0, y: 0 }, { x: 600, y: 0 }, { x: 600, y: 600 }, { x: 0, y: 600 }],
    [{ x: 2000, y: 0 }, { x: 2600, y: 0 }, { x: 2600, y: 600 }, { x: 2000, y: 600 }],
  ];
  const plan = { hidden: legs, loci: [], count: 0 } as unknown as StagePlan;
  const piece = big.slice(0, 4);
  const tsPiece = time(() => pieceSolidTs(piece, plan, "legsBasic", 600, 20));
  const wasmPiece = time(() => strictOr(204, [piece.map((p) => [p.x, p.y]), legs.map((r) => r.map((p) => [p.x, p.y])), "legsBasic", 600, 20]));
  const tsSteps = time(() => stepsSolidTs({ x: 0, y: 0 }, 0, 1200, 3, 300, true, 800));
  const wasmSteps = time(() => strictOr(205, [[0, 0], 0, 1200, 3, 300, true, 800]));
  console.log(`timing, pieceSolid (legged deck): ${(tsPiece * 1000).toFixed(1)} µs TypeScript, ${(wasmPiece * 1000).toFixed(1)} µs module; stepsSolid (3 steps): ${(tsSteps * 1000).toFixed(1)} µs TypeScript, ${(wasmSteps * 1000).toFixed(1)} µs module`);
}

console.log(`cases ${cases}, non-empty ${nonEmpty}, handed to TypeScript ${handed}, failures ${failures}`);
if (failures) process.exit(1);
