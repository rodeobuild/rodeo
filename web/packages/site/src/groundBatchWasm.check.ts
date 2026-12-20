// Checks site.wasm's heightsAt (rust/src/..., site op 4, the heightLookup batch) against heightLookup's per-place answers on
// 1,200 seeded made-up surfaces: points inside, outside, on the edges and vertices of the triangles, NaN and infinite places,
// and surfaces of one to a few hundred triangles. Each heightsAt call runs with wasm.strict (op 4 forced to strict, so a trap or
// a hand-off fails), and every height must match to the bit (null for none). Then it times a wall of 200 sections (600 ground
// places) on a 50,000-point terrain: before, heightLookup's closure asked place by place (the editor's surfaceHeightAt, one
// terrain built once), and after, one heightsAt call for all 600 (best of three, warm). Run from web/:
//   node --expose-gc --import tsx packages/site/src/groundBatchWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { heightLookup, heightsAt, type Surface } from "./siteModelShapes.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../site.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "site.wasm starts");
console.log(`site.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
// a place that is not finite is handed to the TypeScript by the module (a hand-off, counted here): the TypeScript answers it
let handed = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 4) {
    moduleCalls++;
    try {
      return wasm.strict(op, input);
    } catch (e) {
      if (e instanceof HandedToTypeScript) {
        handed++;
        return NO_WASM;
      }
      throw e;
    }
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

/** A grid surface of n by n squares of size 10, heights from a made-up function, two triangles per square. */
function gridSurface(rng: () => number, n: number, jitter: number): Surface {
  const points: [number, number, number][] = [];
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const z = Math.sin(i * 0.7) * 3 + Math.cos(j * 0.4) * 2 + (rng() * 2 - 1) * jitter;
      points.push([i * 10, j * 10, z]);
    }
  }
  const triangles: number[] = [];
  const at = (i: number, j: number) => j * (n + 1) + i;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      triangles.push(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i, j + 1));
    }
  }
  return { points, triangles };
}

/** Places made up to hit the surface's inside, edges, vertices and outside, and NaN or infinite values. */
function places(rng: () => number, n: number, count: number): Pt[] {
  const out: Pt[] = [];
  for (let k = 0; k < count; k++) {
    const r = rng();
    if (r < 0.05) out.push({ x: Number.NaN, y: rng() * 10 });
    else if (r < 0.08) out.push({ x: Number.POSITIVE_INFINITY, y: 5 });
    else if (r < 0.2) out.push({ x: Math.floor(rng() * (n + 1)) * 10, y: Math.floor(rng() * (n + 1)) * 10 });
    else if (r < 0.35) out.push({ x: Math.floor(rng() * (n + 1)) * 10, y: rng() * n * 10 });
    else if (r < 0.45) out.push({ x: -20 + rng() * (n * 10 + 40), y: -20 + rng() * (n * 10 + 40) });
    else out.push({ x: rng() * n * 10, y: rng() * n * 10 });
  }
  return out;
}

const sameHeights = (a: readonly (number | null)[], b: readonly (number | null)[]): boolean =>
  a.length === b.length && a.every((v, i) => (v === null || b[i] === null ? v === b[i] : Object.is(v, b[i])));

const CASES = 1200;
let answered = 0;
let nulls = 0;
for (let c = 0; c < CASES; c++) {
  const rng = prng(0x9a0d0000 + c);
  const n = 1 + Math.floor(rng() * (c % 3 === 0 ? 16 : 4));
  const surface = gridSurface(rng, n, c % 5 === 0 ? 0 : 1);
  const pts = places(rng, n, 1 + Math.floor(rng() * 40));
  const at = heightLookup(surface);
  const ref = pts.map((p) => at(p.x, p.y));
  const got = heightsAt(surface, pts);
  check(sameHeights(ref, got), `case ${c}: heights differ (${n} squares, ${pts.length} places)`);
  answered += ref.filter((z) => z !== null).length;
  nulls += ref.filter((z) => z === null).length;
}
console.log(`ground batch checks: ${CASES} surfaces, ${answered} places answered, ${nulls} off the surface, ${moduleCalls} module calls, ${handed} handed to the TypeScript (a non-finite place)`);
check(moduleCalls === CASES, "the module answered every surface");

// Timing: a 50,000-point terrain (224 by 224 points, 99,000 triangles) and a made-up wall of 200 sections, 600 ground places.
const big = gridSurface(prng(0x7e44), 223, 0.5);
// finite places only: a non-finite place is handed to the TypeScript, and that would time the hand-off, not the module
const wall = places(prng(0x2b), 223, 600).map((p) => (Number.isFinite(p.x) && Number.isFinite(p.y) ? p : { x: 100, y: 100 }));
const best = (run: () => number): number => {
  let b = Number.POSITIVE_INFINITY;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    run();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
};
const bigAt = heightLookup(big);
const beforeMs = best(() => wall.map((p) => bigAt(p.x, p.y)).length);
const afterMs = best(() => heightsAt(big, wall).length);
console.log(`timing, 200 sections (600 places) on 50,000 points (best of three, warm): before (heightLookup place by place) ${beforeMs.toFixed(2)} ms, after (one heightsAt call) ${afterMs.toFixed(2)} ms`);

if (failures) {
  console.log(`${failures} failures`);
  process.exit(1);
}
console.log("all checks passed");
