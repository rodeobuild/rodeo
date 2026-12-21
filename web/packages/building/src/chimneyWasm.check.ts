// Checks building.wasm's op 3801 (rust/src/chimney.rs, module 38) against chimneyShapes.ts's TypeScript body (chimneyGeometryTs):
// the same parts (the stack, its recess and lintel, the flues' hollow top, the corbelled, slab or no cap, the pots, the
// flashing's four sloped plates and the hearth) and plan (outline, flue holes, dashed recess and hearth) to the bit on seeded
// made-up chimneys: one to four flues, each cap and pot kind, flashing and fireplace on or off, sizes typed and small, marks and
// blanks. The TypeScript side runs with the module handed back (wasm.use(null)), so it is the TypeScript alone; the module
// side is chimneyGeometryWasm. Then the routed function (chimneyGeometry, module in use) must equal the module. Then times the
// TypeScript against the module on a typical chimney with a fireplace and flashing. Run from web/:
//   npx tsx packages/building/src/chimneyWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { chimneyGeometry, chimneyGeometryTs, chimneyGeometryWasm, CHIMNEY_CAPS, CHIMNEY_POTS, type ChimneyInput } from "./chimneyShapes.ts";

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

const MATERIALS = ["Brick Red", "Brick Buff", "Stone Grey"];
const TINTS = ["#b5523b", "#d8c9a8", "#8a8a8a"];

/** A made-up chimney: one to four flues, every cap and pot kind, flashing and a fireplace on or off, sizes typed or small. */
function randomChimney(r: () => number): ChimneyInput {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const size = (lo: number, hi: number): number => (r() < 0.1 ? 0 : Math.round(f(lo, hi) / 5) * 5);
  const fire = r() < 0.4;
  const flashing = r() < 0.4;
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const mat = pick(MATERIALS);
  return {
    width: Math.max(100, size(300, 2000)),
    depth: Math.max(100, size(200, 1200)),
    height: Math.max(600, size(600, 9000)),
    bottom: Math.round(f(-300, 600) / 5) * 5,
    flues: 1 + Math.floor(r() * 4),
    flueSize: Math.max(50, size(100, 400)),
    cap: pick(CHIMNEY_CAPS),
    pots: pick(CHIMNEY_POTS),
    potHeight: Math.max(50, size(100, 800)),
    flashing,
    roofPitch: flashing ? f(5, 70) : 35,
    roofAt: Math.round(f(1000, 9000) / 5) * 5,
    fireplace: fire,
    openingWidth: fire ? Math.max(100, size(200, 1000)) : 0,
    openingHeight: fire ? Math.max(100, size(200, 900)) : 0,
    material: mat,
    tint: TINTS[MATERIALS.indexOf(mat)],
    capMat: pick(["Concrete", "Stone Grey", "Brick Red"]),
    mark: r() < 0.5 ? "" : r() < 0.5 ? " CH1 " : "C" + Math.floor(r() * 99),
    scale: f(10, 100),
  };
}

for (let k = 0; k < 1400; k++) {
  const input = randomChimney(prng(16000 + k));
  const ts = await tsOnly(() => chimneyGeometryTs(input));
  const mod = chimneyGeometryWasm(input);
  cases++;
  check(same(ts, mod), `chimney ${k} differs: ${JSON.stringify(input).slice(0, 240)}`);
}

// the routed function, with the module in use, is the module's answer
for (let k = 0; k < 200; k++) {
  const input = randomChimney(prng(17000 + k));
  cases++;
  check(same(chimneyGeometry(input), chimneyGeometryWasm(input)), `routed chimney ${k} differs from the module`);
}

// not an empty comparison: a fireplace chimney with flashing has all its parts and the dashed runs
{
  const made = chimneyGeometryWasm({ width: 900, depth: 450, height: 6500, bottom: 0, flues: 2, flueSize: 225, cap: "Corbelled", pots: "Round", potHeight: 450, flashing: true, roofPitch: 35, roofAt: 4500, fireplace: true, openingWidth: 600, openingHeight: 650, material: "Brick Red", tint: "#b5523b", capMat: "Concrete", mark: "C1", scale: 50 });
  const faces = made.solids.reduce((sum, p) => sum + p.faces.length, 0);
  const dashed = made.plan.filter((p) => "hidden" in (p.shape as object)).length;
  check(made.solids.length >= 8 && faces > 200 && dashed === 2 && made.plan.length >= 6, `a built fireplace chimney has parts, faces, two dashed runs and a plan (${made.solids.length} parts, ${faces} faces, ${made.plan.length} plan items)`);
}

// timing: a typical chimney with a fireplace and flashing, TypeScript then module
const typical: ChimneyInput = { width: 900, depth: 450, height: 6500, bottom: 0, flues: 2, flueSize: 225, cap: "Corbelled", pots: "Round", potHeight: 450, flashing: true, roofPitch: 35, roofAt: 4500, fireplace: true, openingWidth: 600, openingHeight: 650, material: "Brick Red", tint: "#b5523b", capMat: "Concrete", mark: "", scale: 50 };

async function time(label: string, input: ChimneyInput): Promise<void> {
  const calls = 200;
  await wasm.use(null);
  let tsBest = Infinity;
  for (let round = 0; round < 3; round++) {
    const t0 = performance.now();
    for (let c = 0; c < calls; c++) chimneyGeometryTs(input);
    tsBest = Math.min(tsBest, (performance.now() - t0) / calls);
  }
  await wasm.use(bytes);
  let modBest = Infinity;
  for (let round = 0; round < 3; round++) {
    const t0 = performance.now();
    for (let c = 0; c < calls; c++) chimneyGeometryWasm(input);
    modBest = Math.min(modBest, (performance.now() - t0) / calls);
  }
  console.log(`timing ${label}: TypeScript ${tsBest.toFixed(3)} ms, module ${modBest.toFixed(3)} ms per chimney (best of 3 x ${calls})`);
}
await time("two flues, fireplace and flashing", typical);

console.log(`chimneyWasm check: ${cases} cases compared, ${failures} failures`);
process.exitCode = failures ? 1 : 0;
