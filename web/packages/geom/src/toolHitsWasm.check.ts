// Checks geom.wasm (rust/src/tool_hits.rs, module 26, ops 2601 and 2602) against the TypeScript bodies of the 2D tools'
// pointer hit tests (toolHits.ts: nearestPointTs, nearestEdgeTs), and both against main's frozen reshape picks
// (toolHitsMain.ref.ts). Seeded made-up input: views unrotated, rotated (any angle, a tiny one, a quarter turn), zoomed
// from 1e-3 to 1e3 and far off-centre; targets from none to several, with empty lists, one- and two-point lists,
// duplicate points (ties at equal distances), zero-length segments, closed and open edge counts; pointers on a point,
// at an edge, and anywhere; reaches of zero, a few pixels, huge and infinite; NaN in a point, the pointer, the reach or
// the rotation. Each case is answered the same way by the module, the TypeScript and main. The routed exports run
// strictly, so a trap or a hand-off throws; every case must reach the module. Then times the TypeScript, the module and
// main's per-point mapping on a made-up polyline of 5,000 and 50,000 vertices, a pointer moving over it. Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/geom/src/toolHitsWasm.check.ts
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  nearestEdge, nearestEdgeTs, nearestPoint, nearestPointTs, sideOfOutline, sideOfOutlineTs, wallCrossings, wallCrossingsTs,
  type FlatTargets, type FlatView, type ToolHit,
} from "./toolHits.ts";
import { mainEdgeAt, mainNearest, mainSideOfOutline, mainWallCrossings, viewToScreen, type MainTarget } from "./toolHitsMain.ref.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "geom.wasm starts");
console.log(`geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
const moduleCalls = new Map<number, number>();
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 2601 && op <= 2604 && wasm.inUse()) {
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
const rnd = prng(20261220);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];
const range = (lo: number, hi: number): number => lo + rnd() * (hi - lo);

interface Case {
  view: FlatView;
  reach: number;
  screen: [number, number];
  targets: MainTarget[];
  flat: FlatTargets;
  edges: Int32Array;
}

function randomView(): FlatView {
  const rot = pick([0, 0, range(-7, 7), 1e-9, Math.PI / 2, Math.PI, NaN]);
  const scale = pick([range(0.001, 1000), 1, 2.5, 1e-6, 1e6, range(0.01, 50)]);
  const halfW = range(1, 1500);
  const halfH = range(1, 900);
  return [range(-5000, 5000), range(-5000, 5000), scale, halfW, halfH, rot];
}

function randomCase(): Case {
  const view = randomView();
  const toScreen = viewToScreen(view);
  const nTargets = pick([0, 1, 1, 2, 3, 5]);
  const targets: MainTarget[] = [];
  for (let t = 0; t < nTargets; t++) {
    const n = pick([0, 1, 2, 2, 3, 5, 9, 20]);
    const vertices: Pt[] = [];
    for (let i = 0; i < n; i++) {
      const roll = rnd();
      if (roll < 0.08 && vertices.length) vertices.push({ ...vertices[vertices.length - 1] }); // a duplicate: a tie
      else if (roll < 0.12) vertices.push({ x: NaN, y: range(-10, 10) });
      else vertices.push({ x: range(-1000, 1000), y: range(-1000, 1000) });
    }
    const closed = rnd() < 0.5;
    const edges = pick([0, Math.max(0, n - 1), n, Math.max(0, n - 1)]);
    const midpoints: Pt[] = [];
    for (let i = 0; i + 1 < n; i++) midpoints.push({ x: (vertices[i].x + vertices[i + 1].x) / 2, y: (vertices[i].y + vertices[i + 1].y) / 2 });
    targets.push({ vertices, edges: closed ? Math.min(edges, n) : Math.min(edges, Math.max(0, n - 1)), midpoints });
  }
  const pts = targets.flatMap((t) => t.vertices);
  const offsets = new Int32Array(targets.length + 1);
  targets.forEach((t, i) => (offsets[i + 1] = offsets[i] + t.vertices.length));
  const xy = new Float64Array(2 * pts.length);
  pts.forEach((p, k) => {
    xy[2 * k] = p.x;
    xy[2 * k + 1] = p.y;
  });
  const edges = Int32Array.from(targets, (t) => t.edges);
  // the pointer: on a point's screen position, near it, or anywhere; sometimes NaN
  let screen: [number, number];
  const roll = rnd();
  if (pts.length && roll < 0.4) {
    const s = toScreen(pick(pts));
    screen = [s.x + pick([0, 0, 1, -2.5, 6.9, 40]), s.y + pick([0, 0, -1, 3.5, 9])];
  } else if (roll < 0.97) screen = [range(-200, 1800), range(-200, 1100)];
  else screen = [NaN, 0];
  const reach = pick([0, 7.5, 9.5, 3, 1e9, Infinity, 50, range(0, 300), NaN]);
  return { view, reach, screen, targets, flat: { xy, offsets }, edges };
}

function sameHit(a: ToolHit | null, b: ToolHit | null): boolean {
  if (a === null || b === null) return a === b;
  return a[0] === b[0] && a[1] === b[1];
}

function mainHitIndex(hit: { target: MainTarget; index: number } | null, targets: readonly MainTarget[]): ToolHit | null {
  return hit ? [targets.indexOf(hit.target), hit.index] : null;
}

let nearestCases = 0;
let edgeCases = 0;
let hits = 0;
const callsBefore = { n: calls(2601), e: calls(2602) };
const splitBefore = { w: calls(2603), s: calls(2604) };
for (let c = 0; c < 1500; c++) {
  const k = randomCase();
  const toScreen = viewToScreen(k.view);
  const screen = k.screen;
  // nearest: vertices, then midpoints (the list the picks read)
  for (const which of ["vertices", "midpoints"] as const) {
    const pts = (t: MainTarget) => t[which];
    const flat: FlatTargets = which === "vertices" ? k.flat : flatOf(k.targets, pts);
    const want = mainHitIndex(mainNearest(toScreen, k.reach, k.targets, { x: screen[0], y: screen[1] }, pts), k.targets);
    const mod = nearestPoint(k.view, k.reach, screen, flat);
    const ts = nearestPointTs(k.view, k.reach, screen, flat);
    check(sameHit(mod, ts), `nearest ${which} module vs TS, case ${c}: ${JSON.stringify(mod)} ${JSON.stringify(ts)}`);
    check(sameHit(ts, want), `nearest ${which} TS vs main, case ${c}: ${JSON.stringify(ts)} ${JSON.stringify(want)}`);
    nearestCases++;
    if (mod) hits++;
  }
  // edges: the vertices' edges
  const wantE = mainHitIndex(mainEdgeAt(toScreen, k.reach, k.targets, { x: screen[0], y: screen[1] }), k.targets);
  const modE = nearestEdge(k.view, k.reach, screen, k.flat, k.edges);
  const tsE = nearestEdgeTs(k.view, k.reach, screen, k.flat, k.edges);
  check(sameHit(modE, tsE), `edge module vs TS, case ${c}: ${JSON.stringify(modE)} ${JSON.stringify(tsE)}`);
  check(sameHit(tsE, wantE), `edge TS vs main, case ${c}: ${JSON.stringify(tsE)} ${JSON.stringify(wantE)}`);
  edgeCases++;
  if (modE) hits++;
}

function flatOf(targets: readonly MainTarget[], pts: (t: MainTarget) => readonly Pt[]): FlatTargets {
  const offsets = new Int32Array(targets.length + 1);
  targets.forEach((t, i) => (offsets[i + 1] = offsets[i] + pts(t).length));
  const xy = new Float64Array(2 * offsets[targets.length]);
  targets.forEach((t, i) => pts(t).forEach((p, k) => {
    xy[2 * (offsets[i] + k)] = p.x;
    xy[2 * (offsets[i] + k) + 1] = p.y;
  }));
  return { xy, offsets };
}

// the hand-picked cases: empty lists, no targets, a degenerate segment, a tie, a rotated view, NaN
const fixed: { name: string; view: FlatView; reach: number; screen: [number, number]; pts: Pt[]; offsets: number[]; edges: number[] }[] = [
  { name: "no targets", view: [0, 0, 1, 50, 50, 0], reach: 9, screen: [50, 50], pts: [], offsets: [0], edges: [] },
  { name: "empty list", view: [0, 0, 1, 50, 50, 0], reach: 9, screen: [50, 50], pts: [], offsets: [0, 0], edges: [0] },
  { name: "one point", view: [0, 0, 1, 50, 50, 0], reach: 9, screen: [50, 50], pts: [{ x: 0, y: 0 }], offsets: [0, 1], edges: [0] },
  { name: "tie first wins", view: [0, 0, 1, 50, 50, 0], reach: 9, screen: [50, 50], pts: [{ x: 0, y: 0 }, { x: 0, y: 0 }], offsets: [0, 2], edges: [0] },
  { name: "degenerate edge", view: [0, 0, 1, 50, 50, 0], reach: 9, screen: [50, 50], pts: [{ x: 0, y: 0 }, { x: 0, y: 0 }], offsets: [0, 2], edges: [1] },
  { name: "rotated quarter turn", view: [0, 0, 2, 100, 80, Math.PI / 2], reach: 20, screen: [100, 80], pts: [{ x: 0, y: 0 }, { x: 10, y: 0 }], offsets: [0, 2], edges: [1] },
  { name: "NaN pointer", view: [0, 0, 1, 50, 50, 0], reach: 9, screen: [NaN, 50], pts: [{ x: 0, y: 0 }], offsets: [0, 1], edges: [0] },
  { name: "infinite reach", view: [0, 0, 1, 50, 50, 0], reach: Infinity, screen: [0, 0], pts: [{ x: 1000, y: 1000 }], offsets: [0, 1], edges: [0] },
];
for (const f of fixed) {
  const xy = new Float64Array(f.pts.flatMap((p) => [p.x, p.y]));
  const flat: FlatTargets = { xy, offsets: Int32Array.from(f.offsets) };
  const edges = Int32Array.from(f.edges);
  const mods = nearestPoint(f.view, f.reach, f.screen, flat);
  const tss = nearestPointTs(f.view, f.reach, f.screen, flat);
  check(sameHit(mods, tss), `fixed nearest ${f.name}: module ${JSON.stringify(mods)} TS ${JSON.stringify(tss)}`);
  const mode = nearestEdge(f.view, f.reach, f.screen, flat, edges);
  const tse = nearestEdgeTs(f.view, f.reach, f.screen, flat, edges);
  check(sameHit(mode, tse), `fixed edge ${f.name}: module ${JSON.stringify(mode)} TS ${JSON.stringify(tse)}`);
}

check(calls(2601) - callsBefore.n > 0 && calls(2602) - callsBefore.e > 0, "the module answered the picks");
// each case asks twice (vertices, midpoints), and the fixed cases once each
check(calls(2601) - callsBefore.n === nearestCases + fixed.length, `every nearest case reached the module (${calls(2601) - callsBefore.n} of ${nearestCases + fixed.length})`);
check(calls(2602) - callsBefore.e === edgeCases + fixed.length, `every edge case reached the module (${calls(2602) - callsBefore.e} of ${edgeCases + fixed.length})`);
console.log(`hit tests: ${nearestCases} nearest and ${edgeCases} edge cases, ${hits} with a hit; module answered ${calls(2601) - callsBefore.n} nearest and ${calls(2602) - callsBefore.e} edge calls`);

// split: the walls a cut line crosses, and the side of an outline. Each answered by the module, the TypeScript body
// and main's frozen copy. The lines run from random points, sometimes to themselves (a == b), with NaN now and then;
// the walls are random, with degenerate walls (start == end), walls parallel to the line, and walls on it. The outlines
// are open and closed, 0 to 12 points, with duplicates and points on a common line.
const sameTriples = (x: readonly (readonly number[])[], y: readonly (readonly number[])[]): boolean =>
  x.length === y.length && x.every((t, i) => t.length === y[i].length && t.every((v, j) => Object.is(v, y[i][j])));
let splitWall = 0;
let splitSide = 0;
let splitHits = 0;
for (let c = 0; c < 800; c++) {
  const a = { x: range(-100, 100), y: range(-100, 100) };
  const b = pick([{ x: range(-100, 100), y: range(-100, 100) }, { ...a }, { x: a.x + range(-1, 1), y: a.y }]);
  if (rnd() < 0.03) a.x = NaN;
  const n = pick([0, 1, 2, 3, 8, 20]);
  const walls = Array.from({ length: n }, () => ({
    start: { x: range(-120, 120), y: range(-120, 120) },
    end: { x: range(-120, 120), y: range(-120, 120) },
  }));
  if (n && rnd() < 0.2) walls[0].end = { ...walls[0].start };
  if (n && rnd() < 0.15) walls[n - 1] = { start: { x: 0, y: 0 }, end: { x: 10, y: 0 } };
  if (n && rnd() < 0.15) walls[0] = { start: { x: a.x - 5, y: a.y }, end: { x: a.x + 5, y: a.y } };
  const segs = Float64Array.from(walls.flatMap((w) => [w.start.x, w.start.y, w.end.x, w.end.y]));
  const mod = wallCrossings(a, b, segs);
  const ts = wallCrossingsTs(a, b, segs);
  const main = mainWallCrossings(a, b, walls);
  check(sameTriples(mod, ts), `wall crossings module vs TS, case ${c}`);
  check(sameTriples(ts, main), `wall crossings TS vs main, case ${c}`);
  splitWall++;
  if (mod.length) splitHits++;

  const m = pick([0, 1, 2, 3, 5, 12]);
  const pts = Array.from({ length: m }, () => {
    const roll = rnd();
    if (roll < 0.1) return { x: 3, y: 3 }; // repeated points: zero-length pieces
    if (roll < 0.25) return { x: 0, y: range(-5, 5) }; // points on one line
    return { x: range(-50, 50), y: range(-50, 50) };
  });
  const closed = rnd() < 0.5;
  const flat = Float64Array.from(pts.flatMap((p) => [p.x, p.y]));
  const ms = sideOfOutline(a, b, flat, closed);
  const ts2 = sideOfOutlineTs(a, b, flat, closed);
  const main2 = mainSideOfOutline(pts, closed, a, b);
  check(Object.is(ms, ts2), `side module vs TS, case ${c}: ${ms} ${ts2}`);
  check(Object.is(ts2, main2), `side TS vs main, case ${c}: ${ts2} ${main2}`);
  splitSide++;
}
check(calls(2603) - splitBefore.w === splitWall, `every wall case reached the module (${calls(2603) - splitBefore.w} of ${splitWall})`);
check(calls(2604) - splitBefore.s === splitSide, `every side case reached the module (${calls(2604) - splitBefore.s} of ${splitSide})`);
console.log(`split: ${splitWall} wall-crossing cases (${splitHits} with a crossing), ${splitSide} side cases`);

// timing: a pointer moving over a made-up polyline. "held" reuses one flat list made before the moves (the module's
// call still copies it into its message, so held saves the flattening, not the copy); "made each move" flattens each time.
function timeIt(label: string, moves: number, fn: (m: number) => unknown): number {
  for (let m = 0; m < Math.min(20, moves); m++) fn(m); // warm
  const t0 = performance.now();
  let sink = 0;
  for (let m = 0; m < moves; m++) if (fn(m)) sink++;
  const ms = (performance.now() - t0) / moves;
  console.log(`${label}: ${ms.toFixed(4)} ms a move (${sink} hits in ${moves} moves)`);
  return ms;
}

for (const n of [5000, 50000]) {
  const verts: Pt[] = Array.from({ length: n }, (_, i) => ({ x: Math.cos(i * 0.01) * (i * 0.5), y: Math.sin(i * 0.013) * (i * 0.5) }));
  const target: MainTarget = { vertices: verts, edges: n - 1, midpoints: [] };
  const view: FlatView = [12, -30, 0.8, 900, 500, 0.3];
  const toScreen = viewToScreen(view);
  const flat = flatOf([target], (t) => t.vertices);
  const edges = Int32Array.of(n - 1);
  const moves = n === 5000 ? 400 : 40;
  const at = (m: number): [number, number] => [400 + (m % 97) * 3.1, 300 + (m % 53) * 2.7];
  console.log(`--- ${n} vertices, ${moves} moves ---`);
  timeIt(`${n} nearest main (per-point toScreen)`, moves, (m) => mainNearest(toScreen, 7.5, [target], { x: at(m)[0], y: at(m)[1] }, (t) => t.vertices));
  timeIt(`${n} nearest TS body, flat lists made each move`, moves, (m) => nearestPointTs(view, 7.5, at(m), flatOf([target], (t) => t.vertices)));
  timeIt(`${n} nearest module, flat lists made each move`, moves, (m) => nearestPoint(view, 7.5, at(m), flatOf([target], (t) => t.vertices)));
  timeIt(`${n} nearest TS body, flat lists held`, moves, (m) => nearestPointTs(view, 7.5, at(m), flat));
  timeIt(`${n} nearest module, flat lists held`, moves, (m) => nearestPoint(view, 7.5, at(m), flat));
  timeIt(`${n} edge main`, moves, (m) => mainEdgeAt(toScreen, 7.5, [target], { x: at(m)[0], y: at(m)[1] }));
  timeIt(`${n} edge TS body, held`, moves, (m) => nearestEdgeTs(view, 7.5, at(m), flat, edges));
  timeIt(`${n} edge module, held`, moves, (m) => nearestEdge(view, 7.5, at(m), flat, edges));
  // split: a cut line over n walls (one per 0.5 units along a band), and the side of an outline of n points
  const walls = Array.from({ length: n }, (_, i) => ({ start: { x: i * 0.5, y: Math.sin(i) * 100 }, end: { x: i * 0.5 + 1, y: Math.cos(i) * 100 } }));
  const segs = Float64Array.from(walls.flatMap((w) => [w.start.x, w.start.y, w.end.x, w.end.y]));
  const cut = (m: number): [Pt, Pt] => [{ x: 40 + (m % 50) * 3, y: -90 }, { x: 40 + (m % 50) * 3 + 0.3, y: 90 }];
  timeIt(`${n} walls cut main`, moves, (m) => mainWallCrossings(cut(m)[0], cut(m)[1], walls));
  timeIt(`${n} walls cut TS, held`, moves, (m) => wallCrossingsTs(cut(m)[0], cut(m)[1], segs));
  timeIt(`${n} walls cut module, held`, moves, (m) => wallCrossings(cut(m)[0], cut(m)[1], segs));
  timeIt(`${n} side main`, moves, (m) => mainSideOfOutline(verts, false, cut(m)[0], cut(m)[1]));
  timeIt(`${n} side TS, held`, moves, (m) => sideOfOutlineTs(cut(m)[0], cut(m)[1], flat.xy, false));
  timeIt(`${n} side module, held`, moves, (m) => sideOfOutline(cut(m)[0], cut(m)[1], flat.xy, false));
}

if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("toolHitsWasm.check: all checks pass");
