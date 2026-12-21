// Checks building.wasm's op 4001 (rust/src/slab.rs, module 40) against slabShapes.ts's TypeScript body (slabGeometryTs): the same
// solids (each layer's prism, role and material), area and perimeter to the bit, and the same plan, on seeded made-up slabs:
// rectangles, jittered polygons with repeated corners, outlines of two or three corners, holes (kept, dropped when they have
// fewer than three corners), edge offsets in and out, tops above and below zero, build-ups of one to five layers and marks and
// blanks. The TypeScript side runs with the module handed back (wasm.use(null)), so it is the TypeScript alone; the module side
// is slabGeometryWasm. Then the routed function (slabGeometry, module in use) must equal the module. Then times the TypeScript
// against the module on a typical rectangular slab with a hole and a five-layer build-up. Run from web/:
//   npx tsx packages/building/src/slabWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { slabGeometry, slabGeometryTs, slabGeometryWasm, type SlabInput, type SlabLayer } from "./slabShapes.ts";
import type { Pt } from "@rodeo.build/vwx";

let failures = 0;
let cases = 0;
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

/** The TypeScript body alone: the module handed back for the call, then taken again. */
async function tsOnly<T>(f: () => T): Promise<T> {
  await wasm.use(null);
  try {
    return f();
  } finally {
    await wasm.use(bytes);
  }
}

const BUILD_UPS: SlabLayer[][] = [
  [{ name: "Slab", material: "Concrete", thickness: 200 }],
  [
    { name: "Boards", material: "Pine", thickness: 22 },
    { name: "Joists", material: "Softwood Framing", thickness: 220 },
    { name: "Ceiling", material: "Plasterboard", thickness: 13 },
  ],
  [
    { name: "Finish", material: "Oak", thickness: 20 },
    { name: "Screed", material: "Screed", thickness: 65 },
    { name: "Insulation", material: "Rigid Insulation", thickness: 100 },
    { name: "Slab", material: "Concrete", thickness: 150 },
    { name: "Base", material: "Gravel", thickness: 50 },
  ],
];

/** A made-up slab: an outline of two to ten corners (rectangles and jittered polygons, some with repeated corners), holes, offsets, a top and a build-up. */
function randomSlab(r: () => number): SlabInput {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const roundTo = (x: number, step: number): number => Math.round(x / step) * step;
  const shapeKind = r();
  let outline: Pt[];
  if (shapeKind < 0.3) {
    const w = roundTo(f(200, 9000), 5);
    const d = roundTo(f(200, 7000), 5);
    outline = [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: d },
      { x: 0, y: d },
    ];
  } else {
    const n = 2 + Math.floor(r() * 9);
    const cx = f(-500, 500);
    const cy = f(-500, 500);
    const rad = f(100, 4000);
    outline = Array.from({ length: n }, (_, k) => {
      const a = (2 * Math.PI * k) / n + f(-0.3, 0.3);
      const rr = rad * f(0.6, 1.2);
      return { x: roundTo(cx + rr * Math.cos(a), 5), y: roundTo(cy + rr * Math.sin(a), 5) };
    });
    if (r() < 0.2 && outline.length > 1) outline.splice(1, 0, { ...outline[0] });
  }
  const holes: Pt[][] = [];
  if (r() < 0.35) {
    const hw = roundTo(f(50, 400), 5);
    const hx = roundTo(f(100, 800), 5);
    const hy = roundTo(f(100, 800), 5);
    holes.push([
      { x: hx, y: hy },
      { x: hx + hw, y: hy },
      { x: hx + hw, y: hy + hw },
      { x: hx, y: hy + hw },
    ]);
  }
  if (r() < 0.1) holes.push([{ x: 0, y: 0 }, { x: 10, y: 0 }]); // too few corners to keep
  const layers = BUILD_UPS[Math.floor(r() * BUILD_UPS.length)];
  return {
    outline,
    holes,
    top: roundTo(f(-500, 4000), 5),
    edgeOffset: r() < 0.4 ? 0 : roundTo(f(-300, 300), 5),
    layers,
    tint: "#c8b08a",
    mark: r() < 0.5 ? "" : r() < 0.5 ? " S1 " : "F" + Math.floor(r() * 99),
    scale: f(10, 100),
  };
}

for (let k = 0; k < 1400; k++) {
  const input = randomSlab(prng(20000 + k));
  const ts = await tsOnly(() => slabGeometryTs(input));
  const mod = slabGeometryWasm(input);
  cases++;
  check(same(ts, mod), `slab ${k} differs: ${JSON.stringify(input).slice(0, 240)}`);
}

// the routed function, with the module in use, is the module's answer
for (let k = 0; k < 200; k++) {
  const input = randomSlab(prng(21000 + k));
  cases++;
  check(same(slabGeometry(input), slabGeometryWasm(input)), `routed slab ${k} differs from the module`);
}

// not an empty comparison: a rectangular slab with a hole has three layers of prisms, the area less the hole, and a plan
{
  const made = slabGeometryWasm({ outline: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }], holes: [[{ x: 500, y: 500 }, { x: 900, y: 500 }, { x: 900, y: 900 }, { x: 500, y: 900 }]], top: 0, edgeOffset: 0, layers: BUILD_UPS[2], tint: "#c8b08a", mark: "S1", scale: 50 });
  const expected = 4000 * 3000 - 400 * 400;
  check(made.solids.length === 5 && made.solids.every((p) => p.faces.length > 0) && Math.abs(made.area - expected) < 1e-6 && made.perimeter === 14000, `a built slab has five layers, its area less the hole and its perimeter (${made.solids.length} layers, area ${made.area}, perimeter ${made.perimeter})`);
}

// timing: a typical rectangular slab with a hole and a five-layer build-up, TypeScript then module
const typical: SlabInput = { outline: [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }], holes: [[{ x: 1000, y: 1000 }, { x: 1600, y: 1000 }, { x: 1600, y: 1600 }, { x: 1000, y: 1600 }]], top: 0, edgeOffset: 0, layers: BUILD_UPS[2], tint: "#c8b08a", mark: "", scale: 50 };

async function time(label: string, input: SlabInput): Promise<void> {
  const calls = 200;
  await wasm.use(null);
  let tsBest = Infinity;
  for (let round = 0; round < 3; round++) {
    const t0 = performance.now();
    for (let c = 0; c < calls; c++) slabGeometryTs(input);
    tsBest = Math.min(tsBest, (performance.now() - t0) / calls);
  }
  await wasm.use(bytes);
  let modBest = Infinity;
  for (let round = 0; round < 3; round++) {
    const t0 = performance.now();
    for (let c = 0; c < calls; c++) slabGeometryWasm(input);
    modBest = Math.min(modBest, (performance.now() - t0) / calls);
  }
  console.log(`timing ${label}: TypeScript ${tsBest.toFixed(3)} ms, module ${modBest.toFixed(3)} ms per slab (best of 3 x ${calls})`);
}
await time("rectangular slab, hole, five layers", typical);

console.log(`slabWasm check: ${cases} cases compared, ${failures} failures`);
process.exitCode = failures ? 1 : 0;
