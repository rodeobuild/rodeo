// Checks site-independent building.wasm's exterior dimension chains (module 33, op 3301, rust/src/exterior_dims.rs)
// against exteriorDims.ts's TypeScript body (exteriorChainsTs), the same values to the bit, and against main's copy
// (exteriorDimsMain.ref.ts). Made-up walls: rectangles of thick walls with openings, L and T plans, walls scattered over
// one another, and degenerate input (no walls, footprints of fewer than three points, zero-length and collinear walls,
// tiny and huge values, non-finite numbers, which go back to the TypeScript). Every finite case must be answered by the
// module unless the TypeScript throws. Then times the TypeScript against the module on a large plan. Run from web/:
//   npx tsx packages/building/src/exteriorDimsWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { differ } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { exteriorChainsTs, flatWall, optionsOf, type ExteriorOptions, type ExteriorWall } from "./exteriorDims.ts";
import { exteriorChains as exteriorChainsMain } from "./exteriorDimsMain.ref.ts";

let failures = 0;
let cases = 0;
let answered = 0;
let handed = 0;
let thrown = 0;
let chainsSeen = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../building.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `building.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

function outcome<T>(f: () => T): { ok: true; value: T } | { ok: false; error: string } {
  try {
    return { ok: true, value: f() };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

const finiteOptions = (o: ExteriorOptions): boolean => [o.offsets.openings, o.offsets.walls, o.offsets.overall, o.small].every((x) => Number.isFinite(x));

const finiteWalls = (walls: readonly ExteriorWall[]): boolean =>
  walls.every((w) => [w.start.x, w.start.y, w.end.x, w.end.y, ...w.footprint.flatMap((p) => [p.x, p.y]), ...w.openings.flatMap((o) => [o.a0, o.a1])].every((x) => Number.isFinite(x)));

/** One case: the TypeScript body and main's copy agree, and the module (when it answers) equals the TypeScript body. */
function agree(what: string, walls: ExteriorWall[], o: ExteriorOptions): void {
  cases++;
  const ts = outcome(() => exteriorChainsTs(walls, o));
  const main = outcome(() => exteriorChainsMain(walls, o));
  check(ts.ok === main.ok && (!ts.ok || !main.ok || same(ts.value, main.value)), `${what}: TypeScript and main agree (${ts.ok ? "answer" : ts.error})`);
  const mod = outcome(() => wasm.strict(3301, [walls.map(flatWall), optionsOf(o)]));
  if (!mod.ok) {
    handed++;
    check(!(finiteWalls(walls) && finiteOptions(o)) || !ts.ok, `${what}: finite input the module hands back, with a TypeScript answer`);
    return;
  }
  answered++;
  check(ts.ok, `${what}: the module answers where the TypeScript throws (${ts.ok ? "" : ts.error})`);
  if (!ts.ok) return;
  if (typeof ts.value === "string") chainsSeen += 0;
  else chainsSeen += ts.value.length;
  check(same(mod.value, ts.value), `${what}: module and TypeScript agree (${differ(mod.value, ts.value) || "same"})`);
}

/** A thick wall from a to b, its area run out half its thickness past each end when `ends`. */
function wall(a: Pt, b: Pt, t: number, openings: { a0: number; a1: number }[], ends = true): ExteriorWall {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  const n = { x: -u.y, y: u.x };
  const e = ends ? t / 2 : 0;
  const A = { x: a.x - u.x * e, y: a.y - u.y * e };
  const B = { x: b.x + u.x * e, y: b.y + u.y * e };
  const h = t / 2;
  const footprint = [
    { x: A.x + n.x * h, y: A.y + n.y * h },
    { x: B.x + n.x * h, y: B.y + n.y * h },
    { x: B.x - n.x * h, y: B.y - n.y * h },
    { x: A.x - n.x * h, y: A.y - n.y * h },
  ];
  return { start: a, end: b, footprint, openings };
}

/** The four walls of a rectangle, its corners meeting. */
function box(x0: number, y0: number, w: number, h: number, t: number, rand: () => number): ExteriorWall[] {
  const pts = [
    { x: x0, y: y0 },
    { x: x0 + w, y: y0 },
    { x: x0 + w, y: y0 + h },
    { x: x0, y: y0 + h },
  ];
  return pts.map((p, i) => {
    const q = pts[(i + 1) % 4];
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    const ops = rand() < 0.5 ? [] : [{ a0: len * 0.1, a1: len * 0.3 }, { a0: len * 0.6, a1: len * 0.7 }];
    return wall(p, q, t, ops);
  });
}

function optionsFrom(rand: () => number, scale: number): ExteriorOptions {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  return {
    to: pick(["faces", "centerlines"] as const),
    openings: pick(["edges", "centers"] as const),
    tees: rand() < 0.6,
    offsets: { openings: scale * pick([0.5, 1, 2]), walls: scale * pick([1, 1.5]), overall: scale * pick([2, 3]) },
    small: pick([0, 0, 100 * scale, 400 * scale]),
    smallMode: pick(["red", "skip"] as const),
  };
}

const rand = prng(20261221);
const N = 500;
for (let c = 0; c < N; c++) {
  const t = [120, 200, 300][Math.floor(rand() * 3)];
  const scale = [1, 10, 0.01][Math.floor(rand() * 3)];
  const kind = Math.floor(rand() * 4);
  let walls: ExteriorWall[];
  if (kind === 0) {
    walls = box(0, 0, 3000 * (0.5 + rand()), 2000 * (0.5 + rand()), t, rand);
  } else if (kind === 1) {
    // an L: two boxes sharing a corner region
    const A = box(0, 0, 4000, 1500, t, rand);
    const B = box(2500, 1500, 1500, 1800, t, rand);
    walls = [...A, ...B];
  } else if (kind === 2) {
    // a box with an inner wall meeting one side (a T)
    walls = box(0, 0, 4000, 3000, t, rand);
    const mid = 1000 + rand() * 2000;
    walls.push(wall({ x: 1500, y: 0 }, { x: 1500, y: mid }, t, [], rand() < 0.5));
  } else {
    // scattered walls, some crossing and overlapping
    const n = 2 + Math.floor(rand() * 6);
    walls = Array.from({ length: n }, () => {
      const a = { x: rand() * 6000, y: rand() * 6000 };
      const b = rand() < 0.5 ? { x: a.x + (rand() - 0.5) * 4000, y: a.y } : { x: a.x, y: a.y + (rand() - 0.5) * 4000 };
      return wall(a, b, t, rand() < 0.4 ? [{ a0: 100, a1: 900 }] : [], rand() < 0.7);
    });
  }
  walls = walls.map((w) => ({ ...w, footprint: w.footprint.map((p) => ({ x: p.x * scale, y: p.y * scale })), start: { x: w.start.x * scale, y: w.start.y * scale }, end: { x: w.end.x * scale, y: w.end.y * scale }, openings: w.openings.map((o) => ({ a0: o.a0 * scale, a1: o.a1 * scale })) }));
  agree(`seeded ${c}`, walls, optionsFrom(rand, scale >= 1 ? 1 : scale));
}

// degenerate and edge inputs
const o0: ExteriorOptions = { to: "faces", openings: "edges", tees: true, offsets: { openings: 300, walls: 500, overall: 800 }, small: 0, smallMode: "skip" };
agree("no walls", [], o0);
agree("footprints under three points", [{ start: { x: 0, y: 0 }, end: { x: 10, y: 0 }, footprint: [{ x: 0, y: 0 }, { x: 10, y: 0 }], openings: [] }], o0);
agree("zero-length wall", [wall({ x: 5, y: 5 }, { x: 5, y: 5 }, 200, [])], o0);
agree("one wall", [wall({ x: 0, y: 0 }, { x: 4000, y: 0 }, 200, [])], o0);
agree("collinear walls", [wall({ x: 0, y: 0 }, { x: 4000, y: 0 }, 200, []), wall({ x: 4000, y: 0 }, { x: 8000, y: 0 }, 200, [])], o0);
agree("tiny box", box(0, 0, 0.5, 0.5, 0.1, () => 0.7), o0);
agree("huge box", box(0, 0, 1e7, 2e7, 300, () => 0.2), o0);
agree("small spans red", box(0, 0, 3000, 2000, 200, () => 0.9), { ...o0, small: 500, smallMode: "red" });
agree("small spans skipped", box(0, 0, 3000, 2000, 200, () => 0.9), { ...o0, small: 500, smallMode: "skip" });
agree("centerlines and centres", box(0, 0, 3000, 2000, 200, () => 0.1), { ...o0, to: "centerlines", openings: "centers" });
agree("nan wall", [{ ...wall({ x: 0, y: 0 }, { x: 4000, y: 0 }, 200, []), start: { x: NaN, y: 0 } }], o0);
agree("infinite opening", [wall({ x: 0, y: 0 }, { x: 4000, y: 0 }, 200, [{ a0: 0, a1: Infinity }])], o0);
agree("nan small", box(0, 0, 3000, 2000, 200, () => 0.4), { ...o0, small: NaN });

// timing: a large plan, a grid of walls
const big: ExteriorWall[] = [];
for (let gx = 0; gx < 8; gx++) {
  for (let gy = 0; gy < 6; gy++) big.push(...box(gx * 5000, gy * 4000, 4000, 3000, 200, () => (gx + gy) % 2 ? 0.2 : 0.8));
}
const bigOpts = optionsFrom(() => 0.5, 1);
const bigArgs = [big.map(flatWall), optionsOf(bigOpts)] as const;
const tsOut = exteriorChainsTs(big, bigOpts);
check(same(wasm.strict(3301, [...bigArgs]), tsOut), "large plan: module and TypeScript agree");

function bestOf(f: () => unknown, times = 3, reps = 5): number {
  let best = Infinity;
  for (let t = 0; t < times; t++) {
    const t0 = performance.now();
    for (let r = 0; r < reps; r++) f();
    best = Math.min(best, (performance.now() - t0) / reps);
  }
  return best;
}
const tsMs = bestOf(() => exteriorChainsTs(big, bigOpts));
const wasmMs = bestOf(() => wasm.strict(3301, [...bigArgs]));
console.log(`timing (ms per call, warm, best of 3 x 5): 48 boxes (192 walls, openings on half) TypeScript ${tsMs.toFixed(2)}, module ${wasmMs.toFixed(2)}`);
console.log(`exterior dimension checks: ${cases} cases, ${answered} answered by the module, ${handed} handed back to the TypeScript, ${thrown} throwing, ${chainsSeen} chains seen, ${failures} failures`);
if (failures > 0) process.exitCode = 1;
