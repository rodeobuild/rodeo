// Checks building.wasm's op 2701 (rust/src/railing_build.rs, module 27) against railingBuildShapes.ts's TypeScript body (railingBuildGeometryTs):
// the same faces by part, the same plan (in order, to the bit), the run length, the post count and the infill count, on seeded
// made-up railings: every infill (balusters, glass panels, bars, cables, pickets and none), posts on and off, the top and bottom rails,
// round and rectangular rails and posts, open and closed paths of two to seven corners, post spacings and gaps from the small to
// the large, marks and blanks. Then times the TypeScript against the module on a typical balustrade (a closed four-corner run at
// 1100 high) and on a long open run. Run from web/:
//   npx tsx packages/building/src/railingBuildWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { BALUSTERS, BARS, CABLES, GLASS, PICKETS, railingBuildGeometryTs, railingBuildGeometryWasm, type RailingBuildInput } from "./railingBuildShapes.ts";
import type { Pt } from "@rodeo.build/vwx";

let failures = 0;
let cases = 0;
let handed = 0;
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

const INFILLS = [BALUSTERS, GLASS, BARS, CABLES, PICKETS, "None"];

/** A made-up railing, mostly valid: an open or closed path of two to seven corners, every infill, posts and rails in and out. */
function randomRailing(r: () => number): RailingBuildInput {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const i = (lo: number, hi: number): number => Math.floor(lo + (hi - lo + 1) * r());
  const corners = i(2, 7);
  const path: Pt[] = [];
  let x = f(-2000, 2000);
  let y = f(-2000, 2000);
  for (let k = 0; k < corners; k++) {
    path.push({ x, y });
    const a = f(0, 2 * Math.PI);
    const d = f(150, 4000);
    x += Math.cos(a) * d;
    y += Math.sin(a) * d;
  }
  const closed = corners > 2 && r() < 0.35;
  const infill = INFILLS[i(0, INFILLS.length - 1)];
  const infillSize =
    infill === PICKETS ? f(40, 150) : infill === BARS ? f(5, 20) : infill === CABLES ? f(2, 8) : infill === BALUSTERS ? f(10, 60) : f(1, 40);
  const roundRail = r() < 0.3;
  const railSize = f(20, 120);
  const label = `railing ${corners} corners${closed ? " closed" : ""} ${infill}`;
  return {
    path,
    closed,
    bottom: Math.round(f(-300, 300) / 5) * 5,
    height: Math.round(f(300, 2400) / 5) * 5,
    infill,
    posts: r() < 0.8,
    topRail: r() < 0.8,
    bottomRail: r() < 0.6,
    roundRail,
    railSize,
    railDepth: f(20, 120),
    postSize: f(30, 150),
    roundPost: r() < 0.3,
    infillSize,
    glassThk: f(6, 19),
    infillGap: f(1, 150),
    postSpacing: f(300, 2500),
    bottomGap: f(0, 300),
    scale: f(0.5, 2),
    postFill: "#8b5a2b",
    mark: r() < 0.5 ? `Rail ${label}` : r() < 0.1 ? "  " : "",
  };
}

function compare(i: RailingBuildInput, what: string): void {
  cases++;
  let wire;
  try {
    wire = railingBuildGeometryWasm(i);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    check(false, `${what}: the module threw (${String(e).slice(0, 120)})`);
    return;
  }
  const ts = railingBuildGeometryTs(i);
  check(same(ts, wire), `${what}: the module and TypeScript differ`);
}

const N = 1500;
const r = prng(0x7a11);
for (let k = 0; k < N; k++) compare(randomRailing(r), `seed case ${k}`);

// two made-up edge cases: a single run with no posts, no rails and no infill, and a glass run too short for its panels
compare({ ...randomRailing(prng(7)), posts: false, topRail: false, bottomRail: false, infill: "None", mark: "" }, "bare run");
compare({ ...randomRailing(prng(8)), infill: GLASS, posts: true, path: [{ x: 0, y: 0 }, { x: 40, y: 0 }], postSpacing: 300, infillGap: 99 }, "short glass run");

check(cases >= 1000, `at least 1000 valid railings compared (${cases - handed} compared)`);
console.log(`compared ${cases - handed} railings, handed ${handed}, failures ${failures}`);

/** A typical railing: a closed four-corner balustrade, 3 m by 4 m, 1100 high, with posts and both rails. */
const typical: RailingBuildInput = {
  path: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }],
  closed: true,
  bottom: 0,
  height: 1100,
  infill: BALUSTERS,
  posts: true,
  topRail: true,
  bottomRail: true,
  roundRail: false,
  railSize: 60,
  railDepth: 45,
  postSize: 90,
  roundPost: false,
  infillSize: 32,
  glassThk: 12,
  infillGap: 99,
  postSpacing: 1200,
  bottomGap: 100,
  scale: 1,
  postFill: "#8b5a2b",
  mark: "Balustrade",
};
/** A long open run: 60 m of bars at 1200 high. */
const long: RailingBuildInput = { ...typical, path: [{ x: 0, y: 0 }, { x: 60000, y: 0 }], closed: false, infill: BARS, infillSize: 12, mark: "" };

function time(label: string, input: RailingBuildInput): void {
  const calls = 300;
  let tsBest = Infinity;
  let wasmBest = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    let t0 = performance.now();
    for (let c = 0; c < calls; c++) railingBuildGeometryTs(input);
    tsBest = Math.min(tsBest, (performance.now() - t0) / calls);
    t0 = performance.now();
    for (let c = 0; c < calls; c++) railingBuildGeometryWasm(input);
    wasmBest = Math.min(wasmBest, (performance.now() - t0) / calls);
  }
  console.log(`${label}: TypeScript ${tsBest.toFixed(3)} ms, module ${wasmBest.toFixed(3)} ms (best of 3 x ${calls})`);
}
time("typical balustrade", typical);
time("long bar run", long);

console.log(`failures: ${failures}`);
if (failures) process.exitCode = 1;
