// Checks building.wasm's op 3601 (rust/src/sanitary.rs, module 36) against sanitaryShapes.ts's TypeScript body (sanitaryGeometryTs):
// the same parts and plan to the bit on seeded made-up fixtures: every Type, usual and typed sizes, both handednesses, every
// material, the marks and their blanks, and a Type the module does not build. The TypeScript side runs with the module handed
// back (wasm.use(null)), so it is the TypeScript alone; the module side is sanitaryGeometryWasm. Then the routed function
// (sanitaryGeometry, with the module in use) must equal the module. Then times the TypeScript against the module on a typical WC
// and a typical shower enclosure. Run from web/:
//   npx tsx packages/building/src/sanitaryWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { SANITARY_TYPES, sanitaryGeometry, sanitaryGeometryTs, sanitaryGeometryWasm, type SanitaryInput } from "./sanitaryShapes.ts";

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

const MATERIALS = ["Ceramic Tile White", "Stainless Steel", "Chrome", "Glass Clear", "Ceramic Tile Grey", "Paint White"];
const MARKS = ["", "  WC1  ", "B-2", "   "];

/** A made-up fixture, mostly valid: every Type (and one it does not build), usual and typed sizes, both handednesses. */
function randomFixture(r: () => number): SanitaryInput {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const size = (lo: number, hi: number): number => (r() < 0.35 ? 0 : Math.round(f(lo, hi) / 5) * 5);
  const type = r() < 0.04 ? "Unknown Fixture" : pick(SANITARY_TYPES);
  return {
    type,
    width: size(200, 2400),
    depth: size(200, 2000),
    height: r() < 0.35 ? 0 : Math.round(f(40, 2200) / 5) * 5,
    left: r() < 0.5,
    body: pick(MATERIALS),
    fit: pick(MATERIALS),
    glass: pick(["Glass", "Glass Clear Tinted"]),
    mark: pick(MARKS),
    scale: f(10, 100),
  };
}

for (let k = 0; k < 1400; k++) {
  const input = randomFixture(prng(12000 + k));
  const ts = await tsOnly(() => sanitaryGeometryTs(input));
  const mod = sanitaryGeometryWasm(input);
  cases++;
  check(same(ts, mod), `fixture ${k} differs: ${JSON.stringify(input).slice(0, 240)}`);
}
check(cases >= 1300, `at least 1,300 fixtures compared (${cases})`);

// the routed function, with the module in use, is the module's answer
for (let k = 0; k < 200; k++) {
  const input = randomFixture(prng(13000 + k));
  cases++;
  check(same(sanitaryGeometry(input), sanitaryGeometryWasm(input)), `routed fixture ${k} differs from the module`);
}

// not an empty comparison: a built bath and an enclosure have parts, faces and a plan with words
{
  const bath = sanitaryGeometryWasm({ type: "Freestanding Bath", width: 0, depth: 0, height: 0, left: true, body: "Ceramic Tile White", fit: "Chrome", glass: "Glass", mark: "B1", scale: 50 });
  const faces = bath.solids.reduce((sum, p) => sum + p.faces.length, 0);
  check(bath.solids.length >= 4 && faces > 100 && bath.plan.length >= 4,`a built freestanding bath has parts, faces and a plan (${bath.solids.length} parts, ${faces} faces, ${bath.plan.length} plan items)`);
  const enc = sanitaryGeometryWasm({ type: "Shower Enclosure", width: 0, depth: 0, height: 0, left: false, body: "Ceramic Tile White", fit: "Chrome", glass: "Glass", mark: "", scale: 50 });
  check(enc.solids.some((p) => p.role === "Glass") && enc.plan.length >= 6, `a built shower enclosure has glass and a plan (${enc.solids.length} parts, ${enc.plan.length} plan items)`);
}

// timing: a typical WC and a typical shower enclosure, TypeScript then module
const wc: SanitaryInput = { type: "WC", width: 0, depth: 0, height: 0, left: true, body: "Ceramic Tile White", fit: "Chrome", glass: "Glass", mark: "", scale: 50 };
const enc: SanitaryInput = { type: "Shower Enclosure", width: 900, depth: 900, height: 0, left: true, body: "Ceramic Tile White", fit: "Chrome", glass: "Glass", mark: "S1", scale: 50 };

async function time(label: string, input: SanitaryInput): Promise<void> {
  const calls = 200;
  await wasm.use(null);
  let tsBest = Infinity;
  for (let round = 0; round < 3; round++) {
    const t0 = performance.now();
    for (let c = 0; c < calls; c++) sanitaryGeometryTs(input);
    tsBest = Math.min(tsBest, (performance.now() - t0) / calls);
  }
  await wasm.use(bytes);
  let modBest = Infinity;
  for (let round = 0; round < 3; round++) {
    const t0 = performance.now();
    for (let c = 0; c < calls; c++) sanitaryGeometryWasm(input);
    modBest = Math.min(modBest, (performance.now() - t0) / calls);
  }
  console.log(`timing ${label}: TypeScript ${tsBest.toFixed(3)} ms, module ${modBest.toFixed(3)} ms per fixture (best of 3 x ${calls})`);
}
await time("WC, usual size", wc);
await time("shower enclosure, 900 wide", enc);

console.log(`sanitaryWasm check: ${cases} cases compared, ${failures} failures`);
process.exitCode = failures ? 1 : 0;
