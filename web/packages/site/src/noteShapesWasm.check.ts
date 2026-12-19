// Checks site.wasm's note outlines (the Rust in ../rust/src/note_shapes.rs, module 16: op 1601 ovalOutline, 1602
// resampleOutline, 1603 roundCorners) against the TypeScript they replace (noteShapes.ts's ...Ts bodies), the same values to
// the bit: ovals through corners (level, upright, reversed, zero-size, negative, NaN), and made-up outlines (squares, L
// shapes, triangles, clockwise and anticlockwise, collinear, repeated corners, reversals, fewer than three corners, random
// polygons, very large and tiny) with the steps and radii zero, negative, tiny, about the side length and far larger than
// the outline. Each case must be answered by the module (wasm.strict does not hand it back) and must match the TypeScript,
// null included; the routed functions match too. Then times the TypeScript against the module on typical outlines. Run from web/:
//   npx tsx packages/site/src/noteShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { flatPts2 } from "./siteModelShapes.ts";
import { ovalOutline, ovalOutlineTs, resampleOutline, resampleOutlineTs, roundCorners, roundCornersTs } from "./noteShapes.ts";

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

/** Made-up sizes: mostly ordinary, sometimes zero, negative, tiny or large. */
function size(r: () => number, lo: number, hi: number): number {
  const pick = r();
  if (pick < 0.05) return 0;
  if (pick < 0.1) return -(lo + r() * hi);
  if (pick < 0.13) return 1e-9 + r() * 1e-7;
  if (pick < 0.16) return 1e4 * (1 + r());
  return lo + r() * (hi - lo);
}

function randomOutline(r: () => number): Pt[] {
  const kind = Math.floor(r() * 6);
  const n = Math.floor(r() * 9);
  const scale = r() < 0.1 ? 1e-4 : r() < 0.1 ? 1e5 : 5 + r() * 80;
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    if (kind === 1) pts.push({ x: i * scale, y: 0 }); // collinear
    else if (kind === 2 && i > 0) pts.push({ ...pts[i - 1]! }); // repeated
    else if (kind === 3) pts.push({ x: (i % 2) * scale, y: i * scale * 0.4 }); // zigzag
    else if (kind === 4) pts.push({ x: Math.cos((i * 2 * Math.PI) / Math.max(1, n)) * scale, y: Math.sin((i * 2 * Math.PI) / Math.max(1, n)) * scale }); // ring
    else pts.push({ x: (r() - 0.4) * scale, y: (r() - 0.5) * scale });
  }
  return pts;
}

const OUTLINES: Pt[][] = [
  [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }],
  [{ x: 0, y: 0 }, { x: 0, y: 40 }, { x: 60, y: 40 }, { x: 60, y: 0 }],
  [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 20, y: 50 }],
  [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 20 }, { x: 30, y: 20 }, { x: 30, y: 40 }, { x: 0, y: 40 }],
  [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 30 }, { x: 0, y: 30 }],
  [{ x: 0, y: 0 }, { x: 4, y: 0 }],
  [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 8, y: 0 }],
  [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 0 }, { x: 0, y: 0 }],
  [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 3 }],
  [{ x: 0, y: 0 }, { x: 40000, y: 0 }, { x: 40000, y: 30000 }, { x: 0, y: 30000 }],
  [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }],
];

function runOval(a: Pt, b: Pt, what: string): void {
  cases++;
  const ts = ovalOutlineTs(a, b);
  check(same(ovalOutline(a, b), ts), `${what}: ovalOutline() matches ovalOutlineTs`);
  let raw: unknown;
  try {
    raw = wasm.strict(1601, [a.x, a.y, b.x, b.y]);
  } catch {
    handed++;
    return;
  }
  if (ts === null) {
    check(raw === null, `${what}: the module answers null`);
    return;
  }
  check(same(pts(raw as ArrayLike<number>), ts), `${what}: module matches ovalOutlineTs`);
  nonEmpty++;
}

function pts(f: ArrayLike<number>): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < f.length; i += 2) out.push({ x: f[i]!, y: f[i + 1]! });
  return out;
}

function runOutline(which: 1602 | 1603, outline: Pt[], value: number, what: string): void {
  cases++;
  const tsFn = which === 1602 ? resampleOutlineTs : roundCornersTs;
  const fn = which === 1602 ? resampleOutline : roundCorners;
  const ts = tsFn(outline, value);
  check(same(fn(outline, value), ts), `${what}: routed matches the TypeScript`);
  let raw: unknown;
  try {
    raw = wasm.strict(which, [flatPts2(outline), value]);
  } catch {
    handed++;
    return;
  }
  check(same(pts(raw as ArrayLike<number>), ts), `${what}: module matches the TypeScript`);
  nonEmpty++;
}

const OVAL_CORNERS: [Pt, Pt][] = [
  [{ x: 0, y: 0 }, { x: 100, y: 50 }],
  [{ x: 100, y: 50 }, { x: 0, y: 0 }],
  [{ x: 0, y: 0 }, { x: 100, y: 0 }],
  [{ x: 0, y: 0 }, { x: 0, y: 0 }],
  [{ x: 5, y: 5 }, { x: -20, y: 90 }],
  [{ x: NaN, y: 0 }, { x: 1, y: 1 }],
];
for (const [i, [a, b]] of OVAL_CORNERS.entries()) runOval(a, b, `oval ${i}`);
for (let seed = 1; seed <= 300; seed++) {
  const r = prng(seed * 3001);
  runOval({ x: (r() - 0.5) * 2e4, y: (r() - 0.5) * 2e4 }, { x: (r() - 0.5) * 2e4, y: (r() - 0.5) * 2e4 }, `oval random ${seed}`);
}

for (const poly of OUTLINES)
  for (const step of [0, -5, NaN, 1, 2.5, 7, 60, 1e4, 1e-7, 1e-12])
    runOutline(1602, poly, step, `resample ${poly.length}/${step}`);
for (const poly of OUTLINES)
  for (const r of [0, -3, NaN, 1e-6, 2, 5, 25, 1e4])
    runOutline(1603, poly, r, `round ${poly.length}/${r}`);
for (let seed = 1; seed <= 1500; seed++) {
  const r = prng(seed * 5147);
  const poly = randomOutline(r);
  runOutline(1602, poly, size(r, 0.5, 20), `resample random seed ${seed}`);
  runOutline(1603, poly, size(r, 0.5, 30), `round random seed ${seed}`);
}

console.log(`note outline module cases: ${cases}, non-empty: ${nonEmpty}, handed back: ${handed}`);
check(handed === 0, "no case handed back to TypeScript");

// timing: typical outlines (a 60 by 40 m outline resampled at 3 m steps; the same box with its corners rounded at 2 m)
const cloud: Pt[] = OUTLINES[0]!;
function time(run: () => unknown): number {
  for (let i = 0; i < 50; i++) run();
  const reps = 5000;
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) run();
  return (performance.now() - t0) / reps;
}
const rsTs = time(() => resampleOutlineTs(cloud, 3));
const rsMod = time(() => resampleOutline(cloud, 3));
console.log(`timing resampleOutline (ms per call, 60 by 40 m outline, 3 m steps): TypeScript ${rsTs.toFixed(4)}, module ${rsMod.toFixed(4)}`);
const rcTs = time(() => roundCornersTs(cloud, 2));
const rcMod = time(() => roundCorners(cloud, 2));
console.log(`timing roundCorners (ms per call, 60 by 40 m box, radius 2 m): TypeScript ${rcTs.toFixed(4)}, module ${rcMod.toFixed(4)}`);

if (failures) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("noteShapes outlines wasm ok");
