// Checks building.wasm's op 3901 (rust/src/beam.rs, module 39) against beamShapes.ts's TypeScript body (beamGeometryTs): the same
// solids (every piece's role, material, density-weighted volume and faces), total volume and weight to the bit, and the same plan,
// on seeded made-up beams: every shape and one it does not know, slopes from -45 to 45, end plates on and off, sections typed and
// small or zero. The TypeScript side runs with the module handed back (wasm.use(null)), so it is the TypeScript alone; the module
// side is beamGeometryWasm. Then the routed function (beamGeometry, module in use) must equal the module. Then times the
// TypeScript against the module on a typical steel I-beam with end plates and a timber beam. Run from web/:
//   npx tsx packages/building/src/beamWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { BEAM_SHAPES, beamGeometry, beamGeometryTs, beamGeometryWasm, type BeamInput } from "./beamShapes.ts";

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

const MATERIALS = ["Softwood Framing", "Oak", "Steel", "Concrete"];
const SHAPES: string[] = [...BEAM_SHAPES, "Mystery Section"];

/** A made-up beam: any shape, slopes from -45 to 45, end plates on or off, sections typed or small or zero. */
function randomBeam(r: () => number): BeamInput {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const size = (lo: number, hi: number): number => (r() < 0.08 ? 0 : Math.round(f(lo, hi) / 5) * 5);
  const shape = SHAPES[Math.floor(r() * SHAPES.length)];
  return {
    length: Math.max(100, Math.round(f(100, 9000) / 5) * 5),
    shape,
    width: size(20, 400),
    depth: size(20, 900),
    flange: size(1, 60),
    web: size(1, 60),
    bottom: Math.round(f(-500, 4000) / 5) * 5,
    slope: r() < 0.4 ? 0 : Math.round(f(-45, 45)),
    bearing: r() < 0.3 ? 0 : Math.round(f(0, 600) / 5) * 5,
    endPlates: r() < 0.5,
    material: MATERIALS[Math.floor(r() * MATERIALS.length)],
    mark: r() < 0.5 ? "" : r() < 0.5 ? " B1 " : "B" + Math.floor(r() * 99),
    scale: f(10, 100),
  };
}

for (let k = 0; k < 1400; k++) {
  const input = randomBeam(prng(18000 + k));
  const ts = await tsOnly(() => beamGeometryTs(input));
  const mod = beamGeometryWasm(input);
  cases++;
  check(same(ts, mod), `beam ${k} differs: ${JSON.stringify(input).slice(0, 240)}`);
}

// the routed function, with the module in use, is the module's answer
for (let k = 0; k < 200; k++) {
  const input = randomBeam(prng(19000 + k));
  cases++;
  check(same(beamGeometry(input), beamGeometryWasm(input)), `routed beam ${k} differs from the module`);
}

// not an empty comparison: a steel I-beam with end plates has its flanges, web and two plates, and a flitch has three pieces
{
  const steel: BeamInput = { length: 4000, shape: "Steel I-Section", width: 150, depth: 300, flange: 12, web: 8, bottom: 2400, slope: 0, bearing: 100, endPlates: true, material: "Steel", mark: "B1", scale: 50 };
  const made = beamGeometryWasm(steel);
  const roles = made.solids.map((p) => p.role);
  check(roles.filter((r) => r === "Flange").length === 2 && roles.includes("Web") && roles.filter((r) => r === "End Plate").length === 2 && made.volume > 0 && made.kg > 0, `a built steel I-beam has two flanges, a web, two end plates, a volume and a weight (${roles.join(", ")})`);
  const flitch = beamGeometryWasm({ ...steel, shape: "Flitch (Timber and Steel)", width: 120, depth: 200, endPlates: false });
  check(flitch.solids.length === 3 && flitch.solids[1].material === "Steel", "a built flitch has two timbers and a steel plate");
}

// timing: a typical steel I-beam with end plates and a timber beam, TypeScript then module
const steelT: BeamInput = { length: 4000, shape: "Steel I-Section", width: 150, depth: 300, flange: 12, web: 8, bottom: 2400, slope: 0, bearing: 100, endPlates: true, material: "Steel", mark: "", scale: 50 };
const timberT: BeamInput = { ...steelT, shape: "Timber", width: 100, depth: 250, endPlates: false, material: "Softwood Framing" };

async function time(label: string, input: BeamInput): Promise<void> {
  const calls = 200;
  await wasm.use(null);
  let tsBest = Infinity;
  for (let round = 0; round < 3; round++) {
    const t0 = performance.now();
    for (let c = 0; c < calls; c++) beamGeometryTs(input);
    tsBest = Math.min(tsBest, (performance.now() - t0) / calls);
  }
  await wasm.use(bytes);
  let modBest = Infinity;
  for (let round = 0; round < 3; round++) {
    const t0 = performance.now();
    for (let c = 0; c < calls; c++) beamGeometryWasm(input);
    modBest = Math.min(modBest, (performance.now() - t0) / calls);
  }
  console.log(`timing ${label}: TypeScript ${tsBest.toFixed(3)} ms, module ${modBest.toFixed(3)} ms per beam (best of 3 x ${calls})`);
}
await time("steel I-beam with end plates", steelT);
await time("timber beam", timberT);

console.log(`beamWasm check: ${cases} cases compared, ${failures} failures`);
process.exitCode = failures ? 1 : 0;
