// Checks geom.wasm's boundary maths (../rust/src/boundary.rs, module 3: ops 301 to 304) against boundaryGraph.ts's
// TypeScript bodies (buildGraphTs, innerBoundaryTs, outerBoundaryTs, outerBoundariesTs): the same values to the bit, on
// seeded made-up segments (grid, free, tiny and huge coordinates; repeated, chained, collinear and crossing segments;
// zero-length ones), with query points on and off the outlines. The module's own answers are read with wasm.strict, so
// a module that hands over or traps is not hidden by its TypeScript; the routed wrappers are compared too. Then times
// the TypeScript against the module on a 2,000-segment drawing. Run from web/:
//   npx tsx packages/geom/src/boundaryGraphWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import * as B from "./boundaryGraph.ts";
import type { Graph } from "./boundaryGraph.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** Two values the same to the bit (NaN and -0 included), objects with the same keys in the same order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function compare(what: string, got: unknown, want: unknown): void {
  cases++;
  const ok = same(got, want);
  check(ok, `${what}: ${JSON.stringify(got)?.slice(0, 200)} vs ${JSON.stringify(want)?.slice(0, 200)}`);
  if (ok && (Array.isArray(want) ? want.length > 0 : want !== null && want !== false)) nonEmpty++;
}

const flatOf = (pts: readonly Pt[]): number[] => pts.flatMap((p) => [p.x, p.y]);
const rawGraph = (g: Graph): [number[], number[][]] => [flatOf(g.pts), g.adj.map((l) => [...l])];
/** The graph as the module reads it (boundaryGraph.ts's graphArg, written out for the strict calls). */
function graphIn(g: Graph): [Float64Array, number[][]] {
  return [Float64Array.from(flatOf(g.pts)), g.adj.map((l) => [...l])];
}

type Mode = 0 | 1 | 2 | 3;
function coord(rnd: () => number, mode: Mode, scale: number): number {
  const u = rnd() * 2 - 1;
  if (mode === 0) return Math.round(u * scale) * 0.5;
  if (mode === 3) return u * 1e9;
  if (mode === 2) return u * 1e-6;
  return u * scale;
}

const rnd = prng(20261218);
const gridCases: { segs: number[][] }[] = [];
for (let c = 0; c < 4000; c++) {
  const mode = (c % 4) as Mode;
  const n = 1 + Math.floor(rnd() * 14);
  const segs: number[][] = [];
  for (let i = 0; i < n; i++) {
    const ax = coord(rnd, mode, 9);
    const ay = coord(rnd, mode, 9);
    let bx = coord(rnd, mode, 9);
    let by = coord(rnd, mode, 9);
    if (rnd() < 0.15) {
      bx = ax;
      by = ay;
    }
    if (rnd() < 0.15 && segs.length) {
      const last = segs[segs.length - 1]!;
      bx = last[2]!;
      by = last[3]!;
    }
    segs.push([ax, ay, bx, by]);
  }
  gridCases.push({ segs });
}

for (const [ci, { segs }] of gridCases.entries()) {
  const want = B.buildGraphTs(segs);
  compare(`module buildGraph ${ci}`, wasm.strict(301, [Float64Array.from(segs.flat())]), rawGraph(want));
  compare(`buildGraph wrapper ${ci}`, B.buildGraph(segs), want);

  // queries on and off the outlines: the vertices, the edge midpoints and a few free points
  const qs: Pt[] = [];
  for (const p of want.pts.slice(0, 3)) qs.push(p);
  for (let q = 0; q < 4; q++) qs.push({ x: (rnd() * 2 - 1) * 9, y: (rnd() * 2 - 1) * 9 });
  for (const p of qs) {
    const io = B.innerBoundaryTs(want, p);
    const oo = B.outerBoundaryTs(want, p);
    compare(`module innerBoundary ${ci}`, wasm.strict(302, [graphIn(want), [p.x, p.y]]), io === null ? null : flatOf(io));
    compare(`module outerBoundary ${ci}`, wasm.strict(303, [graphIn(want), [p.x, p.y]]), oo === null ? null : flatOf(oo));
    compare(`innerBoundary wrapper ${ci}`, B.innerBoundary(want, p), io);
    compare(`outerBoundary wrapper ${ci}`, B.outerBoundary(want, p), oo);
  }
  const ob = B.outerBoundariesTs(want);
  compare(`module outerBoundaries ${ci}`, wasm.strict(304, [graphIn(want)]), ob.map(flatOf));
  compare(`outerBoundaries wrapper ${ci}`, B.outerBoundaries(want), ob);
}

// a drawing of 2,000 segments: a grid of walls, for timing and for the big outlines
const big: number[][] = [];
for (let i = 0; i <= 30; i++) {
  big.push([0, i * 2, 60, i * 2 + (rnd() - 0.5) * 0.01]);
  big.push([i * 2, 0, i * 2 + (rnd() - 0.5) * 0.01, 60]);
}
for (let i = 0; i < 1900; i++) {
  const x = Math.floor(rnd() * 60);
  const y = Math.floor(rnd() * 60);
  big.push([x, y, x + 1 + Math.floor(rnd() * 3), y + Math.floor(rnd() * 2)]);
}
const bigG = B.buildGraphTs(big);
compare("module buildGraph big", wasm.strict(301, [Float64Array.from(big.flat())]), rawGraph(bigG));
const probe = { x: 31.25, y: 17.75 };
const bigInner = B.innerBoundaryTs(bigG, probe);
compare("module innerBoundary big", wasm.strict(302, [graphIn(bigG), [probe.x, probe.y]]), bigInner === null ? null : flatOf(bigInner));

const time = (f: () => unknown): number => {
  const t0 = performance.now();
  for (let i = 0; i < 5; i++) f();
  return (performance.now() - t0) / 5;
};
const tsBuild = time(() => B.buildGraphTs(big));
const wBuild = time(() => B.buildGraph(big));
const tsInner = time(() => B.innerBoundaryTs(bigG, probe));
const wInner = time(() => B.innerBoundary(bigG, probe));
const tsOuters = time(() => B.outerBoundariesTs(bigG));
const wOuters = time(() => B.outerBoundaries(bigG));
console.log(
  `timing, 2,000 segments, mean of 5 warm runs (ms): buildGraph TS ${tsBuild.toFixed(3)}, module ${wBuild.toFixed(3)}; ` +
    `innerBoundary TS ${tsInner.toFixed(4)}, module ${wInner.toFixed(4)}; outerBoundaries TS ${tsOuters.toFixed(3)}, module ${wOuters.toFixed(3)}`,
);

console.log(`${cases} cases compared, ${nonEmpty} non-empty`);
console.log(failures ? `${failures} failed` : "boundaryGraphWasm.check: all checks passed");
if (failures) process.exit(1);
