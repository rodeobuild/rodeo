// Checks findAxes (agent.wasm operation 202) and readDrawn (operation 201), in ../rust/src/iso.rs, against findAxesTs and
// readDrawnTs, the TypeScript. Made-up axonometric drawings: boxes and random line work drawn with three random axis
// directions near isometric, at random scales, with noise, short bits and stray lines; readDrawn is checked on random
// pairs of drawn points of each drawing's axes. Run from web/:
//   npx tsx packages/agent/src/isoAxesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";
import { findAxesTs, readDrawnAllTs, readDrawnTs, type IsoAxes, type IsoSegment } from "./iso.ts";

let failures = 0;
let drawings = 0;
let withAxes = 0;
let readings = 0;
let batches = 0;
let batchReadings = 0;

const bytes = readFileSync(new URL("../agent.wasm", import.meta.url));
await wasm.use(bytes);
if (!wasm.inUse()) {
  console.log("FAIL agent.wasm did not start");
  process.exit(1);
}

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
const rnd = prng(20261221);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rnd();

/** a drawing: the world's box edges drawn through three axis directions, with noise and stray lines */
function drawing(): { segs: IsoSegment[]; axes: [Pt, Pt, Pt] } {
  const base = (Math.PI / 6) * between(0.8, 1.2);
  const ang = [between(-0.15, 0.15) + Math.PI / 2 - base, between(-0.15, 0.15) + base, between(-0.15, 0.15) + Math.PI / 2];
  const axes: [Pt, Pt, Pt] = ang.map((a) => ({ x: Math.cos(a) * between(0.7, 1.1), y: Math.sin(a) * between(0.7, 1.1) })) as [Pt, Pt, Pt];
  const scale = between(0.5, 1.5);
  const at = (i: number, j: number, k: number): Pt => ({
    x: scale * (i * axes[0].x + j * axes[1].x + k * axes[2].x),
    y: scale * (i * axes[0].y + j * axes[1].y + k * axes[2].y),
  });
  let segs: IsoSegment[] = [];
  const boxes = 1 + Math.floor(rnd() * 3);
  for (let b = 0; b < boxes; b++) {
    const o = [Math.floor(rnd() * 4), Math.floor(rnd() * 4), Math.floor(rnd() * 3)];
    const d = [1 + Math.floor(rnd() * 4), 1 + Math.floor(rnd() * 4), 1 + Math.floor(rnd() * 3)];
    for (let i = 0; i < 2; i++)
      for (let j = 0; j < 2; j++)
        for (let k = 0; k < 2; k++) {
          const p = [o[0] + i * d[0], o[1] + j * d[1], o[2] + k * d[2]];
          if (i === 0) segs.push({ a: at(p[0], p[1], p[2]), b: at(p[0] + d[0], p[1], p[2]) });
          if (j === 0) segs.push({ a: at(p[0], p[1], p[2]), b: at(p[0], p[1] + d[1], p[2]) });
          if (k === 0) segs.push({ a: at(p[0], p[1], p[2]), b: at(p[0], p[1], p[2] + d[2]) });
        }
  }
  // noise, and a few lines that are no axis
  segs = segs.map((s): IsoSegment => ({ a: { x: s.a.x + between(-0.5, 0.5), y: s.a.y + between(-0.5, 0.5) }, b: { x: s.b.x + between(-0.5, 0.5), y: s.b.y + between(-0.5, 0.5) } }));
  const stray = Math.floor(rnd() * 4);
  for (let k = 0; k < stray; k++) segs.push({ a: { x: between(-3, 9), y: between(-3, 9) }, b: { x: between(-3, 9), y: between(-3, 9) } });
  if (rnd() < 0.1) segs.push({ a: { x: NaN, y: 0 }, b: { x: 1, y: 1 } });
  return { segs, axes };
}

/** a drawing's axes read with findAxes in TypeScript, or null */
function axesOf(segs: IsoSegment[], scale: number | undefined): IsoAxes | null {
  return findAxesTs(segs, scale === undefined ? {} : { scale });
}

async function compareAxes(label: string, segs: IsoSegment[], scale: number | undefined): Promise<IsoAxes | null> {
  drawings++;
  const wire = segs.map((s) => ({ a: s.a, b: s.b }));
  const got = wasm.strict(202, [wire, { scale }]) as IsoAxes | null;
  if (got) withAxes++;
  await wasm.use(null);
  const ts = axesOf(segs, scale);
  await wasm.use(bytes);
  const d = differ(got, ts, label);
  if (d) {
    failures++;
    console.log(`FAIL ${label}: ${d.slice(0, 200)}`);
  }
  return ts;
}

for (let k = 0; k < 300; k++) {
  const { segs } = drawing();
  const scale = rnd() < 0.3 ? between(0.2, 2) : undefined;
  const axes = await compareAxes(`drawing ${k}`, segs, scale);
  if (axes) {
    // readDrawn for a list of lines in one call (operation 203), the lines drawn from the drawing and some made up
    const lines: [Pt, Pt][] = [];
    const count = Math.floor(rnd() * 40);
    for (let r = 0; r < count; r++) {
      const s = segs[Math.floor(rnd() * segs.length)];
      lines.push(rnd() < 0.5 ? [s.a, s.b] : [s.b, { x: between(-3, 9), y: between(-3, 9) }]);
    }
    batches++;
    batchReadings += lines.length;
    const gotAll = wasm.strict(203, [{ m: axes.m }, lines.map(([a, b]) => ({ a, b }))]);
    await wasm.use(null);
    const tsAll = readDrawnAllTs(axes, lines);
    await wasm.use(bytes);
    const dAll = differ(gotAll, tsAll, `readDrawnAll ${k}`);
    if (dAll) {
      failures++;
      console.log(`FAIL readDrawnAll ${k}: ${dAll.slice(0, 200)}`);
    }
    // readDrawn on random pairs of drawn points, with the axes as findAxes gives them
    for (let r = 0; r < 4; r++) {
      const a = segs[Math.floor(rnd() * segs.length)].a;
      const b = segs[Math.floor(rnd() * segs.length)].b;
      readings++;
      const got = wasm.strict(201, [{ m: axes.m }, a, b]);
      await wasm.use(null);
      const ts = readDrawnTs(axes, a, b);
      await wasm.use(bytes);
      const d = differ(got, ts, `readDrawn ${k}.${r}`);
      if (d) {
        failures++;
        console.log(`FAIL readDrawn ${k}.${r}: ${d.slice(0, 200)}`);
      }
    }
  }
}
// the empty and short inputs
await compareAxes("empty", [], undefined);
await compareAxes("two lines", [{ a: { x: 0, y: 0 }, b: { x: 1, y: 0 } }, { a: { x: 0, y: 0 }, b: { x: 0, y: 1 }, hidden: true }], undefined);

console.log(`drawings ${drawings}, with axes ${withAxes}, readDrawn readings ${readings}, batches ${batches} (${batchReadings} lines), failures ${failures}`);
if (failures) {
  console.log(`${failures} failures`);
  process.exit(1);
}
console.log("all checks passed");
