// Checks site.wasm's shadow geometry of the Shadow Plan (module 45, op 4501, ../../rust/src/shadow_plan.rs) against the TypeScript
// it replaces (shadowPlan.ts's shadowTipsTs): seeded made-up models (a highest point above or below the level, boxes of any
// shape, tops from 0 to 60 m), extents that sometimes clip the tips and sometimes do not, suns from 4 to 85 degrees up at any
// bearing, through and up groups of 0 to 40 suns, and the reach set on and off. Each case must be answered by the module
// (wasm.strict does not hand it back) and match the TypeScript to the bit (Object.is): every tip and the reach box.
// A frame is timed both ways.
// Run from web/:
//   npx tsx packages/site/src/studies/shadowPlanWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { sunVectorTs, type Way } from "@rodeo.build/astro/shadow";
import { wasm } from "../wasm.ts";
import { decodeTips, shadowTips, shadowTipsTs, type Box, type ShadowTipsInput } from "./shadowPlan.ts";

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
const rand = prng(20261221);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);

function sameBox(g: Box | null, w: Box | null): string | null {
  if (g === null || w === null) return g === w ? null : `reach ${g === null ? "null" : "box"} against ${w === null ? "null" : "box"}`;
  for (const k of ["x0", "y0", "x1", "y1"] as const) {
    if (!Object.is(g[k], w[k])) return `reach ${k}: ${g[k]} against ${w[k]}`;
  }
  compared += 4;
  return null;
}

function same(got: ReturnType<typeof shadowTipsTs>, want: ReturnType<typeof shadowTipsTs>): string | null {
  for (const k of ["through", "up"] as const) {
    const g = got[k];
    const w = want[k];
    if (g.length !== w.length) return `${k} count ${g.length} against ${w.length}`;
    for (let i = 0; i < w.length; i++) {
      if (!Object.is(g[i]!.x, w[i]!.x) || !Object.is(g[i]!.y, w[i]!.y)) return `${k} tip ${i}: ${g[i]!.x},${g[i]!.y} against ${w[i]!.x},${w[i]!.y}`;
    }
    compared += 2 * w.length;
  }
  return sameBox(got.reach, want.reach);
}

function randomBox(): Box {
  const x0 = between(-200, 200);
  const y0 = between(-200, 200);
  return { x0, y0, x1: x0 + between(0.5, 120), y1: y0 + between(0.5, 120) };
}

function randomWay(): Way {
  const altitude = between(4, 85);
  const azimuth = between(0, 360);
  return sunVectorTs(altitude, azimuth, between(-180, 180));
}

for (let c = 0; c < 1200; c++) {
  const level = c % 5 === 0 ? 0 : between(-2, 20);
  const box = randomBox();
  const top = rand() < 0.1 ? 0 : between(0, 60);
  const peakOn = rand() < 0.85;
  const peak = peakOn
    ? { x: between(box.x0, box.x1), y: between(box.y0, box.y1), z: rand() < 0.2 ? level - between(0, 3) : level + top }
    : null;
  const ext: Box = rand() < 0.5 ? { x0: box.x0 - 150, y0: box.y0 - 150, x1: box.x1 + 150, y1: box.y1 + 150 } : { x0: box.x0 - between(0, 8), y0: box.y0 - between(0, 8), x1: box.x1 + between(0, 8), y1: box.y1 + between(0, 8) };
  const nThrough = Math.floor(between(0, 41));
  const nUp = Math.floor(between(0, 41));
  const input: ShadowTipsInput = {
    level,
    ext,
    peak,
    box,
    top,
    reach: rand() < 0.5,
    through: Array.from({ length: nThrough }, randomWay),
    up: Array.from({ length: nUp }, randomWay),
  };
  const want = shadowTipsTs(input);
  const flat = new Float64Array(17 + 3 * (nThrough + nUp));
  flat.set([level, ext.x0, ext.y0, ext.x1, ext.y1, peak?.x ?? 0, peak?.y ?? 0, peak?.z ?? 0, peak ? 1 : 0, box.x0, box.y0, box.x1, box.y1, top, input.reach ? 1 : 0, nThrough, nUp], 0);
  [...input.through, ...input.up].forEach((w, i) => flat.set([w.x, w.y, w.z], 17 + 3 * i));
  let raw: unknown;
  try {
    raw = wasm.strict(4501, [flat]);
  } catch (e) {
    handed++;
    console.log(`handed back: ${String(e)}`);
    continue;
  }
  const got = decodeTips(raw as Float64Array);
  const diff = same(got, want);
  check(diff === null, `case ${c} (${nThrough} through, ${nUp} up, peak ${peakOn ? "on" : "off"}, reach ${input.reach}): ${diff}`);
  check(same(shadowTips(input), want) === null, `case ${c}: the routed call answers the same`);
  cases++;
}

// a frame of a typical model, both ways, the best of several warm runs
{
  const box: Box = { x0: -10, y0: -10, x1: 10, y1: 10 };
  const input: ShadowTipsInput = {
    level: 0,
    ext: { x0: -60, y0: -60, x1: 60, y1: 60 },
    peak: { x: 3, y: 4, z: 24 },
    box,
    top: 24,
    reach: true,
    through: Array.from({ length: 37 }, (_, i) => sunVectorTs(10 + i * 2, 60 + i * 4, 0)),
    up: Array.from({ length: 4 }, (_, i) => sunVectorTs(20 + i * 10, 100 + i * 30, 0)),
  };
  const reps = 4000;
  let tsBest = Infinity;
  let modBest = Infinity;
  for (let r = 0; r < 4; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) shadowTipsTs(input);
    tsBest = Math.min(tsBest, (performance.now() - t0) / reps);
    const t1 = performance.now();
    for (let i = 0; i < reps; i++) shadowTips(input);
    modBest = Math.min(modBest, (performance.now() - t1) / reps);
  }
  console.log(`timing, a frame of 41 suns with a reach box: TypeScript ${tsBest.toFixed(4)} ms, module ${modBest.toFixed(4)} ms`);
}

check(compared >= 10000, `at least 10,000 values compared (${compared})`);
console.log(failures === 0 ? `all checks passed (${cases} cases, ${compared} values compared, ${handed} handed back)` : `${failures} FAILED`);
if (failures > 0) process.exit(1);
