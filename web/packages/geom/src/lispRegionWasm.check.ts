// Checks geom.wasm (rust/src/lisp_region.rs, module 63, ops 6301 regionFlags and 6302 circumcentre) against the TypeScript
// bodies of lispRegion.ts (regionFlagsTs, circumcentreTs) on seeded made-up input: boxes of ordinary, huge, tiny and zero
// size, boxes with no bounds (null, handed as NaN), windows, crossings and fences of unordered, duplicate and collinear
// points, and circumcentres of triples that are in a line, coincident or near-degenerate. Every value must match to the bit
// (Object.is, flags as booleans). The routed exports run with the module strict. Non-finite points are handed to the
// TypeScript and must agree. It then times the TypeScript against the module (best of three, warm). Run from web/:
//   node --expose-gc --import tsx packages/geom/src/lispRegionWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { type Box, circumcentre, circumcentreTs, type RegionKind, regionFlags, regionFlagsTs } from "./lispRegion.ts";

let failures = 0;
let checks = 0;
let differences = 0;
function check(ok: boolean, what: string): void {
  checks++;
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
const realCall = wasm.call.bind(wasm);
let moduleCalls = 0;
let handOffs = 0;
let strictOn = true;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 6301 || op === 6302) {
    moduleCalls++;
    if (strictOn) return wasm.strict(op, input);
    const r = realCall(op, input);
    if (r === NO_WASM) handOffs++;
    return r;
  }
  return realCall(op, input);
};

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

const rng = prng(20261223);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rng();
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)] as T;

function coord(scale: number): number {
  const k = rng();
  if (k < 0.1) return pick([0, -0, 1, -1, 0.5, 2, 10]);
  if (k < 0.13) return between(-1, 1) * 1e12;
  if (k < 0.16) return between(-1, 1) * 1e-12;
  return between(-1, 1) * scale;
}

function box(scale: number): Box | null {
  const k = rng();
  if (k < 0.08) return null;
  const x = coord(scale);
  const y = coord(scale);
  if (k < 0.12) return [x, y, x, y];
  const w = between(0, 1) < 0.1 ? 0 : coord(scale);
  const h = between(0, 1) < 0.1 ? 0 : coord(scale);
  return [Math.min(x, x + w), Math.min(y, y + h), Math.max(x, x + w), Math.max(y, y + h)];
}

type Pt = [number, number];
function pts(scale: number, min: number, max: number): Pt[] {
  const n = min + Math.floor(rng() * (max - min + 1));
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    if (i > 0 && rng() < 0.08) out.push([...(out[i - 1] as Pt)] as Pt);
    else out.push([coord(scale), coord(scale)]);
  }
  return out;
}

function sameFlags(a: readonly boolean[], b: readonly boolean[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function sameNum(a: readonly number[] | null, b: readonly number[] | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

const KINDS: RegionKind[] = ["window", "crossing", "fence"];
const CASES = 3000;
let regionCases = 0;
for (let c = 0; c < CASES; c++) {
  const scale = pick([1, 10, 1000, 1e6]);
  const n = Math.floor(rng() * 40);
  const boxes: (Box | null)[] = [];
  for (let i = 0; i < n; i++) boxes.push(box(scale));
  const kind = pick(KINDS);
  // a window is two corners; a crossing or a fence takes its points' box or segments
  const p = kind === "window" ? pts(scale, 2, 2) : pts(scale, 2, 7);
  const r = regionFlags(boxes, kind, p);
  const t = regionFlagsTs(boxes, kind, p);
  regionCases++;
  if (!sameFlags(r, t)) {
    differences++;
    console.log(`DIFF region ${c} ${kind}`);
  }
  check(sameFlags(r, t), `regionFlags ${c} ${kind}`);
}

// circumcentres: random triples, plus collinear, coincident and two-point cases
const CIRC = 6000;
for (let c = 0; c < CIRC; c++) {
  const scale = pick([1, 10, 1000, 1e6]);
  const a = [coord(scale), coord(scale), coord(scale)];
  const b = [coord(scale), coord(scale), coord(scale)];
  const d = rng() < 0.2 ? [a[0], a[1], a[2]] : [coord(scale), coord(scale), coord(scale)];
  let e = [coord(scale), coord(scale), coord(scale)];
  if (rng() < 0.2) e = [(a[0] as number) * 2 - (b[0] as number), (a[1] as number) * 2 - (b[1] as number), 0];
  const cases: [number[], number[], number[]] = [a, b, rng() < 0.5 ? d : e];
  const r = circumcentre(cases[0], cases[1], cases[2]);
  const t = circumcentreTs(cases[0], cases[1], cases[2]);
  if (!sameNum(r, t)) {
    differences++;
    console.log(`DIFF circumcentre ${c}`);
  }
  check(sameNum(r, t), `circumcentre ${c}`);
}

// Fixed cases: a window that holds a box exactly, a crossing that touches at a corner, a fence through a box, an empty batch.
const fixedBoxes: (Box | null)[] = [
  [0, 0, 10, 10],
  [10, 10, 12, 12],
  [-1, -1, 0, 0],
  [5, -5, 5, 20],
  null,
];
for (const [kind, p] of [
  ["window", [
    [0, 0],
    [10, 10],
  ]],
  ["crossing", [
    [10, 10],
    [11, 11],
  ]],
  ["fence", [
    [-5, 5],
    [20, 5],
  ]],
  ["fence", [
    [4, 4],
  ]],
] as [RegionKind, Pt[]][]) {
  const r = regionFlags(fixedBoxes, kind, p);
  const t = regionFlagsTs(fixedBoxes, kind, p);
  check(sameFlags(r, t), `fixed ${kind} ${JSON.stringify(p)}`);
}
check(sameFlags(regionFlags([], "window", []), regionFlagsTs([], "window", [])), "empty batch");
check(sameNum(circumcentre([0, 0, 1], [1, 0, 1], [2, 0, 1]), circumcentreTs([0, 0, 1], [1, 0, 1], [2, 0, 1])), "collinear");

// A non-finite point is handed to the TypeScript and must agree with it.
strictOn = false;
const before = handOffs;
check(sameFlags(regionFlags(fixedBoxes, "crossing", [[Number.NaN, 1], [2, 2]]), regionFlagsTs(fixedBoxes, "crossing", [[Number.NaN, 1], [2, 2]])), "non-finite point agrees");
check(handOffs > before, "a non-finite point is handed to the TypeScript");
strictOn = true;

function best(f: () => unknown): number {
  let m = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    f();
    m = Math.min(m, performance.now() - t0);
  }
  return m;
}
const big: (Box | null)[] = [];
for (let i = 0; i < 20000; i++) big.push(box(100));
const bigPts: Pt[] = [
  [-50, -50],
  [60, 70],
];
const fence: Pt[] = pts(100, 6, 6);
const timed: [string, () => unknown, () => unknown][] = [
  ["window (region)", () => regionFlags(big, "window", bigPts), () => regionFlagsTs(big, "window", bigPts)],
  ["crossing (region)", () => regionFlags(big, "crossing", bigPts), () => regionFlagsTs(big, "crossing", bigPts)],
  ["fence (region)", () => regionFlags(big, "fence", fence), () => regionFlagsTs(big, "fence", fence)],
];
for (const [name, routed, ts] of timed) {
  const tsMs = best(ts);
  const modMs = best(routed);
  console.log(`${name}: 20,000 boxes, TypeScript ${tsMs.toFixed(2)} ms, module ${modMs.toFixed(2)} ms (best of 3, warm)`);
}

console.log(`${CASES} seeded region cases (${regionCases} routed comparisons) and ${CIRC} circumcentres, ${moduleCalls} module calls, ${handOffs} hand-offs; ${differences} differences`);
console.log(`${checks} checks, ${failures} failures`);
if (failures > 0) process.exit(1);
