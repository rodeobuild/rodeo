// Checks building.wasm's op 2501 (rust/src/kitchen.rs, module 25) against kitchenShapes.ts's TypeScript body (kitchenGeometryTs):
// the same parts, plan, unit count, worktop area and mark height to the bit, on seeded made-up runs: every layout (base,
// base and wall, tall, island), every handle style, door pattern, sink and hob, worktop on and off, overhangs and upstands,
// lengths from a unit to forty units, and marks and blanks. Then the runs both bodies refuse (no unit width, and more units
// than the bound) are refused by both (the module by handing over). Then times the TypeScript against the module on a typical
// base and wall run with a sink and a hob, and on a tall run. Run from web/:
//   npx tsx packages/building/src/kitchenWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { KITCHEN_HOBS, KITCHEN_LAYOUTS, KITCHEN_SINKS, kitchenGeometryTs, kitchenGeometryWasm, type KitchenInput } from "./kitchenShapes.ts";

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

const MATERIALS = ["Painted Timber White", "Oak", "Walnut", "Stainless Steel", "Carpet Grey"];
const COLOURS = ["#f3f1ee", "#c8b08a", "#6e4b2e", "#9a9a9a"];

/** A made-up run, mostly valid: every layout, handle style, door pattern, sink, hob, worktop and size across its range. */
function randomRun(r: () => number): KitchenInput {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const i = (lo: number, hi: number): number => Math.floor(lo + (hi - lo + 1) * r());
  const pick = <T,>(xs: readonly T[]): T => xs[i(0, xs.length - 1)];
  const worktopMat = pick(MATERIALS);
  return {
    layout: pick(KITCHEN_LAYOUTS),
    handles: pick(["Bar", "Knob", "Handleless"]),
    doors: pick(["Doors", "Drawers", "Mixed"]),
    sink: r() < 0.3 ? "None" : pick(KITCHEN_SINKS.slice(1)),
    hob: r() < 0.3 ? "None" : pick(KITCHEN_HOBS.slice(1)),
    length: Math.round(f(300, 4000) / 5) * 5,
    depth: Math.round(f(300, 900) / 5) * 5,
    plinth: r() < 0.2 ? 0 : f(0, 200),
    baseHeight: f(600, 1000),
    unitWidth: f(100, 900),
    worktop: r() < 0.8,
    worktopThk: f(10, 60),
    worktopOverhang: r() < 0.2 ? 0 : f(0, 40),
    upstand: r() < 0.3 ? 0 : f(0, 150),
    sinkAt: f(-100, 4100),
    hobAt: f(-100, 4100),
    wallHeight: f(200, 900),
    wallDepth: f(100, 400),
    wallBottom: f(0, 1600),
    carcassMat: pick(MATERIALS),
    frontMat: pick(MATERIALS),
    worktopMat,
    handleMat: pick(MATERIALS),
    worktopColor: pick(COLOURS),
    mark: r() < 0.3 ? "" : r() < 0.5 ? "  Run A  " : "K" + i(1, 99),
    scale: f(10, 100),
  };
}

for (let k = 0; k < 1200; k++) {
  const input = randomRun(prng(4000 + k));
  const ts = kitchenGeometryTs(input);
  let mod: ReturnType<typeof kitchenGeometryWasm>;
  try {
    mod = kitchenGeometryWasm(input);
  } catch (err) {
    if (err instanceof HandedToTypeScript) {
      handed++;
      continue;
    }
    throw err;
  }
  cases++;
  check(same(ts, mod), `run ${k} differs: ${JSON.stringify(input).slice(0, 300)}`);
}
check(cases >= 1000, `at least 1,000 valid runs compared (${cases})`);

// the runs both bodies refuse: no unit width, and more units than the bound (the module hands them over, the TypeScript throws)
const refused: KitchenInput[] = [
  { ...randomRun(prng(3)), unitWidth: 0 },
  { ...randomRun(prng(4)), length: 1000100, unitWidth: 100 },
];
for (const input of refused) {
  let tsRefused = false;
  try {
    kitchenGeometryTs(input);
  } catch {
    tsRefused = true;
  }
  let modHanded = false;
  try {
    kitchenGeometryWasm(input);
  } catch (err) {
    modHanded = err instanceof HandedToTypeScript;
  }
  check(tsRefused && modHanded, `a run both bodies refuse is refused (ts ${tsRefused}, module ${modHanded})`);
}

// not an empty comparison: a built run has parts, faces and a plan
{
  const made = kitchenGeometryWasm({ ...randomRun(prng(7)), layout: "Base and Wall Units", sink: "Double Bowl", hob: "5 Ring", worktop: true, length: 3000, depth: 600, unitWidth: 600, mark: "K1" });
  const faces = made.parts.reduce((sum, p) => sum + p.faces.length, 0);
  check(made.parts.length > 6 && faces > 100 && made.plan.length > 10 && made.units === 5, `a built run has parts, faces, a plan and five units (${made.parts.length} parts, ${faces} faces, ${made.plan.length} plan items, ${made.units} units)`);
}

// timing: a typical base and wall run with a sink and a hob, and a tall run
const typical: KitchenInput = {
  layout: "Base and Wall Units", handles: "Bar", doors: "Mixed", sink: "Double Bowl", hob: "5 Ring", length: 3000, depth: 600, plinth: 150,
  baseHeight: 870, unitWidth: 600, worktop: true, worktopThk: 40, worktopOverhang: 20, upstand: 100, sinkAt: 900, hobAt: 2100, wallHeight: 720,
  wallDepth: 320, wallBottom: 1400, carcassMat: "Painted Timber White", frontMat: "Painted Timber White", worktopMat: "Oak", handleMat: "Stainless Steel",
  worktopColor: "#c8b08a", mark: "", scale: 50,
};
const tall: KitchenInput = { ...typical, layout: "Tall Units", sink: "None", hob: "None", wallHeight: 720 };

function time(label: string, input: KitchenInput): void {
  const calls = 300;
  let tsBest = Infinity;
  let modBest = Infinity;
  for (let round = 0; round < 3; round++) {
    let t0 = performance.now();
    for (let c = 0; c < calls; c++) kitchenGeometryTs(input);
    tsBest = Math.min(tsBest, (performance.now() - t0) / calls);
    t0 = performance.now();
    for (let c = 0; c < calls; c++) kitchenGeometryWasm(input);
    modBest = Math.min(modBest, (performance.now() - t0) / calls);
  }
  console.log(`timing ${label}: TypeScript ${tsBest.toFixed(3)} ms, module ${modBest.toFixed(3)} ms per run (best of 3 x ${calls})`);
}
time("base and wall run, sink and hob, five units", typical);
time("tall run, five units", tall);

console.log(`kitchenWasm check: ${cases} valid runs compared, ${handed} handed to the TypeScript, ${failures} failures`);
process.exitCode = failures ? 1 : 0;
