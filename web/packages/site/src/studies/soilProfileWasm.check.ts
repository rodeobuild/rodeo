// Checks site.wasm's column geometry of the Soil Profile (module 51, op 5101, ../../rust/src/soil_column.rs) against the TypeScript it
// replaces (soilProfile.ts's columnFrameTs): seeded made-up columns of 40 to 500 mm, 0.5 to 60 mm a metre, 1 to 12 layers with their
// boundaries' last heights (top first, falling), the grass on and off (blades of any width), 0 to 60 depth ticks (majors and minors),
// the water table on and off (anywhere in the column, with its radius), and labels with blocks from 2 to 12 mm. Each case must be
// answered by the module (wasm.strict does not hand it back) and match the TypeScript to the bit (Object.is): every grass stroke,
// every depth stroke, the triangle, and every entry's layer, centre and leaders. A typical column is timed both ways.
// Run from web/:
//   npx tsx packages/site/src/studies/soilProfileWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import { columnFrame, columnFrameTs, decodeColumn, type ColumnFrame, type ColumnInput } from "./soilProfile.ts";

let failures = 0;
let cases = 0;
let compared = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../../site.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `site.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
const rand = prng(20261226);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);

function samePts(g: readonly { x: number; y: number }[], w: readonly { x: number; y: number }[], what: string): string | null {
  if (g.length !== w.length) return `${what} count ${g.length} against ${w.length}`;
  for (let i = 0; i < w.length; i++) {
    if (!Object.is(g[i]!.x, w[i]!.x) || !Object.is(g[i]!.y, w[i]!.y)) return `${what} point ${i}: ${g[i]!.x},${g[i]!.y} against ${w[i]!.x},${w[i]!.y}`;
  }
  compared += 2 * w.length;
  return null;
}

function same(g: ColumnFrame, w: ColumnFrame): string | null {
  if (g.grass.length !== w.grass.length) return `grass count ${g.grass.length} against ${w.grass.length}`;
  for (let i = 0; i < w.grass.length; i++) {
    const d = samePts(g.grass[i]!, w.grass[i]!, `grass ${i}`);
    if (d) return d;
  }
  if (g.depth.length !== w.depth.length) return `depth count ${g.depth.length} against ${w.depth.length}`;
  for (let i = 0; i < w.depth.length; i++) {
    const d = samePts(g.depth[i]!, w.depth[i]!, `depth ${i}`);
    if (d) return d;
  }
  if ((g.triangle === null) !== (w.triangle === null)) return `triangle ${g.triangle === null ? "none" : "set"} against ${w.triangle === null ? "none" : "set"}`;
  if (g.triangle && w.triangle) {
    const d = samePts(g.triangle, w.triangle, "triangle");
    if (d) return d;
  }
  if (g.entries.length !== w.entries.length) return `entry count ${g.entries.length} against ${w.entries.length}`;
  for (let i = 0; i < w.entries.length; i++) {
    const a = g.entries[i]!;
    const b = w.entries[i]!;
    if (a.layer !== b.layer) return `entry ${i} layer ${a.layer} against ${b.layer}`;
    if (!Object.is(a.centre, b.centre)) return `entry ${i} centre ${a.centre} against ${b.centre}`;
    const d = samePts([a.from, a.to], [b.from, b.to], `entry ${i} leader`);
    if (d) return d;
  }
  return null;
}

for (let c = 0; c < 1200; c++) {
  const width = rand() < 0.1 ? between(40, 500) : between(60, 200);
  const mmPerMetre = between(0.5, 60);
  const layers = Math.floor(between(1, 13));
  const thick = Array.from({ length: layers }, () => between(0.1, 12));
  const total = thick.reduce((a, b) => a + b, 0);
  const ends: number[] = [];
  let cum = 0;
  for (let j = 0; j <= layers; j++) {
    ends.push(-cum * mmPerMetre + (j === 0 || j === layers ? 0 : between(-2, 2)));
    if (j < layers) cum += thick[j]!;
  }
  const ticks = Array.from({ length: Math.floor(between(0, 61)) }, (_, i) => ({ depth: (i * total) / 10, major: i % 2 === 0 }));
  const water = rand() < 0.5 ? null : { y: -between(0, total) * mmPerMetre, radius: between(0.5, 6) };
  const input: ColumnInput = {
    width,
    mmPerMetre,
    total,
    axisX: -between(0.5, 8),
    tick: between(0.5, 4),
    labelX: width + between(2, 30),
    gap: between(0.3, 4),
    blockH: between(2, 12),
    base: -(total * mmPerMetre),
    grass: rand() < 0.6,
    ticks,
    water,
    boundaryEnds: ends,
  };
  const want = columnFrameTs(input);
  const flat: number[] = [input.width, input.mmPerMetre, input.total, input.axisX, input.tick, input.labelX, input.gap, input.blockH, input.base, input.grass ? 1 : 0, ticks.length];
  for (const t of ticks) flat.push(t.depth, t.major ? 1 : 0);
  flat.push(water ? 1 : 0, water?.y ?? 0, water?.radius ?? 0, layers, ...ends);
  let raw: unknown;
  try {
    raw = wasm.strict(5101, [Float64Array.from(flat)]);
  } catch (e) {
    handed++;
    console.log(`handed back: ${String(e)}`);
    continue;
  }
  const got = decodeColumn(raw as Float64Array, input);
  const diff = same(got, want);
  check(diff === null, `case ${c} (${layers} layers, ${ticks.length} ticks, grass ${input.grass}, water ${water !== null}): ${diff}`);
  check(same(columnFrame(input), want) === null, `case ${c}: the routed call answers the same`);
  cases++;
}

// a typical column, both ways, the best of several warm runs
{
  const layers = [4, 2.5, 6, 3];
  const total = layers.reduce((a, b) => a + b, 0);
  const k = 2.7;
  const ends: number[] = [];
  let cum = 0;
  for (let j = 0; j <= layers.length; j++) {
    ends.push(-cum * k);
    if (j < layers.length) cum += layers[j]!;
  }
  const input: ColumnInput = {
    width: 120,
    mmPerMetre: k,
    total,
    axisX: -2.6,
    tick: 1.5,
    labelX: 150,
    gap: 1.2,
    blockH: 7.5,
    base: -(total * k),
    grass: true,
    ticks: Array.from({ length: 9 }, (_, i) => ({ depth: i * 2, major: true })),
    water: { y: -5 * k, radius: 1.2 },
    boundaryEnds: ends,
  };
  const reps = 20000;
  let tsBest = Infinity;
  let modBest = Infinity;
  for (let r = 0; r < 4; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) columnFrameTs(input);
    tsBest = Math.min(tsBest, (performance.now() - t0) / reps);
    const t1 = performance.now();
    for (let i = 0; i < reps; i++) columnFrame(input);
    modBest = Math.min(modBest, (performance.now() - t1) / reps);
  }
  console.log(`timing, a four-layer column of 120 mm with grass and the water table: TypeScript ${tsBest.toFixed(5)} ms, module ${modBest.toFixed(5)} ms`);
}

check(compared >= 10000, `at least 10,000 values compared (${compared})`);
console.log(failures === 0 ? `all checks passed (${cases} cases, ${compared} values compared, ${handed} handed back)` : `${failures} FAILED`);
if (failures > 0) process.exit(1);
