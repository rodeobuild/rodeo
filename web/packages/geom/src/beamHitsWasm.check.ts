// Checks geom.wasm (rust/src/beam_hits.rs, module 16, op 1600) against the TypeScript body of beamHits.ts (firstHitsTs) on
// seeded made-up triangles and rays: rays parallel to faces, rays that hit edges and vertices exactly, degenerate triangles
// (repeated vertices, zero area), NaN and infinite coordinates and far limits, indexed meshes with 16- and 32-bit indices and
// meshes without an index, Float32 positions. Each call runs the routed export with wasm.strict, so a trap or a hand-off fails
// rather than falling back, and every hit must match to the bit (null for none). It then times the TypeScript against the
// module on 50,000 triangles and 2,000 rays (best of three, warm). Run from web/:
//   node --expose-gc --import tsx packages/geom/src/beamHitsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { firstHits, firstHitsTs, type HitMesh, type HitRay } from "./beamHits.ts";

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
let moduleCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 1600) {
    moduleCalls++;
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

type Gen = () => number;

const sameHits = (a: readonly (number | null)[], b: readonly (number | null)[]): boolean =>
  a.length === b.length && a.every((v, i) => (v === null || b[i] === null ? v === b[i] : Object.is(v, b[i])));

/** Random vertices, some on a grid (exact hits on edges and vertices), some degenerate, some NaN or infinite. */
function vertexList(rng: Gen, n: number, kind: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const grid = kind % 2 === 0;
    const v = (grid ? Math.floor(rng() * 9) - 4 : rng() * 20 - 10) * 100;
    out.push(v);
  }
  if (kind % 7 === 3 && n >= 6) {
    // a degenerate triangle: its first two vertices repeated
    for (let k = 0; k < 3; k++) out[3 + k] = out[k];
  }
  if (kind % 11 === 5 && n >= 3) out[0] = NaN;
  if (kind % 13 === 6 && n >= 3) out[1] = Infinity;
  return out;
}

function makeMesh(rng: Gen, tris: number, kind: number): HitMesh {
  const verts = tris * 3;
  const posList = vertexList(rng, verts * 3, kind);
  const pos = kind % 4 === 1 ? Float64Array.from(posList) : new Float32Array(posList);
  if (kind % 5 === 2) {
    // no index: the triangles are the positions in order
    return { pos, index: null, count: verts };
  }
  const idx = kind % 3 === 0 ? new Uint16Array(verts) : new Uint32Array(verts);
  for (let i = 0; i < verts; i++) idx[i] = Math.floor(rng() * verts);
  return { pos, index: idx, count: verts };
}

function makeRays(rng: Gen, meshes: HitMesh[], kind: number, n: number): HitRay[] {
  const rays: HitRay[] = [];
  for (let r = 0; r < n; r++) {
    const at = [rng() * 3000 - 1500, rng() * 3000 - 1500, rng() * 3000 - 1500];
    let aim: number[];
    if (kind % 4 === 0) {
      // straight at a vertex, so the hit is exact
      const m = meshes[0];
      const v = Math.floor(rng() * (m.count));
      const vi = m.index ? Number(m.index[v]) : v;
      const p = [m.pos[vi * 3], m.pos[vi * 3 + 1], m.pos[vi * 3 + 2]];
      const d = [p[0] - at[0], p[1] - at[1], p[2] - at[2]];
      const len = Math.hypot(d[0], d[1], d[2]) || 1;
      aim = d.map((x) => x / len);
    } else if (kind % 4 === 1) {
      // axis-aligned, which is parallel to many faces of a grid
      aim = [0, 0, 0];
      aim[Math.floor(rng() * 3)] = rng() < 0.5 ? 1 : -1;
    } else {
      const z = rng() * 2 - 1;
      const t = rng() * Math.PI * 2;
      const s = Math.sqrt(1 - z * z);
      aim = [s * Math.cos(t), s * Math.sin(t), z];
    }
    const far = kind % 9 === 4 ? Infinity : kind % 9 === 7 ? NaN : rng() * 5000;
    if (kind % 17 === 9 && r === 0) aim[0] = NaN;
    rays.push({ at, aim, far });
  }
  return rays;
}

let cases = 0;
let withHits = 0;
let nullHits = 0;
const rng = prng(20261221);
for (let c = 0; c < 1200; c++) {
  const meshCount = 1 + Math.floor(rng() * 3);
  const meshes: HitMesh[] = [];
  for (let m = 0; m < meshCount; m++) meshes.push(makeMesh(rng, 1 + Math.floor(rng() * 40), c * 3 + m));
  const rays = makeRays(rng, meshes, c, 1 + Math.floor(rng() * 24));
  cases++;
  const ts = firstHitsTs(rays, meshes);
  const routed = firstHits(rays, meshes);
  check(sameHits(routed, ts), `case ${c}: ${meshCount} meshes, ${rays.length} rays`);
  for (const h of ts) {
    if (h === null) nullHits++;
    else withHits++;
  }
}

// the empty cases by hand
check(sameHits(firstHits([], []), firstHitsTs([], [])), "no rays");
check(sameHits(firstHits([{ at: [0, 0, 0], aim: [0, 0, 1], far: 5 }], []), firstHitsTs([{ at: [0, 0, 0], aim: [0, 0, 1], far: 5 }], [])), "no meshes");

// one triangle, a ray that hits its vertex exactly, a ray that meets its edge, and one that runs parallel in its plane
const tri: HitMesh = { pos: new Float32Array([0, 0, 0, 400, 0, 0, 0, 400, 0]), index: null, count: 3 };
const probes: HitRay[] = [
  { at: [100, 100, 500], aim: [0, 0, -1], far: 1000 },
  { at: [0, 0, 500], aim: [0, 0, -1], far: 1000 },
  { at: [200, 0, 500], aim: [0, 0, -1], far: 1000 },
  { at: [100, 100, 0], aim: [1, 0, 0], far: 1000 },
  { at: [100, 100, 50000], aim: [0, 0, -1], far: 100000 },
];
cases++;
check(sameHits(firstHits(probes, [tri]), firstHitsTs(probes, [tri])), "probes on a triangle");

console.log(`beam hits: ${cases} cases, ${withHits} hits, ${nullHits} rays with none, ${moduleCalls} module calls`);
check(moduleCalls > 1000, "the module answered the cases");

// ---- timing: 50,000 triangles, 2,000 rays ----------------------------------------------

function timeBest(body: () => unknown, runs = 3): number {
  let best = Infinity;
  for (let r = 0; r < runs; r++) {
    const t0 = performance.now();
    body();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}

const trng = prng(99);
const big = makeMesh(trng, 50_000, 0);
const bigRays: HitRay[] = [];
for (let r = 0; r < 2000; r++) {
  const z = trng() * 2 - 1;
  const t = trng() * Math.PI * 2;
  const s = Math.sqrt(1 - z * z);
  bigRays.push({ at: [trng() * 20 - 10, trng() * 20 - 10, 30], aim: [s * Math.cos(t), s * Math.sin(t), -Math.abs(z) - 0.01], far: 1000 });
}
const sameBig = sameHits(firstHits(bigRays, [big]), firstHitsTs(bigRays, [big]));
check(sameBig, "the timed set agrees");
const tsMs = timeBest(() => firstHitsTs(bigRays, [big]));
const modMs = timeBest(() => firstHits(bigRays, [big]));
console.log(`50,000 triangles x 2,000 rays: TypeScript ${tsMs.toFixed(1)} ms, module ${modMs.toFixed(1)} ms (best of 3, warm)`);

console.log(failures === 0 ? "beam hits checks: all passed" : `beam hits checks: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
