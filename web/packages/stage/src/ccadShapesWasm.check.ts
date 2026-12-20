// Checks stage.wasm (the Rust in ../rust, module 15: ccad_shapes.rs, ops 1501 to 1505) against ccadShapes.ts's TypeScript bodies
// (pathLengthTs, alongTs, simplifyTs, crossingsTs, hoppedTs), on seeded made-up runs: no points, one, two, a few, many and
// long runs; repeated points, collinear runs, zero-length pieces, negative and large coordinates, -0; distances from before
// the start to past the end and at each vertex; crossings of every angle and at the ends; hops that are refused, that
// overlap and that bow either way. Each call must reach the module (checked strictly), except the made-up non-finite
// inputs at the end, which the module hands to the TypeScript (checked too). Then times the TypeScript against the module
// for a typical object: a run of 4 points with 2 hops, and a 6-point path. Run from web/:
//   npx tsx packages/stage/src/ccadShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  along,
  alongTs,
  crossings,
  crossingsTs,
  hopped,
  hoppedTs,
  pathLength,
  pathLengthTs,
  simplify,
  simplifyTs,
  type Hop,
} from "./ccadShapes.ts";

let failures = 0;
let cases = 0;
const nonEmpty: Record<string, number> = { pathLength: 0, along: 0, simplify: 0, crossings: 0, hopped: 0 };
const counted: Record<string, number> = { pathLength: 0, along: 0, simplify: 0, crossings: 0, hopped: 0 };
const handedCount = { n: 0 };
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** Equal to the bit, key by key in order (Object.is for numbers, so -0 and 0 differ). */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Whether the module hands the input to the TypeScript (strict, so a hand-off shows). */
function handedBy(op: number, input: unknown): boolean {
  try {
    wasm.strict(op, input);
    return false;
  } catch (err) {
    if (err instanceof HandedToTypeScript) return true;
    throw err;
  }
}

const r = prng(1501);
const flat = (points: readonly Pt[]): number[] => points.flatMap((p) => [p.x, p.y]);
function num(lo: number, hi: number): number {
  return lo + r() * (hi - lo);
}
/** A made-up run of n points: random, grid-aligned, repeated, collinear, long, or all at the origin. */
function run(n: number): Pt[] {
  const mode = Math.floor(r() * 7);
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    if (mode === 0) out.push({ x: num(-900, 900), y: num(-900, 900) });
    else if (mode === 1) out.push({ x: Math.round(num(-20, 20)) * 5, y: Math.round(num(-20, 20)) * 5 });
    else if (mode === 2 && out.length) out.push({ ...out[out.length - 1]! }); // repeated points
    else if (mode === 3) out.push({ x: i * 40, y: 12 }); // collinear
    else if (mode === 4) out.push({ x: num(-1e6, 1e6), y: num(-1e6, 1e6) }); // long
    else if (mode === 5) out.push({ x: r() < 0.5 ? 0 : -0, y: i % 2 ? 0 : -0 }); // zeros and -0
    else out.push({ x: num(-900, 900), y: i === 0 ? 0 : out[i - 1]!.y + (r() < 0.5 ? 0 : num(-1, 1)) }); // near-level
  }
  return out;
}
const SIZES = [0, 1, 2, 2, 3, 4, 6, 9, 40];

// ---- pathLength (1501)
for (let i = 0; i < 300; i++) {
  const pts = run(SIZES[Math.floor(r() * SIZES.length)]!);
  cases++;
  check(!handedBy(1501, flat(pts)), `pathLength ${i}: handed to TypeScript`);
  // the module's own answer (the export runs pathLengthTs: see ccadShapes.ts), and the export too
  const got = wasm.strict(1501, flat(pts)) as number;
  const want = pathLengthTs(pts);
  check(same(pathLength(pts), want), `pathLength ${i}: export and TypeScript differ`);
  counted.pathLength!++;
  if (want > 0) nonEmpty.pathLength!++;
  check(same(got, want), `pathLength ${i} (${pts.length} points): module ${got} and TypeScript ${want} differ`);
}

// ---- along (1502): distances before the start, at each vertex's distance, between, and past the end
for (let i = 0; i < 500; i++) {
  const pts = run(2 + Math.floor(r() * 8));
  const total = pathLengthTs(pts);
  const ds = [num(-10, total + 10), 0, total, total / 2, total * 2 + 1, -0];
  const d = r() < 0.3 ? ds[Math.floor(r() * ds.length)]! : ds[0]!;
  cases++;
  check(!handedBy(1502, [flat(pts), d]), `along ${i}: handed to TypeScript`);
  // the module's own answer (the export runs alongTs: see ccadShapes.ts), and the export too
  const f = wasm.strict(1502, [flat(pts), d]) as Float64Array;
  const got = { at: { x: f[0]!, y: f[1]! }, dir: { x: f[2]!, y: f[3]! } };
  const want = alongTs(pts, d);
  check(same(along(pts, d), want), `along ${i}: export and TypeScript differ`);
  counted.along!++;
  if (want.dir.x !== 0 || want.dir.y !== 0) nonEmpty.along!++;
  check(same(got, want), `along ${i} (${pts.length} points, d ${d}): module and TypeScript differ`);
}
// along with no points
cases++;
check(same(along([], 3), alongTs([], 3)), "along of no points: module and TypeScript differ");

// ---- simplify (1503)
for (let i = 0; i < 300; i++) {
  const pts = run(SIZES[Math.floor(r() * SIZES.length)]!);
  cases++;
  check(!handedBy(1503, flat(pts)), `simplify ${i}: handed to TypeScript`);
  const got = simplify(pts);
  const want = simplifyTs(pts);
  counted.simplify!++;
  if (want.length) nonEmpty.simplify!++;
  check(same(got, want), `simplify ${i} (${pts.length} points): module and TypeScript differ`);
}

// ---- crossings (1504): run b against run a, crossing, touching at ends, and running along each other
for (let i = 0; i < 300; i++) {
  const a = run(SIZES[Math.floor(r() * SIZES.length)]!);
  // most runs are a turned, shifted copy of a, so their pieces cross often; the rest are unrelated
  const b = r() < 0.7 ? a.map((p) => ({ x: p.y + num(-30, 30), y: -p.x + num(-30, 30) })) : run(SIZES[Math.floor(r() * SIZES.length)]!);
  cases++;
  check(!handedBy(1504, [flat(a), flat(b)]), `crossings ${i}: handed to TypeScript`);
  const got = crossings(a, b);
  const want = crossingsTs(a, b);
  counted.crossings!++;
  if (want.length) nonEmpty.crossings!++;
  check(same(got, want), `crossings ${i} (${a.length} and ${b.length} points): module and TypeScript differ`);
}

// ---- hopped (1505): a run with hops over crossings, some refused (near the ends), some overlapping, bowing either way
for (let i = 0; i < 400; i++) {
  const pts = run(2 + Math.floor(r() * 6));
  const hops: Hop[] = [];
  const count = Math.floor(r() * 5);
  for (let k = 0; k < count && pts.length >= 2; k++) {
    const piece = Math.floor(r() * (pts.length - 1));
    const a = pts[piece]!;
    const b = pts[piece + 1]!;
    const t = r() < 0.2 ? (r() < 0.5 ? 0.01 : 0.99) : num(0.05, 0.95);
    const at = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    hops.push({ piece, at, radius: num(0.5, 40), down: r() < 0.5 });
  }
  cases++;
  const wire = hops.flatMap((h) => [h.piece, h.at.x, h.at.y, h.radius, h.down ? 1 : 0]);
  check(!handedBy(1505, [flat(pts), wire]), `hopped ${i}: handed to TypeScript`);
  const got = hopped(pts, hops);
  const want = hoppedTs(pts, hops);
  counted.hopped!++;
  if (want.points.length > pts.length) nonEmpty.hopped!++;
  check(same(got, want), `hopped ${i} (${pts.length} points, ${hops.length} hops): module and TypeScript differ`);
}

// ---- made-up non-finite inputs: the module hands them to the TypeScript, and the answer is the TypeScript's
const bad: Pt[] = [
  { x: 0, y: 0 },
  { x: NaN, y: 3 },
  { x: 10, y: Infinity },
];
const badCases: [string, () => unknown, () => unknown, number][] = [
  ["pathLength with NaN", () => pathLength(bad), () => pathLengthTs(bad), 1501],
  ["along with NaN distance", () => along(bad, NaN), () => alongTs(bad, NaN), 1502],
  ["simplify with NaN", () => simplify(bad), () => simplifyTs(bad), 1503],
  ["crossings with Infinity", () => crossings(bad, [{ x: 1, y: 1 }, { x: 2, y: 2 }]), () => crossingsTs(bad, [{ x: 1, y: 1 }, { x: 2, y: 2 }]), 1504],
  ["hopped with a NaN hop radius", () => hopped([{ x: 0, y: 0 }, { x: 100, y: 0 }], [{ piece: 0, at: { x: 50, y: 0 }, radius: NaN, down: false }]), () => hoppedTs([{ x: 0, y: 0 }, { x: 100, y: 0 }], [{ piece: 0, at: { x: 50, y: 0 }, radius: NaN, down: false }]), 1505],
];
for (const [what, got, want] of badCases) {
  cases++;
  check(same(got(), want()), `${what}: module path and TypeScript differ`);
}
// the module hands these to the TypeScript (strict throws): NaN distance, NaN points
cases++;
handedCount.n += handedBy(1502, [[0, 0, 1, 1], NaN]) ? 1 : 0;
handedCount.n += handedBy(1501, [0, NaN]) ? 1 : 0;
check(handedCount.n === 2, "the module hands a NaN distance and a NaN point to the TypeScript");

// ---- timing: a typical object (a run of 4 points with 2 hops; a 6-point path)
const typical: Pt[] = [
  { x: 0, y: 0 },
  { x: 300, y: 0 },
  { x: 300, y: 200 },
  { x: 600, y: 200 },
];
const typicalHops: Hop[] = [
  { piece: 0, at: { x: 150, y: 0 }, radius: 10, down: false },
  { piece: 2, at: { x: 450, y: 200 }, radius: 10, down: false },
];
const path6: Pt[] = [0, 1, 2, 3, 4, 5].map((k) => ({ x: k * 50, y: (k % 2) * 30 }));
function time(fn: () => unknown, n: number): number {
  for (let i = 0; i < 300; i++) fn();
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn();
  return (performance.now() - t0) / n;
}
const hopTs = time(() => hoppedTs(typical, typicalHops), 3000);
const hopWasm = time(() => hopped(typical, typicalHops), 3000);
const alongTsMs = time(() => alongTs(path6, 120), 3000);
const alongWasmMs = time(() => wasm.call(1502, [flat(path6), 120]), 3000);

const total = Object.values(counted).reduce((a, b) => a + b, 0);
const nonTotal = Object.values(nonEmpty).reduce((a, b) => a + b, 0);
console.log(`ccadShapes: cases ${cases} (made-up runs ${total}), non-empty ${nonTotal} (${Object.entries(nonEmpty).map(([k, v]) => `${k} ${v}`).join(", ")}), failures ${failures}`);
console.log(`timing (ms per call): hopped typical TypeScript ${hopTs.toFixed(5)}, module ${hopWasm.toFixed(5)}; along 6 points TypeScript ${alongTsMs.toFixed(5)}, module ${alongWasmMs.toFixed(5)}`);
if (failures > 0) process.exit(1);
console.log("ccadShapes: all checks passed");
