// Checks unprojectIso (agent.wasm operation 204), in ../rust/src/unproject.rs, against unprojectIsoTs, the TypeScript.
// Made-up axonometric drawings: boxes, stairs (boxes stepping up), L shapes, boxes with their hidden edges, pieces
// broken into bits, jitter, stray lines, NaN ends, single lines and empty input, each with and without a tolerance or
// a scale. Run from web/:
//   npx tsx packages/agent/src/unprojectWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx/types";
import { wasm } from "./wasm.ts";
import { unprojectIsoTs, type IsoModel, type IsoOptions, type IsoSegment } from "./iso.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let withFaces = 0;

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
const rnd = prng(20261219);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rnd();

/** the drawn wireframe of grid boxes (each [origin, size]) through three axis directions near isometric */
function wireframe(boxes: number[][][], hiddenEvery: number): { segs: IsoSegment[]; axes: [Pt, Pt, Pt] } {
  const base = (Math.PI / 6) * between(0.8, 1.2);
  const ang = [between(-0.1, 0.1) + Math.PI / 2 - base, between(-0.1, 0.1) + base, between(-0.1, 0.1) + Math.PI / 2];
  const axes = ang.map((a) => ({ x: Math.cos(a) * between(0.8, 1.05), y: Math.sin(a) * between(0.8, 1.05) })) as [Pt, Pt, Pt];
  const scale = 1 + rnd() * 9;
  const at = (i: number, j: number, k: number): Pt => ({
    x: scale * (i * axes[0].x + j * axes[1].x + k * axes[2].x),
    y: scale * (i * axes[0].y + j * axes[1].y + k * axes[2].y),
  });
  const segs: IsoSegment[] = [];
  let count = 0;
  for (const [o, d] of boxes) {
    for (let i = 0; i < 2; i++)
      for (let j = 0; j < 2; j++)
        for (let k = 0; k < 2; k++) {
          const p = [o[0] + i * d[0], o[1] + j * d[1], o[2] + k * d[2]];
          const edge = (q: number[]): void => {
            count++;
            segs.push({ a: at(p[0], p[1], p[2]), b: at(q[0], q[1], q[2]), hidden: hiddenEvery > 0 && count % hiddenEvery === 0 });
          };
          if (i === 0) edge([p[0] + d[0], p[1], p[2]]);
          if (j === 0) edge([p[0], p[1] + d[1], p[2]]);
          if (k === 0) edge([p[0], p[1], p[2] + d[2]]);
        }
  }
  return { segs, axes };
}

/** random boxes: a single box, a stair, an L, or a few apart */
function layout(): number[][][] {
  const kind = Math.floor(rnd() * 4);
  const d = (): number[] => [1 + Math.floor(rnd() * 4), 1 + Math.floor(rnd() * 4), 1 + Math.floor(rnd() * 3)];
  if (kind === 0) return [[[0, 0, 0], d()]];
  if (kind === 1) {
    const steps = 2 + Math.floor(rnd() * 3);
    const out: number[][][] = [];
    for (let s = 0; s < steps; s++) out.push([[s * 2, 0, 0], [2, 2 + s, 1 + s]]);
    return out;
  }
  if (kind === 2) return [[[0, 0, 0], [3, 1, 2]], [[0, 1, 0], [1, 3, 2]]];
  return [[[0, 0, 0], d()], [[Math.floor(rnd() * 6), Math.floor(rnd() * 6), 0], d()]];
}

/** the segments of a drawing: broken into pieces, jittered, with stray lines and non-finite ends */
function drawingSegs(): { segs: IsoSegment[]; axes: [Pt, Pt, Pt] } {
  const boxes = layout();
  const { segs: wire, axes } = wireframe(boxes, rnd() < 0.5 ? 5 : 0);
  let segs: IsoSegment[] = [];
  for (const s of wire) {
    if (rnd() < 0.3) {
      // a line broken where something hides it
      const t = between(0.3, 0.7);
      const m = { x: s.a.x + (s.b.x - s.a.x) * t, y: s.a.y + (s.b.y - s.a.y) * t };
      segs.push({ a: s.a, b: m }, { a: m, b: s.b, hidden: s.hidden });
    } else {
      segs.push(s);
    }
  }
  const jitter = rnd() < 0.5 ? 0.02 : 0.3;
  segs = segs.map((s): IsoSegment => ({ a: { x: s.a.x + between(-jitter, jitter), y: s.a.y + between(-jitter, jitter) }, b: { x: s.b.x + between(-jitter, jitter), y: s.b.y + between(-jitter, jitter) }, hidden: s.hidden }));
  const stray = Math.floor(rnd() * 4);
  for (let k = 0; k < stray; k++) segs.push({ a: { x: between(-3, 12), y: between(-3, 12) }, b: { x: between(-3, 12), y: between(-3, 12) } });
  if (rnd() < 0.1) segs.push({ a: { x: NaN, y: 0 }, b: { x: 1, y: 1 } });
  return { segs, axes };
}

/** noise: random segments that run along no drawing */
function noiseSegs(): IsoSegment[] {
  const n = 3 + Math.floor(rnd() * 30);
  const out: IsoSegment[] = [];
  for (let k = 0; k < n; k++) out.push({ a: { x: between(0, 50), y: between(0, 50) }, b: { x: between(0, 50), y: between(0, 50) } });
  return out;
}

async function compare(label: string, segs: IsoSegment[], opts: IsoOptions): Promise<void> {
  cases++;
  const wire = segs.map((s) => ({ a: s.a, b: s.b }));
  const got = wasm.strict(204, [wire, { tolerance: opts.tolerance, scale: opts.scale }]);
  await wasm.use(null);
  const ts: IsoModel = unprojectIsoTs(segs, opts);
  await wasm.use(bytes);
  if (ts.vertices.length) nonEmpty++;
  if (ts.faces.length) withFaces++;
  const d = differ(got, ts, `unproject ${label}`);
  if (d) {
    failures++;
    console.log(`FAIL ${label}: ${d.slice(0, 240)}`);
  }
}

for (let k = 0; k < 300; k++) {
  const { segs } = drawingSegs();
  const scale = rnd() < 0.25 ? between(0.3, 2) : undefined;
  const tolerance = rnd() < 0.2 ? between(0.001, 0.5) : undefined;
  await compare(`drawing ${k}`, segs, { scale, tolerance });
}
for (let k = 0; k < 60; k++) await compare(`noise ${k}`, noiseSegs(), {});
for (let k = 0; k < 60; k++) {
  const { segs } = wireframe(layout(), 0);
  await compare(`clean box ${k}`, segs, {});
}
// the edge cases: empty, one line, two lines, three lines that run nowhere in particular
await compare("empty", [], {});
await compare("one line", [{ a: { x: 0, y: 0 }, b: { x: 1, y: 0 } }], {});
await compare("two lines", [{ a: { x: 0, y: 0 }, b: { x: 1, y: 0 } }, { a: { x: 0, y: 0 }, b: { x: 0, y: 1 } }], {});
await compare("three lines", [{ a: { x: 0, y: 0 }, b: { x: 1, y: 0 } }, { a: { x: 0, y: 0 }, b: { x: 0, y: 1 } }, { a: { x: 0, y: 0 }, b: { x: 1, y: 1 } }], {});
await compare("zero-length", [{ a: { x: 2, y: 2 }, b: { x: 2, y: 2 } }], {});

console.log(`cases ${cases}, non-empty ${nonEmpty}, with faces ${withFaces}, failures ${failures}`);
if (failures) {
  console.log(`${failures} failures`);
  process.exit(1);
}
console.log("all checks passed");
