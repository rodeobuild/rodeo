// Checks site.wasm's fence (the Rust in ../rust/src/fence_shapes.rs, module 7, op 701) against the TypeScript it replaces
// (fenceShapes.ts's fenceTs), the same values to the bit: made-up paths (none, one point, two, many, collinear, repeated,
// negative, tiny, huge, open and closed) and made-up options that take every draw, corner, spacing, post, footer, rail,
// infill and switch, with zero, negative and large sizes. Each case must be answered by the module (wasm.strict does not
// hand it back) and must match the TypeScript, messages included. Then times the TypeScript against the module on a typical
// fence. Run from web/:
//   npx tsx packages/site/src/fenceShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { flatPts2 } from "./siteModelShapes.ts";
import { fence, fenceOpts, fenceTs, fenceProblem, planOf, type Fence, type FenceDraw } from "./fenceShapes.ts";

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

const DRAWS: FenceDraw[] = ["line", "squarePosts", "roundPosts", "full"];
const CORNERS: Fence["cornerAlign"][] = ["previous", "next", "bisect"];
const SPACINGS: Fence["spacing"][] = ["fixed", "equal"];
const FOOTERS: Fence["footer"][] = ["none", "square", "round"];
const RAIL_OFFSETS: Fence["railOffset"][] = ["centre", "front", "rear", "onFront", "custom"];
const INFILLS: Fence["infill"][] = ["rails", "panel", "vertical", "horizontal"];

/** A fence with ordinary sizes, changed by the caller. */
const BASE: Fence = {
  draw: "full",
  offset: 0.3,
  face: "left",
  startPost: true,
  endPost: true,
  cornerAlign: "bisect",
  spacing: "fixed",
  distance: 2.5,
  postShape: "square",
  postWidth: 0.1,
  postDepth: 0.12,
  footer: "square",
  footerWidth: 0.4,
  footerDepth: 0.4,
  drainage: 0.1,
  rails: 2,
  railWidth: 0.08,
  continuousRail: false,
  railOffset: "centre",
  railCustom: 0.05,
  switchSides: false,
  railExtend: 0,
  infill: "vertical",
  continuousInfill: false,
  infillOffset: 0,
  infillWidth: 0.14,
  infillThickness: 0.02,
  infillSpacing: 0.2,
  diagonal: 0,
  gravelBoard: true,
  gravelThickness: 0.05,
} as Fence;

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

function randomFence(r: () => number): Fence {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const bool = (p = 0.5): boolean => r() < p;
  return {
    draw: pick(DRAWS),
    offset: size(r, 0, 2) * (bool() ? 1 : -1),
    face: pick(["left", "right"] as const),
    startPost: bool(0.7),
    endPost: bool(0.7),
    cornerAlign: pick(CORNERS),
    spacing: pick(SPACINGS),
    distance: size(r, 0.5, 6),
    postShape: pick(["square", "round"] as const),
    postWidth: size(r, 0.05, 0.4),
    postDepth: size(r, 0.05, 0.4),
    footer: pick(FOOTERS),
    footerWidth: size(r, 0.1, 0.6),
    footerDepth: size(r, 0.1, 0.6),
    drainage: bool(0.5) ? size(r, 0, 0.3) : 0,
    rails: bool(0.2) ? 0 : size(r, 0.5, 3),
    railWidth: size(r, 0.02, 0.2),
    continuousRail: bool(0.3),
    railOffset: pick(RAIL_OFFSETS),
    railCustom: size(r, -0.2, 0.4),
    switchSides: bool(0.3),
    railExtend: bool(0.4) ? 0 : size(r, 0, 0.5),
    infill: pick(INFILLS),
    continuousInfill: bool(0.3),
    infillOffset: size(r, -0.1, 0.2),
    infillWidth: size(r, 0.05, 0.4),
    infillThickness: size(r, 0.01, 0.1),
    infillSpacing: size(r, 0.05, 0.6),
    diagonal: bool(0.6) ? 0 : (r() - 0.5) * 180,
    gravelBoard: bool(0.4),
    gravelThickness: size(r, 0.01, 0.2),
  };
}

/** One case: the fence as the TypeScript draws it, and the module's own answer for the same input. */
function runCase(path: Pt[], closed: boolean, f: Fence, what: string): void {
  cases++;
  const problem = fenceProblem(f);
  const ts = fenceTs(path, closed, f);
  const via = fence(path, closed, f);
  check(same(via, ts), `${what}: fence() matches fenceTs`);
  if (problem) {
    check(same(ts, problem), `${what}: the problem message`);
    return;
  }
  let raw: unknown;
  try {
    raw = wasm.strict(701, [flatPts2(path), closed ? 1 : 0, fenceOpts(f)]);
  } catch {
    handed++;
    return;
  }
  const got = planOf(raw);
  check(same(got, ts), `${what}: module matches fenceTs`);
  if (typeof ts !== "string") {
    if (ts.postCount > 0 || ts.line.length > 0 || ts.infill.outlines.length > 0 || ts.rails.outlines.length > 0) nonEmpty++;
  } else nonEmpty++;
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

// every draw, corner, spacing, post, footer, rail offset and infill on each fixed path, with ordinary sizes
for (const { path, closed } of fixedPaths) {
  for (const draw of DRAWS)
    for (const corner of CORNERS)
      for (const spacing of SPACINGS)
        for (const footer of FOOTERS)
          for (const railOffset of RAIL_OFFSETS)
            for (const infill of INFILLS) {
              const f: Fence = { ...BASE, draw, cornerAlign: corner, spacing, footer, railOffset, infill, continuousRail: railOffset === "custom", continuousInfill: infill === "horizontal" };
              runCase(path, closed, f, `fixed ${draw}/${corner}/${spacing}/${footer}/${railOffset}/${infill} ${closed ? "closed" : "open"} ${path.length}`);
            }
}

// random paths with random options (made-up, with zero, negative, tiny and large sizes)
for (let seed = 1; seed <= 2600; seed++) {
  const r = prng(seed * 7919);
  const path = randomPath(r);
  const closed = r() < 0.4;
  runCase(path, closed, randomFence(r), `random seed ${seed}`);
}

// a fence over the post limit and the board limit is refused the same way
runCase([{ x: 0, y: 0 }, { x: 5000, y: 0 }], false, { ...BASE, distance: 0.5 }, "post limit");
runCase([{ x: 0, y: 0 }, { x: 40, y: 0 }], false, { ...BASE, infillSpacing: 0.001, infillOffset: 0 }, "board limit");

console.log(`fence module cases: ${cases}, non-empty: ${nonEmpty}, handed back: ${handed}`);
check(handed === 0, "no case handed back to TypeScript");

// timing: a typical fence (four corners of a 30 m square at 2.4 m posts, full, vertical boards), TypeScript and module
const typical: Pt[] = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 30 }, { x: 0, y: 30 }];
const typicalFence: Fence = { ...BASE, distance: 2.4, rails: 2, infill: "vertical", infillSpacing: 0.12 } as Fence;
function time(run: () => unknown): number {
  for (let i = 0; i < 20; i++) run();
  const reps = 200;
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) run();
  return (performance.now() - t0) / reps;
}
const tsMs = time(() => fenceTs(typical, true, typicalFence));
const modMs = time(() => fence(typical, true, typicalFence));
console.log(`timing (ms per call, 30 m square, full, vertical boards): TypeScript ${tsMs.toFixed(3)}, module ${modMs.toFixed(3)}`);

if (failures) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("fenceShapes wasm ok");
