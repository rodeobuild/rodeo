// Checks site.wasm's paving (the Rust in ../rust/src/paving_shapes.rs, module 15: op 1501 gridLines, op 1502 hardscape)
// against the TypeScript it replaces (siteShapes.ts's gridLinesTs and hardscapeTs), the same values to the bit: made-up
// outlines (squares, L shapes, triangles, concave, clockwise and anticlockwise, collinear, repeated corners, fewer than
// three corners, random polygons, a very large one), with the spacing and widths zero, negative, NaN and set, the angles
// zero, acute, right and negative, the origins off the drawing, and the borders zero, small, one that closes the outline up,
// and the joint bound (a tiny spacing on a large outline). Each case must be answered by the module (wasm.strict does not
// hand it back) and must match the TypeScript, null included; the routed gridLines() and hardscape() match too. Then times
// the TypeScript against the module on a typical hardscape. Run from web/:
//   npx tsx packages/site/src/siteShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { flatPts2 } from "./siteModelShapes.ts";
import { gridLines, gridLinesTs, hardscape, hardscapeTs } from "./siteShapes.ts";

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
  const scale = r() < 0.1 ? 1e-3 : r() < 0.1 ? 1e4 : 5 + r() * 80;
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
  [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }],
  [{ x: 0, y: 0 }, { x: 0, y: 4000 }, { x: 6000, y: 4000 }, { x: 6000, y: 0 }],
  [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 2000, y: 5000 }],
  [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 2000 }, { x: 3000, y: 2000 }, { x: 3000, y: 4000 }, { x: 0, y: 4000 }],
  [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 3000 }, { x: 0, y: 3000 }],
  [{ x: 0, y: 0 }, { x: 4000, y: 0 }],
  [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 8000, y: 0 }],
  [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 0 }, { x: 0, y: 0 }],
  [{ x: 0, y: 0 }, { x: 40000, y: 0 }, { x: 40000, y: 30000 }, { x: 0, y: 30000 }],
  [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 0, y: 1000 }],
];
const SPACINGS = [0, -300, NaN, 300, 600, 1250, 1e-3];
const ANGLES = [0, 0.5, Math.PI / 2, -Math.PI / 4, 1e-12, Math.PI / 6];

function runGrid(poly: Pt[], width: number, length: number, angle: number, origin: Pt, what: string): void {
  cases++;
  const ts = gridLinesTs(poly, width, length, angle, origin);
  check(same(gridLines(poly, width, length, angle, origin), ts), `${what}: gridLines() matches gridLinesTs`);
  let raw: unknown;
  try {
    raw = wasm.strict(1501, [flatPts2(poly), width, length, angle, origin.x, origin.y]);
  } catch {
    handed++;
    return;
  }
  if (ts === null) {
    check(raw === null, `${what}: the module answers null`);
    return;
  }
  check(same(segs(raw as ArrayLike<number>), ts), `${what}: module matches gridLinesTs`);
  nonEmpty++;
}

function segs(f: ArrayLike<number>): [Pt, Pt][] {
  const out: [Pt, Pt][] = [];
  for (let i = 0; i < f.length; i += 4) out.push([{ x: f[i]!, y: f[i + 1]! }, { x: f[i + 2]!, y: f[i + 3]! }]);
  return out;
}
function pts(f: ArrayLike<number>): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < f.length; i += 2) out.push({ x: f[i]!, y: f[i + 1]! });
  return out;
}

function runHard(corners: Pt[], border: number, spacing: number, angle: number, what: string): void {
  cases++;
  const ts = hardscapeTs(corners, border, spacing, angle);
  check(same(hardscape(corners, border, spacing, angle), ts), `${what}: hardscape() matches hardscapeTs`);
  let raw: unknown;
  try {
    raw = wasm.strict(1502, [flatPts2(corners), border, spacing, angle]);
  } catch {
    handed++;
    return;
  }
  if (ts === null) {
    check(raw === null, `${what}: the module answers null`);
    return;
  }
  const v = raw as [Float64Array, Float64Array | null, Float64Array, number];
  check(same(pts(v[0]), ts.outline), `${what}: module outline`);
  check(v[1] === null ? ts.inner === null : same(pts(v[1]), ts.inner), `${what}: module inner`);
  check(same(segs(v[2]), ts.joints), `${what}: module joints`);
  check(Object.is(v[3], ts.area), `${what}: module area`);
  nonEmpty++;
}

const ORIGINS: Pt[] = [{ x: 0, y: 0 }, { x: 1234, y: -560 }];
for (const poly of OUTLINES)
  for (const spacing of SPACINGS)
    for (const angle of ANGLES)
      for (const origin of ORIGINS) {
        runGrid(poly, spacing, spacing * 1.5, angle, origin, `grid ${poly.length}/${spacing}/${angle}/${origin.x}`);
      }
for (const poly of OUTLINES)
  for (const border of [0, 150, 500, 2500, -40])
    for (const spacing of [0, 300, 1250, 0.5])
      for (const angle of [0, 0.5, Math.PI / 2])
        runHard(poly, border, spacing, angle, `hard ${poly.length}/${border}/${spacing}/${angle}`);
// the joint bound: a tiny spacing on a large outline is refused in both bodies
runGrid(OUTLINES[8]!, 0.01, 0.01, 0, { x: 0, y: 0 }, "grid joint bound");
runHard(OUTLINES[8]!, 0, 0.01, 0, "hard joint bound");
for (let seed = 1; seed <= 1500; seed++) {
  const r = prng(seed * 4451);
  const poly = randomOutline(r);
  const spacing = size(r, 100, 900);
  const angle = r() < 0.5 ? 0 : (r() - 0.5) * 6;
  const origin = { x: (r() - 0.5) * 1e4, y: (r() - 0.5) * 1e4 };
  runGrid(poly, spacing, size(r, 100, 900), angle, origin, `grid random seed ${seed}`);
  runHard(poly, r() < 0.5 ? 0 : size(r, 10, 500), spacing, angle, `hard random seed ${seed}`);
}

console.log(`paving module cases: ${cases}, non-empty: ${nonEmpty}, handed back: ${handed}`);
check(handed === 0, "no case handed back to TypeScript");

// timing: a typical hardscape (a 60 by 40 m terrace, a 150 mm border, 600 mm joints at 30 degrees)
const terrace: Pt[] = OUTLINES[0]!;
function time(run: () => unknown): number {
  for (let i = 0; i < 50; i++) run();
  const reps = 2000;
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) run();
  return (performance.now() - t0) / reps;
}
const tTs = time(() => hardscapeTs(terrace, 150, 600, Math.PI / 6));
const tMod = time(() => hardscape(terrace, 150, 600, Math.PI / 6));
console.log(`timing hardscape (ms per call, 60 by 40 m terrace, 150 mm border, 600 mm joints at 30 degrees): TypeScript ${tTs.toFixed(4)}, module ${tMod.toFixed(4)}`);

if (failures) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("siteShapes paving wasm ok");
