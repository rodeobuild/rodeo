// Checks site.wasm's curb (the Rust in ../rust/src/curb_shapes.rs, module 8, op 801) against the TypeScript it replaces
// (curbShapes.ts's curbTs), the same values to the bit: made-up paths (none, one point, two, many, collinear, repeated,
// negative, tiny, huge, open and closed) and made-up options that take every draw and side, unit lengths and joints of
// zero, ordinary, too wide and negative, foundations with overhangs, and sizes too large for the corners. Each case must be
// answered by the module (wasm.strict does not hand it back) and must match the TypeScript, messages included. Then times
// the TypeScript against the module on a typical curb. Run from web/:
//   npx tsx packages/site/src/curbShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { flatPts2 } from "./siteModelShapes.ts";
import { curb, curbOpts, curbPlanOf, curbProblem, curbTs, type Curb, type CurbDraw } from "./curbShapes.ts";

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

const DRAWS: CurbDraw[] = ["line", "frontBack", "full"];

/** A curb with ordinary sizes, changed by the caller. */
const BASE: Curb = {
  draw: "full",
  side: "left",
  width: 0.25,
  unitLength: 1.2,
  joint: 0.01,
  foundation: true,
  frontOverhang: 0.1,
  backOverhang: 0.15,
} as Curb;

/** Made-up sizes: mostly ordinary, sometimes zero, negative, tiny or large. */
function size(r: () => number, lo: number, hi: number): number {
  const pick = r();
  if (pick < 0.05) return 0;
  if (pick < 0.1) return -(lo + r() * hi);
  if (pick < 0.13) return 1e-9 + r() * 1e-7;
  if (pick < 0.16) return 1e6 * (1 + r());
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

function randomCurb(r: () => number): Curb {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const bool = (p = 0.5): boolean => r() < p;
  return {
    draw: pick(DRAWS),
    side: pick(["left", "right"] as const),
    width: size(r, 0.05, 0.8),
    unitLength: bool(0.2) ? 0 : size(r, 0.3, 3),
    joint: bool(0.2) ? 0 : size(r, 0.005, 0.1),
    foundation: bool(0.5),
    frontOverhang: size(r, 0, 0.3),
    backOverhang: size(r, 0, 0.3),
  };
}

/** One case: the curb as the TypeScript draws it, and the module's own answer for the same input. */
function runCase(path: Pt[], closed: boolean, c: Curb, what: string): void {
  cases++;
  const problem = curbProblem(c);
  const ts = curbTs(path, closed, c);
  const via = curb(path, closed, c);
  check(same(via, ts), `${what}: curb() matches curbTs`);
  if (problem) {
    check(same(ts, problem), `${what}: the problem message`);
    return;
  }
  let raw: unknown;
  try {
    raw = wasm.strict(801, [flatPts2(path), closed ? 1 : 0, curbOpts(c)]);
  } catch {
    handed++;
    return;
  }
  check(same(curbPlanOf(raw), ts), `${what}: module matches curbTs`);
  if (typeof ts === "string") nonEmpty++;
  else if (ts.lines.length || ts.outlines.length || ts.back.length || ts.dashed.length) nonEmpty++;
}

// fixed paths: none, one point, two, a square, a closed octagon, collinear, repeated corners
const fixedPaths: { path: Pt[]; closed: boolean }[] = [
  { path: [], closed: false },
  { path: [{ x: 0, y: 0 }], closed: false },
  { path: [{ x: 0, y: 0 }, { x: 12, y: 0 }], closed: false },
  { path: [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 12, y: 9 }, { x: 0, y: 9 }], closed: true },
  { path: [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 12, y: 9 }], closed: false },
  { path: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 9, y: 0 }, { x: 15, y: 0 }], closed: false },
  { path: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 6 }], closed: false },
  { path: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ x: 10 * Math.cos(i * 0.785), y: 10 * Math.sin(i * 0.785) })), closed: true },
];

for (const { path, closed } of fixedPaths) {
  for (const draw of DRAWS)
    for (const side of ["left", "right"] as const)
      for (const foundation of [false, true])
        for (const [unitLength, joint] of [
          [0, 0],
          [1.2, 0.01],
          [1.2, 0],
          [0.5, 0.45],
          [0.5, 0.6],
          [3, 0.05],
          [-1, 0.1],
        ] as const) {
          const c: Curb = { ...BASE, draw, side, foundation, unitLength, joint };
          runCase(path, closed, c, `fixed ${draw}/${side}/${foundation}/${unitLength}/${joint} ${closed ? "closed" : "open"} ${path.length}`);
        }
}

// random paths and random options, with zero, negative, tiny and large sizes
for (let seed = 1; seed <= 2600; seed++) {
  const r = prng(seed * 6121);
  const path = randomPath(r);
  const closed = r() < 0.4;
  runCase(path, closed, randomCurb(r), `random seed ${seed}`);
}

// a curb whose joints pass the limit, and a curb too wide for the corners
runCase([{ x: 0, y: 0 }, { x: 9000, y: 0 }], false, { ...BASE, unitLength: 0.2, joint: 0.01 }, "joint limit");
runCase([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 0, y: 1 }], true, { ...BASE, width: 3 }, "too wide");

console.log(`curb module cases: ${cases}, non-empty: ${nonEmpty}, handed back: ${handed}`);
check(handed === 0, "no case handed back to TypeScript");

// timing: a typical curb (a 30 m square, full, one piece between corners and joints every 1.2 m with foundation), TypeScript and module
const typical: Pt[] = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 30 }, { x: 0, y: 30 }];
function time(run: () => unknown): number {
  for (let i = 0; i < 20; i++) run();
  const reps = 200;
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) run();
  return (performance.now() - t0) / reps;
}
const tsMs = time(() => curbTs(typical, true, BASE));
const modMs = time(() => curb(typical, true, BASE));
console.log(`timing (ms per call, 30 m square, full, joints 1.2 m, foundation): TypeScript ${tsMs.toFixed(3)}, module ${modMs.toFixed(3)}`);

if (failures) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("curbShapes wasm ok");
