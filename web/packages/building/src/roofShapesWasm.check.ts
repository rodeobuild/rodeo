// Checks building.wasm (the Rust in ../rust, module 0: roof_shape.rs, ops 1 to 9) against roofShapes.ts's TypeScript
// bodies (roofOutlineTs, grownTs, sweepEdgesTs, joinedLinesTs, eaveHeightForTs, bearingHeightForTs, overhangForTs,
// pitchForTs, roofProblemTs): the same values to the bit, on seeded made-up roofs: rectangles, L, T and U plans, triangles,
// stars of up to 200 points, hips and gables, mixed pitches, tiny and huge spans, collinear and repeated points, and the
// TypeScript's own refusals. buildRoof (which calls these between its prism steps) is compared with the module in use and
// out of use. Then times the TypeScript against the module. Run from web/:
//   npx tsx packages/building/src/roofShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  bearingHeightForTs,
  buildRoof,
  eaveHeightForTs,
  grownTs,
  joinedLinesTs,
  overhangForTs,
  pitchForTs,
  roofOutlineTs,
  roofProblemTs,
  sweepEdgesTs,
  type EaveProfile,
  type RoofSection,
  type RoofSpec,
} from "./roofShapes.ts";

const bytes = readFileSync(new URL("../building.wasm", import.meta.url));
await wasm.use(bytes);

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
check(wasm.inUse(), `building.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const HANDED: symbol = Symbol("handed");
/** building.wasm's answer, or HANDED when the module hands the call back to the TypeScript. */
function viaWasm(op: number, args: unknown[]): unknown {
  try {
    return wasm.strict(op, args);
  } catch (err) {
    if (err instanceof HandedToTypeScript) return HANDED;
    throw err;
  }
}

/** Equal to the bit: numbers by Object.is (so -0 and 0 differ), objects key by key in the same order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return typeof a === "number" && typeof b === "number" && Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Compares a module answer with the TypeScript's; a hand-off is counted, not compared. */
function agree(got: unknown, want: unknown, what: string): void {
  cases++;
  if (got === HANDED) return void handed++;
  check(same(got, want), what);
}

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

/** Points as a Float64Array of pairs, as the module reads them. */
function flat(pts: readonly Pt[]): Float64Array {
  const a = new Float64Array(pts.length * 2);
  pts.forEach((p, i) => {
    a[2 * i] = p.x;
    a[2 * i + 1] = p.y;
  });
  return a;
}

/** A section's cut and numbers, in the order the module reads them. */
const sectionArgs = (s: RoofSection): unknown[] => [s.eave, s.vertical, s.thickness, s.bearingInset];

/** A made-up plan: a rectangle, an L, a T, a U, a triangle or a star, at a span. */
function plan(rand: () => number): Pt[] {
  const span = [1e-3, 1, 1e3, 1e5][Math.floor(rand() * 4)]!;
  const u = span * (0.5 + rand());
  const W = u * (2 + 4 * rand());
  const H = u * (2 + 4 * rand());
  const kind = Math.floor(rand() * 7);
  let pts: Pt[];
  if (kind === 0) pts = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
  else if (kind === 1) {
    const c = W * (0.3 + 0.4 * rand());
    const d = H * (0.3 + 0.4 * rand());
    pts = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: d }, { x: c, y: d }, { x: c, y: H }, { x: 0, y: H }];
  } else if (kind === 2) {
    const h = H * 0.6;
    pts = [{ x: W * 0.3, y: 0 }, { x: W * 0.7, y: 0 }, { x: W * 0.7, y: h }, { x: W, y: h }, { x: W, y: H }, { x: 0, y: H }, { x: 0, y: h }, { x: W * 0.3, y: h }];
  } else if (kind === 3) {
    const t = W * 0.25;
    const k = H * 0.5;
    pts = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: W - t, y: H }, { x: W - t, y: k }, { x: t, y: k }, { x: t, y: H }, { x: 0, y: H }];
  } else if (kind === 4) pts = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W * rand(), y: H }];
  else {
    // a star: its points taken in angle order, so the ring is simple
    const n = kind === 5 ? 3 + Math.floor(rand() * 9) : 3 + Math.floor(rand() * 197);
    const angles = Array.from({ length: n }, () => rand() * 2 * Math.PI).sort((a, b) => a - b);
    pts = angles.map((t) => {
      const r = u * (0.5 + 0.5 * rand());
      return { x: r * Math.cos(t), y: r * Math.sin(t) };
    });
  }
  // collinear midpoints, repeated points, the other winding, and a shift
  if (rand() < 0.3) {
    const more: Pt[] = [];
    pts.forEach((p, i) => {
      more.push(p);
      const q = pts[(i + 1) % pts.length]!;
      more.push({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
    });
    pts = more;
  }
  if (rand() < 0.2) pts = [...pts, pts[Math.floor(rand() * pts.length)]!];
  if (rand() < 0.3) pts = [...pts].reverse();
  const dx = (rand() - 0.5) * span * 10;
  const dy = (rand() - 0.5) * span * 10;
  return pts.map((p) => ({ x: p.x + dx, y: p.y + dy }));
}

const EAVES: EaveProfile[] = ["square", "vertical", "horizontal", "double"];
const rand = prng(20261219);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;

function section(): RoofSection {
  const vertical = rand() < 0.05 ? -10 : rand() * 300;
  const thickness = [1e-4, 1, 50 + rand() * 400, 1e5][Math.floor(rand() * 4)]!;
  return { eave: pick(EAVES), vertical, thickness, bearingInset: rand() * 200 };
}

// 1 to 4 and the segment ops: each plan's outline, its grown eaves, the sweeps, and the joined lines of a roof
let shapesWithSweeps = 0;
for (let k = 0; k < 400; k++) {
  const shape = plan(rand);
  const raw = flat(shape);
  const outline = roofOutlineTs(shape);
  agree(viaWasm(1, [raw]), outline, `roofOutline case ${k}`);
  if (outline.length < 2) continue;
  const span = Math.hypot(Math.max(...outline.map((p) => p.x)) - Math.min(...outline.map((p) => p.x)), Math.max(...outline.map((p) => p.y)) - Math.min(...outline.map((p) => p.y)));
  const by = rand() < 0.1 ? -rand() * span : rand() * span * 0.2;
  const eaves = grownTs(outline, by);
  agree(viaWasm(4, [flat(outline), by]), eaves, `grown case ${k}`);
  if (!eaves) continue;
  const gables = new Set<number>();
  for (let g = 0; g < eaves.length; g++) if (rand() < 0.25) gables.add(g);
  const speed = eaves.map((_, i) => (gables.has(i) ? 0 : 1));
  const stops = rand() < 0.4 ? [rand() * span] : [];
  const swept = sweepEdgesTs(eaves, speed, stops);
  agree(viaWasm(2, [flat(eaves), Float64Array.from(speed), Float64Array.from(stops)]), swept, `sweepEdges case ${k}`);
  if (swept && swept.sweeps.length) {
    shapesWithSweeps++;
    nonEmpty++;
    const lines: [Pt, Pt][] = [...swept.ridges];
    for (const b of swept.sweeps) {
      if (!gables.has(b.before)) lines.push([b.a0, b.a1]);
      if (!gables.has(b.after)) lines.push([b.b0, b.b1]);
    }
    // a line running on from itself at another length, and a short one: they must join or go
    if (lines.length) lines.push([lines[0]![0], { x: lines[0]![1].x + 1e-9, y: lines[0]![1].y }]);
    const xs = eaves.map((p) => p.x);
    const tiny = (Math.max(...xs) - Math.min(...xs)) * 1e-5 + 1e-6;
    agree(viaWasm(3, [Float64Array.from(lines.flatMap(([a, b]) => [a.x, a.y, b.x, b.y])), tiny]), joinedLinesTs(lines, tiny), `joinedLines case ${k}`);
  }
}

// 5 to 9: the levels, the pitch and overhang that make them, and the spec's problems, on mixed pitches and sections
for (let k = 0; k < 600; k++) {
  const s = section();
  const pitch = rand() < 0.05 ? Math.PI / 2 + rand() : rand() < 0.05 ? -rand() : 0.001 + rand() * 1.5;
  const eave = (rand() - 0.5) * 4000;
  const bearing = (rand() - 0.5) * 6000;
  const overhang = rand() < 0.05 ? -rand() * 10 : rand() * 600;
  agree(viaWasm(5, [sectionArgs(s), pitch, bearing, overhang]), eaveHeightForTs(s, pitch, bearing, overhang), `eaveHeightFor case ${k}`);
  agree(viaWasm(6, [sectionArgs(s), pitch, eave, overhang]), bearingHeightForTs(s, pitch, eave, overhang), `bearingHeightFor case ${k}`);
  agree(viaWasm(7, [sectionArgs(s), pitch, eave, bearing]), overhangForTs(s, pitch, eave, bearing), `overhangFor case ${k}`);
  agree(viaWasm(8, [sectionArgs(s), eave, bearing, overhang]), pitchForTs(s, eave, bearing, overhang), `pitchFor case ${k}`);
  if (pitchForTs(s, eave, bearing, overhang) !== null) nonEmpty++;
  const outline = Array.from({ length: Math.floor(rand() * 6) }, () => ({ x: rand(), y: rand() }));
  const gables = new Set(Array.from({ length: Math.floor(rand() * 6) }, () => Math.floor(rand() * 6)));
  const spec: RoofSpec = { ...s, outline, gables, pitch, bearingHeight: bearing, overhang, gableWall: 0 };
  agree(viaWasm(9, [pitch, s.thickness, overhang, s.bearingInset, s.eave, s.vertical, outline.length, gables.size]), roofProblemTs(spec), `roofProblem case ${k}`);
}

// buildRoof, which calls the routed steps and builds its solid in TypeScript: the same with the module in use and out of use
const solidOf = (rand2: () => number): RoofSpec | null => {
  const shape = plan(rand2);
  const outline = roofOutlineTs(shape);
  if (outline.length < 3) return null;
  const gables = new Set<number>();
  for (let g = 0; g < outline.length; g++) if (rand2() < 0.2) gables.add(g);
  if (gables.size >= outline.length) return null;
  const span = Math.max(1, Math.max(...outline.map((p) => Math.abs(p.x))));
  return { ...section(), outline, gables, pitch: 0.1 + rand2() * 1.1, bearingHeight: span * 3, overhang: rand2() * span * 0.1, gableWall: rand2() < 0.5 ? 0 : span * 0.5 };
};
for (let k = 0; k < 150; k++) {
  const spec = solidOf(rand);
  if (!spec) continue;
  const withModule = buildRoof(spec);
  await wasm.use(null);
  const withoutModule = buildRoof(spec);
  await wasm.use(bytes);
  cases++;
  check(same(withModule, withoutModule), `buildRoof case ${k} is the same with the module and without`);
  if (withModule) nonEmpty++;
}

// timing: a 200-point star outline
{
  const rand2 = prng(7);
  const star: Pt[] = Array.from({ length: 200 }, (_, i) => {
    const t = (i / 200) * 2 * Math.PI;
    const r = 5000 * (0.6 + 0.4 * rand2());
    return { x: r * Math.cos(t), y: r * Math.sin(t) };
  });
  const outline = roofOutlineTs(star);
  const eaves = grownTs(outline, 0)!;
  const speed = eaves.map(() => 1);
  const time = (f: () => unknown): number => {
    let best = Infinity;
    for (let r = 0; r < 5; r++) {
      const t0 = performance.now();
      for (let i = 0; i < 20; i++) f();
      best = Math.min(best, (performance.now() - t0) / 20);
    }
    return best;
  };
  const sweepArgs = [flat(eaves), Float64Array.from(speed), Float64Array.from([])];
  const tsOutline = time(() => roofOutlineTs(star));
  const wasmOutline = time(() => wasm.strict(1, [flat(star)]));
  const tsSweep = time(() => sweepEdgesTs(eaves, speed, []));
  const wasmSweep = time(() => wasm.strict(2, sweepArgs));
  const tsPitch = time(() => pitchForTs({ eave: "double", vertical: 150, thickness: 200, bearingInset: 20 }, 2700, 3000, 300));
  const wasmPitch = time(() => wasm.strict(8, [["double", 150, 200, 20], 2700, 3000, 300]));
  console.log(`timing, a 200-point star: roofOutline ${(tsOutline * 1000).toFixed(1)} µs TypeScript against ${(wasmOutline * 1000).toFixed(1)} µs module; sweepEdges ${(tsSweep * 1000).toFixed(1)} against ${(wasmSweep * 1000).toFixed(1)}; pitchFor ${(tsPitch * 1000).toFixed(2)} against ${(wasmPitch * 1000).toFixed(2)}`);
}

console.log(`roof shapes: ${cases} comparisons, ${nonEmpty} non-empty, ${handed} handed to the TypeScript, ${shapesWithSweeps} roofs with sweeps, ${failures} failures`);
if (failures) process.exit(1);
