// Checks building.wasm's op 2301 (rust/src/stair.rs, module 23) against stairShapes.ts's TypeScript body (stairGeometryTs):
// the same geometry to the bit on seeded made-up stairs: every layout (straight, with a landing, L and U, left and right),
// every structure, infill, flag and mark, risers of many sizes, landings after many risers or none, spindle gaps down to
// zero (both bodies bound them at 1 mm), and the settings the TypeScript refuses (a riser size of zero, which makes an
// infinite riser count) are refused by both. Then times the TypeScript against the module on a typical stair and on a
// U-landing stair with glass. Run from web/:
//   npx tsx packages/building/src/stairWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { stairGeometryTs, stairGeometryWasm, type StairInput } from "./stairShapes.ts";

let failures = 0;
let cases = 0;
let handed = 0;
let refused = 0;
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

/** A made-up stair, mostly valid: every choice, every flag, sizes across their ranges. */
function randomStair(r: () => number): StairInput {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const i = (lo: number, hi: number): number => Math.floor(lo + (hi - lo + 1) * r());
  const pick = <T,>(xs: readonly T[]): T => xs[i(0, xs.length - 1)];
  const flag = (): boolean => r() < 0.5;
  return {
    W: Math.round(f(400, 1500) / 5) * 5,
    H: Math.round(f(1500, 4000) / 10) * 10,
    G: f(100, 300),
    N: r() < 0.2 ? 0 : f(0, 40),
    TT: r() < 0.1 ? 0 : f(10, 60),
    RT: f(5, 40),
    S: f(10, 60),
    SD: f(100, 400),
    RH: f(600, 1100),
    RS: f(20, 80),
    NS: f(40, 140),
    CUT: r() < 0.1 ? 0 : f(0, 4000),
    RiserMax: f(120, 260),
    config: i(0, 5),
    structure: i(0, 3),
    infill: i(0, 3),
    openRisers: flag(),
    railLeft: r() < 0.8,
    railRight: r() < 0.8,
    showNumbers: flag(),
    showArrow: r() < 0.8,
    landingAfter: r() < 0.3 ? 0 : i(1, 12),
    landingDepth: r() < 0.3 ? 0 : f(0, 1400),
    flightGap: f(0, 400),
    waistThk: f(60, 300),
    // a spindle gap of zero (or a few mm) makes the TypeScript count a near-infinite run of spindles, so the made-up ones are real gaps
    spindleGap: f(40, 160),
    scale: f(0.5, 100),
    mark: pick(["", "  ", "1F", " Stair A "]),
    mats: { tread: pick(["Oak", "Ash"]), riser: "Painted Timber White", string: pick(["Oak", "Steel"]), rail: "Oak", infill: pick(["Glass", "Brass"]) },
  };
}

const r = prng(20261219);
const RANDOM = 1500;
const seenConfig = new Set<number>();
const seenStructure = new Set<number>();
const seenInfill = new Set<number>();
let bothRails = 0;
let landedAt = 0;
for (let k = 0; k < RANDOM; k++) {
  const input = randomStair(r);
  let ts: unknown;
  try {
    ts = stairGeometryTs(input);
  } catch {
    refused++;
    continue;
  }
  let mod: unknown;
  try {
    mod = stairGeometryWasm(input);
  } catch (err) {
    if (err instanceof HandedToTypeScript) {
      handed++;
      continue;
    }
    throw err;
  }
  cases++;
  seenConfig.add(input.config);
  seenStructure.add(input.structure);
  seenInfill.add(input.infill);
  if (input.railLeft && input.railRight) bothRails++;
  if (input.landingAfter > 0 && input.config > 0) landedAt++;
  check(same(ts, mod), `stair ${k} differs: ${JSON.stringify(input).slice(0, 300)}`);
}
check(cases >= 1000, `at least 1,000 valid stairs compared (${cases})`);
check(seenConfig.size === 6 && seenStructure.size === 4 && seenInfill.size === 4, `every configuration (${seenConfig.size}/6), structure (${seenStructure.size}/4) and infill (${seenInfill.size}/4) is compared`);
check(bothRails > 100 && landedAt > 100, `turning stairs with both handrails (${bothRails}) and with a landing set (${landedAt}) are compared`);

// not an empty comparison: a stair built by the module has parts, faces and plan items
{
  const made = stairGeometryWasm({ ...randomStair(prng(7)), config: 4, structure: 0, infill: 1, landingAfter: 5, landingDepth: 900, flightGap: 100, RiserMax: 190, H: 2700, W: 1000 });
  const faces = made.parts.reduce((sum, p) => sum + p.faces.length, 0);
  check(made.parts.length > 5 && faces > 50 && made.plan.length > 5, `a built stair has parts, faces and a plan (${made.parts.length} parts, ${faces} faces)`);
}

// settings the TypeScript refuses (an infinite riser count): both refuse, the module by handing over
const refusals: StairInput[] = [
  { ...randomStair(prng(1)), RiserMax: 0 },
  { ...randomStair(prng(2)), RiserMax: 0, config: 1 },
];
for (const input of refusals) {
  let tsRefused = false;
  try {
    stairGeometryTs(input);
  } catch {
    tsRefused = true;
  }
  let modHanded = false;
  try {
    stairGeometryWasm(input);
  } catch (err) {
    modHanded = err instanceof HandedToTypeScript;
  }
  check(tsRefused && modHanded, `a zero riser size is refused by both (ts ${tsRefused}, module ${modHanded})`);
}

// spindle gaps the count can't use: with spindles, a gap of zero, NaN or infinity is refused by both bodies (the module by handing
// over). A gap of 0.5 is a finite number above zero, so both bodies build it (thousands of spindles, the same to the bit); the kind
// refuses gaps under 20 mm before the package is asked. Without spindles (Glass) no gap is counted, so both bodies build any gap.
for (const gap of [0, Number.NaN, Number.POSITIVE_INFINITY]) {
  const input = { ...randomStair(prng(3)), infill: 0, spindleGap: gap };
  let tsRefused = false;
  try {
    stairGeometryTs(input);
  } catch {
    tsRefused = true;
  }
  let modHanded = false;
  try {
    stairGeometryWasm(input);
  } catch (err) {
    modHanded = err instanceof HandedToTypeScript;
  }
  check(tsRefused && modHanded, `a spindle gap of ${gap} is refused by both (ts ${tsRefused}, module ${modHanded})`);
}
// timing: a typical stair (straight, closed strings, spindles) and a U-landing stair with glass, TypeScript then module
const typical: StairInput = {
  W: 900, H: 2700, G: 250, N: 25, TT: 40, RT: 20, S: 32, SD: 275, RH: 900, RS: 45, NS: 90, CUT: 1200, RiserMax: 190,
  config: 0, structure: 0, infill: 0, openRisers: false, railLeft: true, railRight: true, showNumbers: false, showArrow: true,
  landingAfter: 0, landingDepth: 0, flightGap: 100, waistThk: 150, spindleGap: 99, scale: 50, mark: "",
  mats: { tread: "Oak", riser: "Painted Timber White", string: "Painted Timber White", rail: "Oak", infill: "Painted Timber White" },
};
const uGlass: StairInput = { ...typical, W: 1200, H: 3300, config: 4, structure: 0, infill: 1, landingAfter: 6, landingDepth: 1000, flightGap: 120, showNumbers: true, mark: "UP" };
{
  // a gap of 0.5 is a finite number above zero: both bodies build it the same (thousands of spindles)
  const half = { ...typical, spindleGap: 0.5 };
  check(same(stairGeometryTs(half), stairGeometryWasm(half)), "a spindle gap of 0.5 builds the same to the bit in both bodies");
  // no spindles are counted with Glass, so a zero gap is no problem there: both build it the same
  const glassGap = { ...typical, infill: 1, spindleGap: 0 };
  check(same(stairGeometryTs(glassGap), stairGeometryWasm(glassGap)), "a zero spindle gap with Glass (no spindles counted) builds the same in both bodies");
}

function time(label: string, input: StairInput): void {
  const calls = 300;
  let tsBest = Infinity;
  let modBest = Infinity;
  for (let round = 0; round < 3; round++) {
    let t0 = performance.now();
    for (let c = 0; c < calls; c++) stairGeometryTs(input);
    tsBest = Math.min(tsBest, (performance.now() - t0) / calls);
    t0 = performance.now();
    for (let c = 0; c < calls; c++) stairGeometryWasm(input);
    modBest = Math.min(modBest, (performance.now() - t0) / calls);
  }
  console.log(`timing ${label}: TypeScript ${tsBest.toFixed(3)} ms, module ${modBest.toFixed(3)} ms per stair (best of 3 x ${calls})`);
}
time("typical straight stair", typical);
time("U-landing glass stair", uGlass);

console.log(`stairWasm check: ${cases} valid stairs compared, ${handed} handed to the TypeScript, ${refused} refused by both, ${failures} failures`);
process.exitCode = failures ? 1 : 0;
