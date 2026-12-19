// Checks building.wasm's op 2401 (rust/src/furniture.rs, module 24) against furnitureShapes.ts's TypeScript body (furnitureGeometryTs):
// the same parts and plan to the bit on seeded made-up pieces: every Type, typed and usual sizes, every seat count of a table's
// chairs (2 to 12), every material, the marks and their blanks. Then the inputs the module hands over (a seat count that is not a
// whole number) are handed over, and a built piece has parts and a plan (so the comparison is not empty). Then times the
// TypeScript against the module on a typical table with chairs and on a round table with chairs. Run from web/:
//   npx tsx packages/building/src/furnitureWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { FURNITURE_TYPES, furnitureGeometryTs, furnitureGeometryWasm, type FurnitureInput } from "./furnitureShapes.ts";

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

const MATERIALS = ["Oak", "Carpet Grey", "Stainless Steel", "Walnut", "Painted Timber White", "Leather Tan"];
const COLOURS = ["#c8b08a", "#9a9a9a", "#d9d2c5", "#6e4b2e", "#f3f1ee", "#a0522d"];
const CHAIR_TYPES = ["Dining Table and Chairs", "Round Table and Chairs"];

/** A made-up piece, mostly valid: every Type, typed and usual sizes, every seat count, every material, marks and blanks. */
function randomPiece(r: () => number): FurnitureInput {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const i = (lo: number, hi: number): number => Math.floor(lo + (hi - lo + 1) * r());
  const pick = <T,>(xs: readonly T[]): T => xs[i(0, xs.length - 1)];
  const size = (lo: number, hi: number): number => (r() < 0.2 ? 0 : Math.round(f(lo, hi) / 5) * 5);
  const type = pick(FURNITURE_TYPES);
  const frame = pick(MATERIALS);
  const fabric = pick(MATERIALS);
  return {
    type,
    width: size(300, 3000),
    depth: r() < 0.1 ? 0 : size(300, 2500),
    height: size(300, 2400),
    seats: i(2, 12),
    frame,
    fabric,
    handle: pick(MATERIALS),
    frameColor: pick(COLOURS),
    fabricColor: pick(COLOURS),
    mark: r() < 0.3 ? "" : r() < 0.5 ? "  Bed 1  " : "T-" + i(1, 99),
    scale: f(10, 100),
  };
}

for (let k = 0; k < 1600; k++) {
  const input = randomPiece(prng(9000 + k));
  const ts = furnitureGeometryTs(input);
  let mod: ReturnType<typeof furnitureGeometryWasm>;
  try {
    mod = furnitureGeometryWasm(input);
  } catch (err) {
    if (err instanceof HandedToTypeScript) {
      handed++;
      continue;
    }
    throw err;
  }
  cases++;
  check(same(ts, mod), `piece ${k} differs: ${JSON.stringify(input).slice(0, 300)}`);
}
check(cases >= 1000, `at least 1,000 valid pieces compared (${cases})`);

// the pieces the module hands over: a table's seat count that is not a whole number (the TypeScript builds it, the module
// does not)
for (const type of CHAIR_TYPES) {
  const input: FurnitureInput = { ...randomPiece(prng(5)), type, seats: 2.5 };
  let modHanded = false;
  try {
    furnitureGeometryWasm(input);
  } catch (err) {
    modHanded = err instanceof HandedToTypeScript;
  }
  check(modHanded, `a fractional seat count is handed to the TypeScript (${type})`);
}

// not an empty comparison: a built piece has parts, faces and a plan
{
  const made = furnitureGeometryWasm({ ...randomPiece(prng(7)), type: "Dining Table and Chairs", width: 1800, depth: 900, height: 750, seats: 8, mark: "T1" });
  const faces = made.parts.reduce((sum, p) => sum + p.faces.length, 0);
  check(made.parts.length > 3 && faces > 100 && made.plan.length > 10,`a built table with chairs has parts, faces and a plan (${made.parts.length} parts, ${faces} faces, ${made.plan.length} plan items)`);
}

// timing: a typical table with six chairs, and a round table with four chairs, TypeScript then module
const typical: FurnitureInput = {
  type: "Dining Table and Chairs", width: 1800, depth: 900, height: 750, seats: 6, frame: "Oak", fabric: "Carpet Grey", handle: "Stainless Steel",
  frameColor: "#c8b08a", fabricColor: "#9a9a9a", mark: "", scale: 50,
};
const roundTable: FurnitureInput = { ...typical, type: "Round Table and Chairs", width: 1200, depth: 0, height: 750, seats: 4 };

function time(label: string, input: FurnitureInput): void {
  const calls = 300;
  let tsBest = Infinity;
  let modBest = Infinity;
  for (let round = 0; round < 3; round++) {
    let t0 = performance.now();
    for (let c = 0; c < calls; c++) furnitureGeometryTs(input);
    tsBest = Math.min(tsBest, (performance.now() - t0) / calls);
    t0 = performance.now();
    for (let c = 0; c < calls; c++) furnitureGeometryWasm(input);
    modBest = Math.min(modBest, (performance.now() - t0) / calls);
  }
  console.log(`timing ${label}: TypeScript ${tsBest.toFixed(3)} ms, module ${modBest.toFixed(3)} ms per piece (best of 3 x ${calls})`);
}
time("typical table with six chairs", typical);
time("round table with four chairs", roundTable);

console.log(`furnitureWasm check: ${cases} valid pieces compared, ${handed} handed to the TypeScript, ${failures} failures`);
process.exitCode = failures ? 1 : 0;
