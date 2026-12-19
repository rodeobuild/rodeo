// Checks raster.wasm (rust/src/figure.rs, module 15, ops 1501 and 1502) against the TypeScript bodies of figure/geometry.ts
// (curveTs and visibleTs) on seeded made-up points: curves of 2 to 9 points, open and closed, whole and fractional,
// with repeats; lines of 0 to 60 points against 0 to 3 covers of 3 to 20 points each, some covers that overlap, some
// that hold a line's points exactly. The routed exports run with wasm.strict, so a trap or a hand-off fails here, and
// every compared case must have reached the module. Each figure is then drawn twice, with the module and with the
// TypeScript alone (wasm.use(null) goes back to it), in every view, pose and build, with and without guides, and must
// match in value (Object.is) and key order. It times one standing woman's front figure both ways (best of three,
// warm). Run from web/:
//   npx tsx packages/raster/src/figure/geometryWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import { curve, curveTs, figureGeometry, visible, visibleTs, type FigureGeometry } from "./geometry.ts";
import type { FigureBody, FigurePose, FigureView } from "./types.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../../raster.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "raster.wasm starts");
console.log(`raster.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// count the module's calls for ops 1501 and 1502, and run them strictly: a trap or a hand-off throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
const moduleCalls = new Map<number, number>();
callWasm.call = (op: number, input: unknown): unknown => {
  if ((op === 1501 || op === 1502) && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};
const calls = (op: number): number => moduleCalls.get(op) ?? 0;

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

type P = { x: number; y: number };

/** Made-up points, n of them, whole or fractional, with the odd repeat. */
function points(n: number, rnd: () => number, whole: boolean): P[] {
  const out: P[] = [];
  for (let i = 0; i < n; i++) {
    if (i > 0 && rnd() < 0.1) {
      out.push({ ...out[i - 1] });
      continue;
    }
    const x = (rnd() * 12 - 6) as number;
    const y = (rnd() * 8) as number;
    out.push(whole ? { x: Math.round(x), y: Math.round(y) } : { x, y });
  }
  return out;
}

/** The same keys in the same order, and every value the same to the bit. */
function sameShape(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.join() !== kb.join()) return false;
  return ka.every((k) => sameShape((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

// ---- curve (op 1502) -------------------------------------------------------------------------------------------------
let curveCompared = 0;
for (let seed = 1; seed <= 700; seed++) {
  for (const closed of [false, true]) {
    const rnd = prng(seed * 17 + (closed ? 5 : 0));
    const n = 2 + Math.floor(rnd() * 8);
    const pts = points(n, rnd, seed % 4 === 0);
    const before = calls(1502);
    const got = curve(pts, closed);
    const want = curveTs(pts, closed);
    if (calls(1502) > before) {
      curveCompared++;
      check(sameShape(got, want), `curve seed=${seed} n=${n} closed=${closed}`);
    }
  }
}
console.log(`curve: ${curveCompared} compared through the module`);
check(curveCompared >= 1000, "curve has at least 1,000 compared cases");

// ---- visible (op 1501) -----------------------------------------------------------------------------------------------
let visCompared = 0;
for (let seed = 1; seed <= 1100; seed++) {
  const rnd = prng(seed * 29 + 3);
  const pts = points(Math.floor(rnd() * 61), rnd, seed % 5 === 0);
  const nCovers = Math.floor(rnd() * 4);
  const covers: P[][] = [];
  for (let c = 0; c < nCovers; c++) {
    // a cover is a closed polygon of 3 to 20 points; sometimes it is a line's own points, sometimes a made-up one
    const poly = seed % 3 === 0 && pts.length >= 3 ? pts.slice(0, 3 + Math.floor(rnd() * Math.min(18, pts.length - 2))) : points(3 + Math.floor(rnd() * 18), rnd, false);
    covers.push(poly);
  }
  const before = calls(1501);
  const got = visible(pts, covers);
  const want = visibleTs(pts, covers);
  if (calls(1501) > before) {
    visCompared++;
    check(sameShape(got, want), `visible seed=${seed} pts=${pts.length} covers=${nCovers}`);
  }
}
console.log(`visible: ${visCompared} compared through the module`);
check(visCompared >= 1000, "visible has at least 1,000 compared cases");

// ---- whole figures: the module and the TypeScript alone --------------------------------------------------------------
const VIEWS: FigureView[] = ["front", "back", "side"];
const POSES: FigurePose[] = ["standing", "walking"];
const BODIES: FigureBody[] = ["woman", "man"];
const figures: FigureGeometry[] = [];
for (const view of VIEWS) for (const pose of POSES) for (const body of BODIES) for (const guides of [false, true]) {
  const beforeFig = calls(1501) + calls(1502);
  const withModule = figureGeometry(view, pose, body, guides);
  check(calls(1501) + calls(1502) > beforeFig, `the figure ${view}/${pose}/${body} reached the module`);
  await wasm.use(null);
  const alone = figureGeometry(view, pose, body, guides);
  await wasm.use(bytes);
  check(sameShape(withModule, alone), `figure ${view}/${pose}/${body} guides=${guides} matches the TypeScript`);
  figures.push(withModule);
}
console.log(`whole figures: ${figures.length} compared, each with the module and with the TypeScript alone`);

// ---- timing: one standing woman, front view, best of three, warm -----------------------------------------------------
function best(fn: () => unknown): number {
  fn();
  let b = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    fn();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
}
const moduleMs = best(() => figureGeometry("front", "standing", "woman", true));
await wasm.use(null);
const tsMs = best(() => figureGeometry("front", "standing", "woman", true));
await wasm.use(bytes);
console.log(`figureGeometry, standing woman, front, guides: TS ${tsMs.toFixed(2)} ms, module ${moduleMs.toFixed(2)} ms`);

for (const op of [1501, 1502]) check(calls(op) > 0, `op ${op} reached the module`);
check(failures === 0, "no failures");
console.log(failures === 0 ? "figure geometry checks: all passed" : `figure geometry checks: ${failures} failure(s)`);
if (failures > 0) process.exit(1);
