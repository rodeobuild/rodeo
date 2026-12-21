// Checks building.wasm's roof shape op 10 (rust/src/roof_shape.rs, buildRoof) against roofShapes.ts's TypeScript body (buildRoofTs):
// the same eave line, lines, solid faces (their corners to the bit), area, eave top and ridge height, on seeded made-up roofs:
// rectangles, L and T plans, jittered polygons, gables on some edges, pitches from 15 to 60 degrees, slopes at other pitches on
// some edges, each eave cut, overhangs and bearing inset, a gable wall on some, and roofs that can't be worked out (both sides
// must say null). The TypeScript side runs with the module handed back (wasm.use(null)), so it is the TypeScript alone; the
// module side is buildRoof with the module in use. Then times the two on a hipped rectangle and a 24-sided polygon. Run from web/:
//   npx tsx packages/building/src/roofBuildWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { buildRoof, buildRoofTs, type EaveProfile, type RoofSpec } from "./roofShapes.ts";

let failures = 0;
let cases = 0;
let valid = 0;
let withGables = 0;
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

/** A plan of the kind the roof is drawn over: a rectangle, an L, a T, or a jittered polygon, counter-clockwise. */
function plan(r: () => number): Pt[] {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const k = r();
  const w = Math.round(f(3000, 12000) / 10) * 10;
  const d = Math.round(f(2500, 9000) / 10) * 10;
  if (k < 0.3) return [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: d }, { x: 0, y: d }];
  if (k < 0.5) {
    const cx = Math.round((w * f(0.3, 0.7)) / 10) * 10;
    const cy = Math.round((d * f(0.3, 0.7)) / 10) * 10;
    return [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: cy }, { x: cx, y: cy }, { x: cx, y: d }, { x: 0, y: d }];
  }
  if (k < 0.65) {
    const t = Math.round((w * f(0.2, 0.4)) / 10) * 10;
    const u = Math.round((w * f(0.6, 0.8)) / 10) * 10;
    const h = Math.round((d * f(0.3, 0.6)) / 10) * 10;
    return [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: u, y: h }, { x: u, y: d }, { x: t, y: d }, { x: t, y: h }, { x: 0, y: h }];
  }
  const n = 3 + Math.floor(r() * 7);
  const rad = f(2000, 6000);
  return Array.from({ length: n }, (_, i) => {
    const a = (2 * Math.PI * i) / n + f(-0.2, 0.2);
    const rr = rad * f(0.7, 1.15);
    return { x: Math.round(rr * Math.cos(a)), y: Math.round(rr * Math.sin(a)) };
  });
}

function randomRoof(r: () => number): RoofSpec {
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  const outline = plan(r);
  const n = outline.length;
  const gables = new Set<number>();
  if (r() < 0.3) for (let e = 0; e < n; e++) if (r() < 0.25) gables.add(e);
  const slopes = new Map<number, number>();
  if (r() < 0.25) {
    for (let e = 0; e < n; e++) if (!gables.has(e) && r() < 0.4) slopes.set(e, (f(20, 60) * Math.PI) / 180);
  }
  return {
    eave: EAVES[Math.floor(r() * EAVES.length)],
    vertical: Math.round(f(0, 200)),
    thickness: Math.round(f(50, 250)),
    bearingInset: Math.round(f(0, 100)),
    outline,
    gables,
    pitch: (f(15, 60) * Math.PI) / 180,
    ...(slopes.size ? { slopes } : {}),
    bearingHeight: Math.round(f(2000, 4000)),
    overhang: r() < 0.2 ? 0 : Math.round(f(0, 400)),
    gableWall: r() < 0.3 ? 150 : 0,
  };
}

for (let k = 0; k < 1400; k++) {
  const spec = randomRoof(prng(22000 + k));
  const ts = await tsOnly(() => buildRoofTs(spec));
  const mod = buildRoof(spec);
  cases++;
  if (ts) valid++;
  if (ts && spec.gables.size) withGables++;
  check(same(ts, mod), `roof ${k} differs (${spec.outline.length} corners, ${spec.gables.size} gables, eave ${spec.eave})`);
}
check(valid > 500 && withGables > 100, `enough roofs are worked out and have gables to test (${valid} valid, ${withGables} with gables)`);

// the solid has faces, and the module's roof has eaves, lines and an area (not an empty comparison)
{
  const made = buildRoof({ eave: "square", vertical: 0, thickness: 150, bearingInset: 40, outline: [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 5000 }, { x: 0, y: 5000 }], gables: new Set(), pitch: (35 * Math.PI) / 180, bearingHeight: 2700, overhang: 300, gableWall: 0 });
  check(!!made && made.solid.length > 8 && made.lines.length >= 4 && made.area > 0 && made.highest > made.eaveTop, `a hipped rectangle has faces, its lines, an area and a ridge above the eave (${made?.solid.length} faces, ${made?.lines.length} lines)`);
}

// timing: a hipped rectangle and a 24-sided polygon, TypeScript then module
const hip: RoofSpec = { eave: "square", vertical: 0, thickness: 150, bearingInset: 40, outline: [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 5000 }, { x: 0, y: 5000 }], gables: new Set(), pitch: (35 * Math.PI) / 180, bearingHeight: 2700, overhang: 300, gableWall: 0 };
const polyRad = 4000;
const poly24: RoofSpec = { ...hip, outline: Array.from({ length: 24 }, (_, i) => ({ x: Math.round(polyRad * Math.cos((2 * Math.PI * i) / 24)), y: Math.round(polyRad * Math.sin((2 * Math.PI * i) / 24)) })) };

async function time(label: string, spec: RoofSpec): Promise<void> {
  const calls = 100;
  await wasm.use(null);
  let tsBest = Infinity;
  for (let round = 0; round < 3; round++) {
    const t0 = performance.now();
    for (let c = 0; c < calls; c++) buildRoofTs(spec);
    tsBest = Math.min(tsBest, (performance.now() - t0) / calls);
  }
  await wasm.use(bytes);
  let modBest = Infinity;
  for (let round = 0; round < 3; round++) {
    const t0 = performance.now();
    for (let c = 0; c < calls; c++) buildRoof(spec);
    modBest = Math.min(modBest, (performance.now() - t0) / calls);
  }
  console.log(`timing ${label}: TypeScript ${tsBest.toFixed(3)} ms, module ${modBest.toFixed(3)} ms per roof (best of 3 x ${calls})`);
}
await time("hipped rectangle", hip);
await time("24-sided polygon", poly24);

console.log(`roofBuildWasm check: ${cases} cases compared (${valid} roofs worked out), ${failures} failures`);
process.exitCode = failures ? 1 : 0;
