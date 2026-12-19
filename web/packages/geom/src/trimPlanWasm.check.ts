// Checks geom.wasm's trimPlan (../rust/src/trim_plan.rs, module 90, op 9001) against trimPlanTs (trimPlan.ts) on seeded
// made-up layers: a hovered path and its boundaries, lines, polylines, polygons, rectangles and arcs, full circles and
// reversed sweeps, crossings at the ends, collinear overlaps, parallels, layers with no crossing, and layers of 10,000
// boundaries; with the click on the path, off it, and NaN (which the module hands to the TypeScript). The module's own
// answer is read with wasm.strict, so a module that hands over or traps is not hidden by its TypeScript; the routed
// trimPlan is compared as well. Then times a hover over a 10,000-object layer, TypeScript against the module. Run from web/:
//   npx tsx packages/geom/src/trimPlanWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import * as C from "./cutting.ts";
import type { CutPath } from "./cutting.ts";
import { trimPlan, trimPlanArgs, trimPlanTs } from "./trimPlan.ts";

let failures = 0;
let layers = 0;
let withRange = 0;
let handedNaN = 0;
let skipped = 0;

function fail(what: string): void {
  if (failures < 20) console.log(`FAIL ${what}`);
  failures++;
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
if (!wasm.inUse()) fail(`geom.wasm starts (${bytes.length} bytes)`);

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

/** Two values the same to the bit (NaN and -0 included), arrays and objects with the same keys in the same order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

type Mode = "grid" | "free";

function coord(rnd: () => number, mode: Mode): number {
  const u = rnd() * 2 - 1;
  return mode === "grid" ? Math.round(u * 8) / 2 : u * 10;
}

function point(rnd: () => number, mode: Mode): Pt {
  return { x: coord(rnd, mode), y: coord(rnd, mode) };
}

/** A chain as pathOf makes it: repeated neighbours dropped, a closing point equal to the first dropped; null when under two points. */
function chainPath(rnd: () => number, mode: Mode): CutPath | null {
  const n = 2 + Math.floor(rnd() * 5);
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const p = point(rnd, mode);
    const last = pts[pts.length - 1];
    if (!last || last.x !== p.x || last.y !== p.y) pts.push(p);
  }
  const wraps = rnd() < 0.4 && pts.length >= 3;
  if (wraps && pts.length > 1 && pts[0]!.x === pts[pts.length - 1]!.x && pts[0]!.y === pts[pts.length - 1]!.y) pts.pop();
  if (pts.length < 2) return null;
  const closed = wraps && pts.length >= 3;
  const source = pts.length === 2 && !closed ? "line" : closed ? "polygon" : "polyline";
  return { kind: "chain", source, pts, closed };
}

const SWEEPS = [360, -360, 90, -270, 180, -45, 720, 30, 1e-3, 250];

function arcPath(rnd: () => number, mode: Mode): CutPath {
  const radius = mode === "grid" ? (1 + Math.floor(rnd() * 6)) / 2 : 0.5 + rnd() * 6;
  const sweep = rnd() < 0.5 ? SWEEPS[Math.floor(rnd() * SWEEPS.length)]! : (rnd() * 2 - 1) * 400 || 45;
  const start = mode === "grid" ? Math.floor(rnd() * 8) * 45 : rnd() * 360 - 180;
  return { kind: "arc", centre: point(rnd, mode), radius, start, sweep, closed: Math.abs(sweep) >= 360 };
}

function randomPath(rnd: () => number, mode: Mode): CutPath | null {
  return rnd() < 0.2 ? arcPath(rnd, mode) : chainPath(rnd, mode);
}

/** A point on a path, or a point off it. */
function clickOn(rnd: () => number, path: CutPath, mode: Mode): Pt {
  if (rnd() < 0.5) {
    const span = path.kind === "arc" ? 1 : path.closed ? path.pts.length : path.pts.length - 1;
    return C.pointAtTs(path, rnd() * span * 1.2 - 0.1);
  }
  return point(rnd, mode);
}

/** The module's answer as the range, the TypeScript's as the range: null or [t0, t1]. */
function rangeArray(r: { readonly t0: number; readonly t1: number } | null): number[] | null {
  return r === null ? null : [r.t0, r.t1];
}

function checkLayer(path: CutPath, at: Pt, boundaries: readonly CutPath[], what: string): void {
  layers++;
  const want = rangeArray(trimPlanTs(path, at, boundaries));
  const nanAt = Number.isNaN(at.x) || Number.isNaN(at.y);
  let got: unknown;
  try {
    got = wasm.strict(9001, trimPlanArgs(path, at, boundaries));
  } catch (err) {
    if (err instanceof HandedToTypeScript) {
      if (nanAt) handedNaN++;
      else fail(`${what}: the module handed a finite input to the TypeScript`);
      return;
    }
    fail(`${what}: the module trapped: ${String(err)}`);
    return;
  }
  if (!same(got, want)) fail(`${what}: module ${JSON.stringify(got)} vs TypeScript ${JSON.stringify(want)}`);
  const routed = rangeArray(trimPlan(path, at, boundaries));
  if (!same(routed, want)) fail(`${what}: routed ${JSON.stringify(routed)} vs TypeScript ${JSON.stringify(want)}`);
  if (want !== null) withRange++;
}

// ---- seeded layers
const LAYERS = 1500;
for (let seed = 1; seed <= LAYERS; seed++) {
  const rnd = prng(seed * 7919);
  const mode: Mode = rnd() < 0.6 ? "grid" : "free";
  const path = randomPath(rnd, mode);
  if (!path) {
    skipped++;
    continue;
  }
  // a layer of 1 to 40 boundaries, every few a 10,000-boundary layer
  const big = seed % 250 === 0;
  const count = big ? 10000 : 1 + Math.floor(rnd() * 40);
  const boundaries: CutPath[] = [];
  for (let i = 0; i < count; i++) {
    const roll = rnd();
    let b: CutPath | null;
    if (roll < 0.04) b = { ...path }; // an overlap with the hovered path itself
    else if (roll < 0.08 && path.kind === "chain" && path.pts.length === 2) {
      // a parallel copy of a line, shifted
      const d = coord(rnd, mode) || 1;
      b = { ...path, pts: path.pts.map((p) => ({ x: p.x + d, y: p.y })) };
    } else if (roll < 0.12) {
      // a boundary far off: no crossing
      const q = randomPath(rnd, mode);
      b = q && q.kind === "chain" ? { ...q, pts: q.pts.map((p) => ({ x: p.x + 1000, y: p.y + 1000 })) } : q;
    } else b = randomPath(rnd, mode);
    if (b) boundaries.push(b);
  }
  const at = clickOn(rnd, path, mode);
  checkLayer(path, at, boundaries, `seed ${seed} ${big ? "10k" : count} boundaries, ${path.kind}`);
  if (seed % 10 === 0) {
    // the click on a NaN point: the module hands the input to the TypeScript, and the routed call gives the TypeScript's answer
    checkLayer(path, { x: Number.NaN, y: at.y }, boundaries.slice(0, 5), `seed ${seed} NaN click`);
  }
}

// a few hand-made cases: a line cut by two crossings, a closed square with one crossing (NEEDS_TWO), an arc with a crossing
const square: CutPath = { kind: "chain", source: "polygon", pts: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }], closed: true };
const line: CutPath = { kind: "chain", source: "line", pts: [{ x: -2, y: 2 }, { x: 6, y: 2 }], closed: false };
const arc: CutPath = { kind: "arc", centre: { x: 0, y: 0 }, radius: 3, start: 0, sweep: 360, closed: true };
const bar: CutPath = { kind: "chain", source: "line", pts: [{ x: 2, y: -5 }, { x: 2, y: 5 }], closed: false };
checkLayer(line, { x: 1, y: 2 }, [bar, { ...bar, pts: [{ x: 0, y: 0 }, { x: 10, y: 0 }] }], "hand-made line between two crossings");
checkLayer(square, { x: 2, y: 0 }, [bar], "hand-made square with one crossing");
checkLayer(square, { x: 2, y: 0 }, [bar, { ...bar, pts: [{ x: 0, y: 3 }, { x: 4, y: 3 }] }], "hand-made square with two crossings");
checkLayer(arc, { x: 3, y: 0 }, [bar], "hand-made full circle with a crossing");
checkLayer(line, { x: 1, y: 2 }, [], "hand-made line on an empty layer");
checkLayer(square, { x: 2, y: 0 }, [], "hand-made square on an empty layer");

// ---- timing: a hover over a 10,000-object layer (warm: the module already ran these)
const timeRnd = prng(424242);
const layer: CutPath[] = [];
for (let i = 0; i < 10000; i++) {
  const p = chainPath(timeRnd, "free");
  if (p) layer.push(p);
}
const hovered: CutPath = { kind: "chain", source: "line", pts: [{ x: -12, y: 0.3 }, { x: 12, y: -0.4 }], closed: false };
const moves: Pt[] = [];
for (let i = 0; i < 100; i++) moves.push({ x: timeRnd() * 20 - 10, y: timeRnd() * 20 - 10 });
const sweepMoves = (f: (at: Pt) => unknown): number => {
  const t0 = performance.now();
  for (const at of moves) f(at);
  return (performance.now() - t0) / moves.length;
};
sweepMoves((at) => trimPlanTs(hovered, at, layer));
sweepMoves((at) => trimPlan(hovered, at, layer));
const tsMs = Math.min(sweepMoves((at) => trimPlanTs(hovered, at, layer)), sweepMoves((at) => trimPlanTs(hovered, at, layer)));
const wasmMs = Math.min(sweepMoves((at) => trimPlan(hovered, at, layer)), sweepMoves((at) => trimPlan(hovered, at, layer)));
let timingDisagree = 0;
for (const at of moves) {
  if (!same(rangeArray(trimPlan(hovered, at, layer)), rangeArray(trimPlanTs(hovered, at, layer)))) timingDisagree++;
}
if (timingDisagree > 0) fail(`timing layer: ${timingDisagree} moves disagree`);

console.log(`trimPlan: ${layers} layers (${withRange} with a range, ${handedNaN} NaN clicks handed over, ${skipped} with no path)`);
console.log(`hover over a 10,000-object layer, per move: TypeScript ${tsMs.toFixed(3)} ms, module ${wasmMs.toFixed(3)} ms`);
console.log(`trimPlanWasm: ${layers} cases, ${failures} failures`);
if (failures > 0) process.exit(1);
