// Checks site.wasm's hedgerow (the Rust in ../rust/src/hedgerow_shapes.rs, module 10, op 1001) against the TypeScript it
// replaces (hedgerowShapes.ts's hedgerowTs), the same values to the bit: made-up paths (none, one point, two, square,
// closed octagon, collinear, repeated corners, sharp zigzags, tiny segments, open and closed) and made-up options for
// every alignment, border, smooth and concave setting, widths and sizes of zero, negative, tiny and large, billow
// variability from none to extreme, and a plant line's segments and thickness. Each case must be answered by the module
// (wasm.strict does not hand it back) and must match the TypeScript, messages included. Then times the TypeScript
// against the module on a typical hedgerow. Run from web/:
//   npx tsx packages/site/src/hedgerowShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { flatPts2 } from "./siteModelShapes.ts";
import {
  hedgerow,
  hedgerowOpts,
  hedgerowPlanOf,
  hedgerowProblem,
  hedgerowTs,
  type Hedgerow,
  type HedgeAlign,
  type HedgeBorder,
} from "./hedgerowShapes.ts";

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

const ALIGNS: HedgeAlign[] = ["centre", "left", "right"];
const BORDERS: HedgeBorder[] = ["standard", "cloud", "line"];

/** A hedgerow with ordinary sizes, changed by the caller. */
const BASE: Hedgerow = {
  smooth: false,
  align: "centre",
  width: 2,
  densityBy: "length",
  density: 1,
  border: "standard",
  concave: false,
  billowSize: 1.2,
  billowHeight: 0.4,
  variability: 50,
  segment: 0.5,
  thickness: 0.2,
  plants: [{ name: "Beech", percent: 100 }],
};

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
  const scale = r() < 0.1 ? 1e-7 : r() < 0.1 ? 1e4 : 10 + r() * 40;
  for (let i = 0; i < n; i++) {
    if (kind === 6) pts.push({ x: i * scale * 0.5, y: 0 }); // collinear
    else if (kind === 7 && i > 0) pts.push(pts[0]!); // repeated
    else if (kind === 4) pts.push({ x: (i % 2) * scale, y: i * scale * 0.3 }); // sharp zigzag
    else pts.push({ x: (r() - 0.3) * scale, y: (r() - 0.6) * scale });
  }
  if (kind === 5 && pts.length > 1) pts.push({ ...pts[1]! }); // repeated corner
  return pts;
}

function randomHedgerow(r: () => number): Hedgerow {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const bool = (p = 0.5): boolean => r() < p;
  return {
    ...BASE,
    smooth: bool(),
    align: pick(ALIGNS),
    width: size(r, 0.1, 4),
    border: pick(BORDERS),
    concave: bool(0.3),
    billowSize: size(r, 0.3, 3),
    billowHeight: size(r, 0.1, 1.5),
    variability: r() < 0.2 ? 0 : r() < 0.2 ? 300 : 100 * r(),
    segment: size(r, 0.2, 2),
    thickness: r() < 0.3 ? 0 : size(r, 0.02, 0.6),
  };
}

/** One case: the hedgerow as the TypeScript draws it, and the module's own answer for the same input. */
function runCase(path: Pt[], closed: boolean, h: Hedgerow, what: string): void {
  cases++;
  const problem = hedgerowProblem(h);
  const ts = hedgerowTs(path, closed, h);
  const via = hedgerow(path, closed, h);
  check(same(via, ts), `${what}: hedgerow() matches hedgerowTs`);
  if (problem) {
    check(same(ts, problem), `${what}: the problem message`);
    return;
  }
  let raw: unknown;
  try {
    raw = wasm.strict(1001, [flatPts2(path), closed ? 1 : 0, hedgerowOpts(h)]);
  } catch {
    handed++;
    return;
  }
  check(same(hedgerowPlanOf(raw), ts), `${what}: module matches hedgerowTs`);
  if (typeof ts !== "string" && ts.outlines.length) nonEmpty++;
}

// fixed paths: none, one point, two, an open square, a closed octagon, a closed triangle, collinear, repeated corners, a sharp zigzag
const fixedPaths: { path: Pt[]; closed: boolean }[] = [
  { path: [], closed: false },
  { path: [{ x: 0, y: 0 }], closed: false },
  { path: [{ x: 0, y: 0 }, { x: 12, y: 0 }], closed: false },
  { path: [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 12, y: 9 }, { x: 0, y: 9 }], closed: false },
  { path: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ x: 10 * Math.cos(i * 0.785), y: 10 * Math.sin(i * 0.785) })), closed: true },
  { path: [{ x: 0, y: 0 }, { x: 14, y: 0 }, { x: 4, y: 11 }], closed: true },
  { path: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 9, y: 0 }, { x: 15, y: 0 }], closed: false },
  { path: [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 6 }], closed: false },
  { path: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 0, y: 1 }, { x: 6, y: 1 }, { x: 0, y: 2 }], closed: false },
];
for (const { path, closed } of fixedPaths)
  for (const align of ALIGNS)
    for (const border of BORDERS)
      for (const smooth of [false, true])
        for (const concave of [false, true])
          for (const width of [0.5, 2, -1])
            runCase(path, closed, { ...BASE, align, border, smooth, concave, width }, `fixed ${path.length}/${closed}/${align}/${border}/${smooth}/${concave}/${width}`);

// random paths and random options, with zero, negative, tiny and large sizes
for (let seed = 1; seed <= 1500; seed++) {
  const r = prng(seed * 4637);
  const path = randomPath(r);
  const closed = r() < 0.4;
  runCase(path, closed, randomHedgerow(r), `random seed ${seed}`);
}

// a hedge whose edge would pass the point limit, and one too wide for its tightest corner
runCase([{ x: 0, y: 0 }, { x: 9000, y: 0 }], false, { ...BASE, border: "cloud", billowSize: 0.2, billowHeight: 0.1 }, "point limit");
runCase([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 0, y: 1 }], true, { ...BASE, width: 3 }, "too wide");

console.log(`hedgerow module cases: ${cases}, non-empty: ${nonEmpty}, handed back: ${handed}`);
check(handed === 0, "no case handed back to TypeScript");

// timing: a typical hedgerow (an open 40 m path with three corners, width 3, smooth corners, cloud edge)
const typical: Pt[] = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 25 }, { x: 10, y: 30 }];
const typicalH: Hedgerow = { ...BASE, width: 3, smooth: true, border: "cloud", billowSize: 1.2, billowHeight: 0.4 };
function time(run: () => unknown): number {
  for (let i = 0; i < 20; i++) run();
  const reps = 200;
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) run();
  return (performance.now() - t0) / reps;
}
const tsMs = time(() => hedgerowTs(typical, false, typicalH));
const modMs = time(() => hedgerow(typical, false, typicalH));
console.log(`timing (ms per call, 40 m path with three corners, width 3, smooth, cloud edge): TypeScript ${tsMs.toFixed(3)}, module ${modMs.toFixed(3)}`);

if (failures) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("hedgerowShapes wasm ok");
