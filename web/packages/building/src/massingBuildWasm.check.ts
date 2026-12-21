// Checks building.wasm's massing ops (rust/src/massing.rs, module 22: op 2202 massing, op 2203 limitsRing) against massingShapes.ts's
// TypeScript bodies (massingTs, limitsRingTs): the walls, floors and roof's faces, the eave line, the lines and whether the pitched
// roof fell back, to the bit, on seeded made-up massings: rectangles, L and jittered outlines, pitched and flat roofs at every eave
// cut, overhangs, wall thicknesses that leave an inner outline and ones that don't, floors drawn and not, floor counts from none to
// too many (both sides refuse), heights of zero. The TypeScript side runs with the module handed back (wasm.use(null)), so it is the
// TypeScript alone; the module side is massing and limitsRing with the module in use. Then times the two on a typical massing.
// Run from web/:
//   npx tsx packages/building/src/massingBuildWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { limitsRing, limitsRingTs, massing, massingTs, type MassingSpec } from "./massingShapes.ts";
import type { EaveProfile } from "./roofShapes.ts";

let failures = 0;
let cases = 0;
let pitchedCount = 0;
let fellBack = 0;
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

/** Two values the same to the bit (NaN, -0 and Infinity included), arrays and objects with the same keys in order. */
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

const EAVES: EaveProfile[] = ["square", "vertical", "horizontal", "double"];

function outline(r: () => number): Pt[] {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const w = Math.round(f(3000, 12000) / 10) * 10;
  const d = Math.round(f(2500, 9000) / 10) * 10;
  if (r() < 0.5) return [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: d }, { x: 0, y: d }];
  const cx = Math.round((w * f(0.3, 0.7)) / 10) * 10;
  const cy = Math.round((d * f(0.3, 0.7)) / 10) * 10;
  return [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: cy }, { x: cx, y: cy }, { x: cx, y: d }, { x: 0, y: d }];
}

function randomSpec(r: () => number): MassingSpec {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const pitched = r() < 0.6;
  let floors = Math.floor(f(0, 7));
  if (r() < 0.03) floors = 1500;
  return {
    outline: outline(r),
    base: Math.round(f(-300, 600) / 10) * 10,
    height: r() < 0.05 ? 0 : Math.round(f(2400, 9000) / 10) * 10,
    floors,
    pitched,
    eave: EAVES[Math.floor(r() * EAVES.length)],
    slope: Math.round(f(10, 60)),
    overhang: r() < 0.2 ? 0 : Math.round(f(0, 400)),
    roofThickness: Math.round(f(50, 250)),
    drawFloors: r() < 0.6,
    slabThickness: r() < 0.1 ? 0 : Math.round(f(100, 300)),
    wallThickness: r() < 0.25 ? 0 : Math.round(f(50, 400)),
  };
}

for (let k = 0; k < 1400; k++) {
  const spec = randomSpec(prng(23000 + k));
  const ts = await tsOnly(() => massingTs(spec));
  const mod = massing(spec);
  cases++;
  if (ts && spec.pitched) pitchedCount++;
  if (ts && ts.fellBack) fellBack++;
  if (ts === null) refused++;
  check(same(ts, mod), `massing ${k} differs (${spec.outline.length} corners, pitched ${spec.pitched}, floors ${spec.floors})`);
}
check(pitchedCount > 300 && refused > 0, `enough pitched massings and refusals are tested (${pitchedCount} pitched, ${refused} refused, ${fellBack} fell back)`);

// limitsRing: outlines moved in and out, both ways round
for (let k = 0; k < 400; k++) {
  const r = prng(24000 + k);
  const ring = outline(r);
  const reach = Math.round((r() * 1200 - 300) / 10) * 10;
  const ts = await tsOnly(() => limitsRingTs(ring, reach));
  const mod = limitsRing(ring, reach);
  cases++;
  check(same(ts, mod), `limits ring ${k} differs at reach ${reach}`);
}

// not an empty comparison: a pitched massing has its walls, floors and a roof with eaves and lines
{
  const made = massing({ outline: [{ x: 0, y: 0 }, { x: 9000, y: 0 }, { x: 9000, y: 6000 }, { x: 0, y: 6000 }], base: 0, height: 3000, floors: 2, pitched: true, eave: "square", slope: 35, overhang: 300, roofThickness: 150, drawFloors: true, slabThickness: 200, wallThickness: 200 });
  check(!!made && made.walls.length > 0 && made.floors.length > 0 && made.roof.length > 4 && made.eaves.length === 4 && made.lines.length >= 4 && !made.fellBack, `a built pitched massing has walls, floors, a roof, eaves and lines (${made?.walls.length} wall faces, ${made?.floors.length} floor faces, ${made?.roof.length} roof faces)`);
}

// timing: a typical pitched massing with two floors, TypeScript then module
const typical: MassingSpec = { outline: [{ x: 0, y: 0 }, { x: 9000, y: 0 }, { x: 9000, y: 6000 }, { x: 0, y: 6000 }], base: 0, height: 6000, floors: 2, pitched: true, eave: "square", slope: 35, overhang: 300, roofThickness: 150, drawFloors: true, slabThickness: 200, wallThickness: 200 };

async function time(label: string, spec: MassingSpec): Promise<void> {
  const calls = 100;
  await wasm.use(null);
  let tsBest = Infinity;
  for (let round = 0; round < 3; round++) {
    const t0 = performance.now();
    for (let c = 0; c < calls; c++) massingTs(spec);
    tsBest = Math.min(tsBest, (performance.now() - t0) / calls);
  }
  await wasm.use(bytes);
  let modBest = Infinity;
  for (let round = 0; round < 3; round++) {
    const t0 = performance.now();
    for (let c = 0; c < calls; c++) massing(spec);
    modBest = Math.min(modBest, (performance.now() - t0) / calls);
  }
  console.log(`timing ${label}: TypeScript ${tsBest.toFixed(3)} ms, module ${modBest.toFixed(3)} ms per massing (best of 3 x ${calls})`);
}
await time("pitched two-floor massing", typical);

console.log(`massingBuildWasm check: ${cases} cases compared (${pitchedCount} pitched, ${refused} refused), ${failures} failures`);
process.exitCode = failures ? 1 : 0;
