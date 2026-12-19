// Checks wallPaths in agent.wasm (operation 23, ../rust/src/wallpaths.rs) against wallPathsTs, the same chaining in
// TypeScript. Made-up walls: lattices of ends with jitter inside the snap distance, junctions of three and four walls,
// closed loops, thickness steps, openings on the walls, and duplicate walls; plus the readings of the sample plans of
// plan.check.ts (read in TypeScript). Then times the TypeScript against the module on 1,000 walls. Run from web/:
//   npx tsx packages/agent/src/planWallPathsWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";
import { readPlanTs, wallPathsTs, type PlanReading, type PlanWallPath } from "./plan.ts";

let failures = 0;
let cases = 0;
let withRuns = 0;

function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../agent.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `agent.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
const rnd = prng(20261220);
const P = (x: number, y: number): Pt => ({ x, y });

/** a made-up reading: walls between the points of a jittered lattice, a few thicknesses, some openings */
function lattice(rng: () => number): PlanReading {
  const n = 2 + Math.floor(rng() * 5);
  const step = 800 + rng() * 2000;
  const jitter = (): number => (rng() - 0.5) * 12;
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) pts.push(P(i * step + jitter(), j * step + jitter()));
  const thick = [100, 100.2, 150, 150.4, 200, 300];
  const walls: PlanReading["walls"] = [];
  const count = 2 + Math.floor(rng() * n * n * 2);
  for (let k = 0; k < count; k++) {
    const a = pts[Math.floor(rng() * pts.length)];
    const b = rng() < 0.5 ? pts[Math.floor(rng() * pts.length)] : pts[(Math.floor(rng() * pts.length) + 1) % pts.length];
    if (a === b) continue;
    walls.push({ a, b, thickness: thick[Math.floor(rng() * thick.length)], ids: [`w${k}`] });
  }
  const openings: PlanReading["openings"] = [];
  const types = ["door", "window", "opening"] as const;
  const ko = Math.floor(rng() * 4);
  for (let k = 0; k < ko && walls.length; k++) {
    const wall = Math.floor(rng() * walls.length);
    const w = walls[wall];
    openings.push({ wall, at: P((w.a.x + w.b.x) / 2, (w.a.y + w.b.y) / 2), width: 600 + rng() * 1500, type: types[k % 3], ids: [] });
  }
  return { walls, openings, rooms: [], bounds: { x0: 0, y0: 0, x1: 0, y1: 0 }, notes: [] };
}

/** a closed loop of walls of one thickness, with a cross wall: the loops and their corners */
function loop(rng: () => number): PlanReading {
  const s = 1000 + rng() * 6000;
  const c = [P(0, 0), P(s, 0), P(s, s), P(0, s)];
  const walls: PlanReading["walls"] = [];
  for (let i = 0; i < 4; i++) walls.push({ a: c[i], b: c[(i + 1) % 4], thickness: 200, ids: [`l${i}`] });
  // the bottom side split in two at its middle, so its middle corner is straight on and dropped
  const mid = P(s / 2, 0);
  walls[0] = { a: c[0], b: mid, thickness: 200, ids: ["l0"] };
  walls.push({ a: mid, b: c[1], thickness: 200, ids: ["l0b"] });
  walls.push({ a: c[2], b: P(s / 2, s), thickness: rng() < 0.5 ? 200 : 100, ids: ["x"] });
  return { walls, openings: [], rooms: [], bounds: { x0: 0, y0: 0, x1: 0, y1: 0 }, notes: [] };
}

async function compare(label: string, r: PlanReading): Promise<void> {
  cases++;
  const wire = {
    walls: r.walls.map((w) => ({ a: w.a, b: w.b, thickness: w.thickness })),
    openings: r.openings.map((o) => ({ wall: o.wall, at: o.at, width: o.width, type: o.type })),
  };
  const got = wasm.strict(23, [wire]) as PlanWallPath[];
  if (got.length) withRuns++;
  await wasm.use(null);
  const ts = wallPathsTs(r);
  await wasm.use(bytes);
  const d = differ(got, ts, label);
  if (d) {
    failures++;
    console.log(`FAIL ${label}: ${d.slice(0, 200)}`);
  }
}

for (let k = 0; k < 400; k++) await compare(`lattice ${k}`, lattice(rnd));
for (let k = 0; k < 40; k++) await compare(`loop ${k}`, loop(rnd));
await compare("no walls", { walls: [], openings: [], rooms: [], bounds: { x0: 0, y0: 0, x1: 0, y1: 0 }, notes: [] });

// the readings of the sample plans of plan.check.ts
{
  const { samplePlans } = await import("./plan.check.ts");
  await wasm.use(null);
  const samples = samplePlans(7);
  const readings = samples.map((s) => readPlanTs(s.input));
  await wasm.use(bytes);
  for (let k = 0; k < readings.length; k++) await compare(`sample ${k}`, readings[k]);
  console.log(`samples ${samples.length}`);
}

console.log(`cases ${cases}, with runs ${withRuns}, failures ${failures}`);
check(failures === 0, "wall paths agree with the module");

// timing on 1,000 walls
const big = lattice(prng(7));
const grid: PlanReading = { ...big, walls: [], openings: [] };
for (let i = 0; i < 1000; i++) {
  const x = (i % 40) * 600;
  const y = Math.floor(i / 40) * 600;
  grid.walls.push({ a: P(x, y), b: P(x + 600, y), thickness: 150, ids: [`g${i}`] });
  grid.walls.push({ a: P(x + 600, y), b: P(x + 600, y + 600), thickness: 150, ids: [`h${i}`] });
}
const wire = { walls: grid.walls.map((w) => ({ a: w.a, b: w.b, thickness: w.thickness })), openings: [] };
const timeIt = (f: () => unknown): number => {
  const t0 = performance.now();
  for (let r = 0; r < 3; r++) f();
  return (performance.now() - t0) / 3;
};
await wasm.use(null);
const tsMs = timeIt(() => wallPathsTs(grid));
await wasm.use(bytes);
const modMs = timeIt(() => wasm.strict(23, [wire]));
console.log(`timing, ${grid.walls.length} walls: TS ${tsMs.toFixed(2)} ms, module ${modMs.toFixed(2)} ms`);

if (failures) {
  console.log(`${failures} failures`);
  process.exit(1);
}
console.log("all checks passed");
