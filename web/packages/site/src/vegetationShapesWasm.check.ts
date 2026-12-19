// Checks site.wasm's vegetation cloud (the Rust in ../rust/src/vegetation_shapes.rs, module 13, op 1301) against the
// TypeScript it replaces (vegetationShapes.ts's vegetationCloudTs), the same values to the bit: made-up outlines (squares,
// triangles, L shapes, clockwise and counter-clockwise, collinear, repeated corners, fewer than three corners, random
// polygons, a very large and a very small outline) under every billow (zero, tiny, half, one, over one), radii (zero,
// negative, a minimum above the maximum, equal, wide), and the arc cap (tiny radii on a long outline). Each case must be
// answered by the module (wasm.strict does not hand it back) and must match the TypeScript, null included; the routed
// vegetationCloud() matches too. Then times the TypeScript against the module on a typical cloud. Run from web/:
//   npx tsx packages/site/src/vegetationShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { flatPts2 } from "./siteModelShapes.ts";
import { vegetationCloud, vegetationCloudTs, type VegetationCloud } from "./vegetationShapes.ts";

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
  [{ x: 0, y: 0 }, { x: 40000, y: 0 }, { x: 40000, y: 30000 }, { x: 0, y: 30000 }],
  [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }],
];
const BILLOWS = [0, 1e-9, 0.3, 0.5, 1, 1.5, -0.2, 0.99];

function runCloud(outline: Pt[], c: VegetationCloud, what: string): void {
  cases++;
  const ts = vegetationCloudTs(outline, c);
  check(same(vegetationCloud(outline, c), ts), `${what}: vegetationCloud() matches vegetationCloudTs`);
  let raw: unknown;
  try {
    raw = wasm.strict(1301, [flatPts2(outline), c.minRadius, c.maxRadius, c.billow]);
  } catch {
    handed++;
    return;
  }
  if (ts === null) {
    check(raw === null, `${what}: the module answers null`);
    return;
  }
  const flat = raw as ArrayLike<number>;
  const pts: Pt[] = [];
  for (let i = 0; i < flat.length; i += 2) pts.push({ x: flat[i]!, y: flat[i + 1]! });
  check(same(pts, ts), `${what}: module matches vegetationCloudTs`);
  nonEmpty++;
}

for (const outline of OUTLINES)
  for (const billow of BILLOWS)
    for (const [minRadius, maxRadius] of [
      [1, 1],
      [2, 5],
      [0, 3],
      [-1, 2],
      [5, 2],
      [3, Infinity],
      [1e-3, 2],
      [1e4, 2e4],
    ] as const)
      runCloud(outline, { minRadius, maxRadius, billow }, `outline ${outline.length}/${billow}/${minRadius}-${maxRadius}`);
// the arc cap: tiny radii round a long outline
runCloud(OUTLINES[8]!, { minRadius: 0.01, maxRadius: 0.02, billow: 0.5 }, "arc cap");
runCloud(OUTLINES[0]!, { minRadius: 0.0001, maxRadius: 0.0002, billow: 0.9 }, "arc cap small outline");
for (let seed = 1; seed <= 1500; seed++) {
  const r = prng(seed * 7919);
  runCloud(randomOutline(r), { minRadius: size(r, 1, 20), maxRadius: size(r, 2, 40), billow: pickBillow(r) }, `random seed ${seed}`);
}
function pickBillow(r: () => number): number {
  return r() < 0.7 ? 0.1 + r() * 0.9 : size(r, 0.5, 2);
}

console.log(`vegetation cloud module cases: ${cases}, non-empty: ${nonEmpty}, handed back: ${handed}`);
check(handed === 0, "no case handed back to TypeScript");

// timing: a typical massed planting (a 40 by 30 m outline, arcs 1 to 2 m, billow half)
const typical: Pt[] = [{ x: 0, y: 0 }, { x: 40000, y: 0 }, { x: 40000, y: 30000 }, { x: 0, y: 30000 }];
const cloud: VegetationCloud = { minRadius: 1000, maxRadius: 2000, billow: 0.5 };
function time(run: () => unknown): number {
  for (let i = 0; i < 50; i++) run();
  const reps = 2000;
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) run();
  return (performance.now() - t0) / reps;
}
const tTs = time(() => vegetationCloudTs(typical, cloud));
const tMod = time(() => vegetationCloud(typical, cloud));
console.log(`timing vegetationCloud (ms per call, 40 by 30 m outline, arcs 1 to 2 m, billow 0.5): TypeScript ${tTs.toFixed(4)}, module ${tMod.toFixed(4)}`);

if (failures) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("vegetationShapes wasm ok");
