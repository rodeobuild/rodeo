// Checks geom.wasm (rust/src/power.rs, module 6, op 616 rimEdges) against the TypeScript body of the rim's edges (powerPackShapes.ts:
// rimEdgesTs) and against main's frozen copy (rimEdgesMain.ref.ts), all given the same open loops. Seeded made-up meshes: grids of
// triangles with random holes (open rims with corners, and rims that turn smoothly), fans round a centre with holes (smooth rims),
// closed meshes (no rim), and meshes with jittered points so the turns are not exact; loops of three to many points; corners
// sitting at the start, next to each other, or one alone (the edge that runs all the way round). Each mesh is also run through
// rimEdges itself, which takes its loops from openLoops (routed), and must match the same answer. Every answer must be the same:
// the same edges in the same order, with the same closed flags and point numbers. The routed call runs strictly. Then times the
// TypeScript against the module. Run from web/:
//   npx tsx packages/geom/src/rimEdgesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { openLoopsTs, rimEdges, rimEdgesTs, type RimEdge } from "./powerPackShapes.ts";
import { rimEdgesMain } from "./rimEdgesMain.ref.ts";
import type { Indexed } from "./solidOps.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "geom.wasm starts");
console.log(`geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let rimCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 616 && wasm.inUse()) {
    rimCalls++;
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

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
const rnd = prng(20261226);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));

type P3 = [number, number, number];

/** A grid of triangles, jittered, with some removed so that its rim has corners and holes. */
function gridMesh(): Indexed {
  const nx = int(2, 9);
  const ny = int(2, 9);
  const jitter = rnd() < 0.5 ? 0 : rnd() * 0.45;
  const points: P3[] = [];
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      points.push([i + (rnd() * 2 - 1) * jitter, j + (rnd() * 2 - 1) * jitter, rnd() < 0.5 ? 0 : (rnd() * 2 - 1) * jitter]);
    }
  }
  const idx = (i: number, j: number): number => j * (nx + 1) + i;
  const keep = 0.5 + rnd() * 0.5;
  const triangles: P3[] = [];
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = idx(i, j);
      const b = idx(i + 1, j);
      const c = idx(i + 1, j + 1);
      const d = idx(i, j + 1);
      if (rnd() < keep) triangles.push([a, b, c] as P3);
      if (rnd() < keep) triangles.push([a, c, d] as P3);
    }
  }
  return { points, triangles } as unknown as Indexed;
}

/** A fan of triangles round a centre, the rim a near circle, with some triangles removed. */
function fanMesh(): Indexed {
  const m = int(3, 30);
  const radius = 5 + rnd() * 20;
  const wobble = rnd() < 0.5 ? 0 : rnd() * 0.3;
  const points: P3[] = [[0, 0, 0]];
  for (let k = 0; k < m; k++) {
    const t = (2 * Math.PI * k) / m;
    const r = radius * (1 + (rnd() * 2 - 1) * wobble);
    points.push([r * Math.cos(t), r * Math.sin(t), rnd() < 0.7 ? 0 : (rnd() * 2 - 1) * 2]);
  }
  const keep = 0.4 + rnd() * 0.6;
  const triangles: P3[] = [];
  for (let k = 0; k < m; k++) {
    if (rnd() < keep) triangles.push([0, 1 + k, 1 + ((k + 1) % m)] as P3);
  }
  return { points, triangles } as unknown as Indexed;
}

/** A closed mesh, or one with a rim that turns sharply in one place only. */
function sphereLikeMesh(): Indexed {
  const n = int(4, 12);
  const points: P3[] = [];
  for (let k = 0; k < n; k++) points.push([Math.cos(k) * 3, Math.sin(k) * 3, k * 0.25]);
  points.push([0, 0, 5]);
  const triangles: P3[] = [];
  const top = n;
  for (let k = 0; k < n; k++) triangles.push([k, (k + 1) % n, top] as P3);
  if (rnd() < 0.5) {
    // a closed tube: the bottom closed as well, so there is no rim
    points.push([0, 0, -1]);
    const bottom = points.length - 1;
    for (let k = 0; k < n; k++) triangles.push([(k + 1) % n, k, bottom] as P3);
  }
  return { points, triangles } as unknown as Indexed;
}

function meshCase(): Indexed {
  const r = rnd();
  if (r < 0.5) return gridMesh();
  if (r < 0.9) return fanMesh();
  return sphereLikeMesh();
}

function sameEdges(a: readonly RimEdge[], b: readonly RimEdge[]): boolean {
  return (
    a.length === b.length &&
    a.every((e, i) => e.closed === b[i].closed && e.points.length === b[i].points.length && e.points.every((p, k) => Object.is(p, b[i].points[k])))
  );
}

let meshes = 0;
let open = 0;
let edges = 0;
let cornered = 0;
for (let i = 0; i < 3000; i++) {
  const mesh = meshCase();
  const loops = openLoopsTs(mesh);
  const ts = rimEdgesTs(mesh, loops);
  const main = rimEdgesMain(mesh, loops);
  check(sameEdges(ts, main), `mesh ${i}: rimEdgesTs differs from main`);
  const routed = rimEdges(mesh);
  check(sameEdges(routed, ts), `mesh ${i}: rimEdges (module) differs from TypeScript`);
  meshes++;
  if (ts.length > 0) open++;
  edges += ts.length;
  if (ts.some((e) => !e.closed)) cornered++;
}
check(rimCalls === meshes, `the module answered every mesh (${rimCalls} of ${meshes})`);
console.log(`rim edges: ${meshes} meshes, ${open} with a rim, ${edges} edges, ${cornered} meshes with corner edges, ${rimCalls} module calls`);

// Timing: a fan of 2,000 rim points, all corners (every other point folds sharply) and a plain one.
const fan: P3[] = [[0, 0, 0]];
const fanTris: P3[] = [];
const m = 2000;
for (let k = 0; k < m; k++) {
  const t = (2 * Math.PI * k) / m;
  const r = k % 2 === 0 ? 100 : 60;
  fan.push([r * Math.cos(t), r * Math.sin(t), 0]);
}
for (let k = 0; k < m; k++) if (k % 3 !== 0) fanTris.push([0, 1 + k, 1 + ((k + 1) % m)] as P3);
const timed = { points: fan, triangles: fanTris } as unknown as Indexed;
const timedLoops = openLoopsTs(timed);
function time(fn: () => unknown, reps: number): number {
  let best = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) fn();
    best = Math.min(best, (performance.now() - t0) / reps);
  }
  return best;
}
const tsMs = time(() => rimEdgesTs(timed, openLoopsTs(timed)), 20);
const wasmMs = time(() => rimEdges(timed), 20);
console.log(`rimEdges, a rim of about ${timedLoops.reduce((s, l) => s + l.length, 0).toLocaleString("en")} points: TypeScript ${tsMs.toFixed(3)} ms, module ${wasmMs.toFixed(3)} ms (best of 3, warm; both include openLoops)`);

console.log(failures === 0 ? "rim edges checks: all passed" : `rim edges checks: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
