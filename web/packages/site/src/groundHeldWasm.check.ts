// Checks heightsAtHeld (heldGround.ts) with site.wasm's held ground (rust/src/held_ground.rs, module 29, ops 2900 to 2902) against
// heightLookup's per-place answers on 1,200 seeded made-up surfaces: each surface is queried twice (the second answer comes from
// the held copy), some are dropped and queried again (the -1 path holds them again), and the places include inside, outside,
// edge, vertex, NaN and infinite ones. The held ops run with wasm.strict (a trap or a hand-off fails, and a hand-off of a
// non-finite place is counted and answered by the TypeScript). Then the lifecycle: wasm.held() must return to its start after
// every surface is dropped, and after 60 surfaces that are only collected (run with --expose-gc). Then it times a wall of 200
// sections (600 places) on a 50,000-point terrain, before (heightLookup place by place) and after (heightsAtHeld on the held
// copy), best of three warm. Run from web/:
//   node --expose-gc --import tsx packages/site/src/groundHeldWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { heightLookup, heightsAt, type Surface } from "./siteModelShapes.ts";
import { dropHeldGround, heightsAtHeld } from "./heldGround.ts";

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
let heldCalls = 0;
let handed = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 2900 && op <= 2902) {
    heldCalls++;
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

const gc = (globalThis as { gc?: () => void }).gc;
const heldAtStart = wasm.held();
check(heldAtStart === 0 || heldAtStart > 0, "the held count reads");

const CASES = 1200;
const made: Surface[] = [];
let answered = 0;
let nulls = 0;
for (let c = 0; c < CASES; c++) {
  const rng = prng(0x4e1d0000 + c);
  const n = 1 + Math.floor(rng() * (c % 3 === 0 ? 16 : 4));
  const surface = gridSurface(rng, n, c % 5 === 0 ? 0 : 1);
  made.push(surface);
  const pts = places(rng, n, 1 + Math.floor(rng() * 40));
  const at = heightLookup(surface);
  const ref = pts.map((p) => at(p.x, p.y));
  // first query holds the ground; the second is answered from the held copy
  const first = heightsAtHeld(surface, pts);
  const second = heightsAtHeld(surface, pts);
  check(sameHeights(ref, first), `case ${c}: first answer differs (${n} squares, ${pts.length} places)`);
  check(sameHeights(ref, second), `case ${c}: held answer differs`);
  // every fifth surface is dropped and asked again: the module answers -1 and it is held again
  if (c % 5 === 4) {
    dropHeldGround(surface);
    const again = heightsAtHeld(surface, pts);
    check(sameHeights(ref, again), `case ${c}: answer after a drop differs`);
  }
  answered += ref.filter((z) => z !== null).length;
  nulls += ref.filter((z) => z === null).length;
}
console.log(`held ground checks: ${CASES} surfaces, ${answered} places answered, ${nulls} off the surface, ${heldCalls} held calls, ${handed} handed to the TypeScript (a non-finite place)`);

// Lifecycle: dropping every surface returns the held count to where it started.
for (const s of made) dropHeldGround(s);
check(wasm.held() === heldAtStart, `after dropping every surface the held count is ${wasm.held()}, not ${heldAtStart}`);

// Collection: surfaces asked and then left to the garbage collector release their grounds by the registry. They are made
// in a function, so no variable of this scope keeps the last one alive.
function askAndForget(count: number): void {
  for (let c = 0; c < count; c++) {
    const rng = prng(0x77aa0000 + c);
    heightsAtHeld(gridSurface(rng, 3, 1), [{ x: 5, y: 5 }]);
  }
}
askAndForget(60);
const heldWithThem = wasm.held();
if (gc) {
  for (let r = 0; r < 60 && wasm.held() !== heldAtStart; r++) {
    gc();
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  check(wasm.held() === heldAtStart, `after the collection the held count is ${wasm.held()}, not ${heldAtStart} (held ${heldWithThem} before)`);
  console.log(`collection: held ${heldWithThem} with 60 surfaces unreleased, ${wasm.held()} after collection (start ${heldAtStart})`);
} else {
  console.log("collection test skipped: run with --expose-gc");
}

// Timing: a 50,000-point terrain (224 by 224 points) and a made-up wall of 200 sections, 600 ground places.
const big = gridSurface(prng(0x7e44), 223, 0.5);
// finite places only: a non-finite place is handed to the TypeScript, and that would time the copying path, not the held one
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
heightsAtHeld(big, wall);
const afterMs = best(() => heightsAtHeld(big, wall).length);
const copyMs = best(() => heightsAt(big, wall).length);
console.log(`timing, 200 sections (600 finite places) on 50,000 points (best of three, warm): before (heightLookup place by place) ${beforeMs.toFixed(2)} ms, held ground (one call, copy held) ${afterMs.toFixed(2)} ms, copying path (heightsAt, sends the terrain each call) ${copyMs.toFixed(2)} ms`);

if (failures) {
  console.log(`${failures} failures`);
  process.exit(1);
}
console.log("all checks passed");
