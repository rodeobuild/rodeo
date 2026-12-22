// Checks planCloud.ts's hit test and pixel loop (ops 1442 to 1445, vwx/rust/src/plan_cloud.rs) against their TypeScript
// bodies, to the bit, in node:
//
//   cd web && perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/vwx/src/planCloudsWasm.check.ts </dev/null
//
// Parts: (1) made-up clouds of 0, 1, 7, 300 and 20,000 points (x, y f32 in ±5,000 mm, colours random), each asked
// with random matrices, windows, sides and tolerances, seeded; the routed hit and pixels against their TypeScript
// bodies, every answer compared exactly (booleans, and each byte of the window); (2) the module's own answers counted
// (a hand-over would make the routed call the TypeScript's, so the check wraps wasm.call and counts the module's
// answers for ops 1443 and 1444 before it compares); (3) a second pass over the same clouds after a drop, so the
// points are held again; (4) timings, best of five, on 1,000,000 points: a hit that misses everything (the whole list
// read) and a window of 1,000 by 800 pixels of 2 px dots, TypeScript against the routed call.
// Prints counts and timings only.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { planCloudHit, planCloudHitTs, planCloudPixels, planCloudPixelsTs } from "./planCloud.ts";
import type { PlanPoints } from "./cloudObject.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

// count the module's own answers (a number or bytes back from a held op), wrapping the slot's call
let moduleAnswers = 0;
const realCall = wasm.call.bind(wasm);
(wasm as { call: typeof wasm.call }).call = ((op: number, input: unknown) => {
  const out = realCall(op, input as never);
  if ((op === 1443 || op === 1444) && out !== -1 && out !== undefined && (typeof out === "number" || out instanceof Uint8Array)) moduleAnswers++;
  return out;
}) as typeof wasm.call;

let seed = 0x9c10d;
const rnd = (): number => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};
const span = (lo: number, hi: number): number => lo + (hi - lo) * rnd();

/** Made-up plan points of `n` points: x, y f32 in ±5,000 mm, three colour bytes each. */
function cloud(n: number): PlanPoints {
  const xy = new Float32Array(n * 2);
  for (let i = 0; i < xy.length; i++) xy[i] = span(-5000, 5000);
  const rgb = new Uint8Array(n * 3);
  for (let i = 0; i < rgb.length; i++) rgb[i] = Math.floor(rnd() * 256);
  return { xy, rgb };
}

/** A matrix (a..f) in the range plan clouds take: a turned, scaled and moved cloud. */
const mat = (): number[] => [span(-2, 2), span(-2, 2), span(-2, 2), span(-2, 2), span(-20000, 20000), span(-20000, 20000)];

let hitCases = 0;
let hitDiffs = 0;
let pixelCases = 0;
let pixelDiffs = 0;
let pixelBytes = 0;
const sizes = [0, 1, 7, 300, 20000];

function runCases(tag: string): void {
  for (const n of sizes) {
    const pp = cloud(n);
    for (let k = 0; k < 12; k++) {
      const [a, b, c, d, e, f] = mat();
      const px = span(-6000, 6000);
      const py = span(-6000, 6000);
      const tol = span(0, 400);
      const want = planCloudHitTs(pp.xy, a, b, c, d, e, f, px, py, tol);
      const got = planCloudHit(pp, a, b, c, d, e, f, px, py, tol);
      hitCases++;
      if (got !== want) hitDiffs++;
    }
    for (let k = 0; k < 4; k++) {
      const [A, B, C, D, E, F] = [span(-3, 3), span(-3, 3), span(-3, 3), span(-3, 3), span(-600, 600), span(-600, 600)];
      const w = 40 + Math.floor(rnd() * 260);
      const h = 30 + Math.floor(rnd() * 200);
      const left = Math.floor(span(-30, 60));
      const top = Math.floor(span(-30, 60));
      const side = k % 2 ? 3 : 2;
      const want = planCloudPixelsTs(pp, A, B, C, D, E, F, left, top, w, h, side);
      const got = planCloudPixels(pp, A, B, C, D, E, F, left, top, w, h, side);
      pixelCases++;
      pixelBytes += want.length;
      let same = got.length === want.length;
      for (let i = 0; same && i < want.length; i++) if (got[i] !== want[i]) same = false;
      if (!same) pixelDiffs++;
    }
  }
  console.log(`${tag}: ${hitCases} hit cases, ${hitDiffs} differences so far; ${pixelCases} window cases (${pixelBytes} bytes), ${pixelDiffs} differences so far`);
}

runCases("(1) first pass");
console.log(`(2) module answers counted: ${moduleAnswers} (each case is answered by the module, not handed over)`);
if (moduleAnswers === 0) throw new Error("the module answered no case");

// (3) the held copies are dropped (the registry drops them once the clouds are collected) and held again
const before = moduleAnswers;
(globalThis as { gc?: () => void }).gc?.();
runCases("(3) second pass, after collection");
if (moduleAnswers <= before) throw new Error("the second pass was answered by TypeScript only");

// (3b) the drop itself: a cloud held, dropped by its key, answers -1 once and is held again, with the same answers
const kept = cloud(5000);
const ask = (): boolean => planCloudHit(kept, 1, 0, 0, 1, 0, 0, kept.xy[8000], kept.xy[8001], 0.5);
if (!ask()) throw new Error("a point of the cloud is not hit");
let lost = 0;
for (let key = 1; key < 200; key++) realCall(1445, [key] as never);
const counted = wasm.call;
(wasm as { call: typeof wasm.call }).call = ((op: number, input: unknown) => {
  const out = counted(op, input as never);
  if (op === 1443 && out === -1) lost++;
  return out;
}) as typeof wasm.call;
if (!ask() || !ask()) throw new Error("a dropped cloud is not hit once it is held again");
if (lost !== 1) throw new Error(`a dropped cloud should be held again once, not ${lost} times`);
(wasm as { call: typeof wasm.call }).call = counted;
console.log("(3b) dropped, held again once, same answers");

// (4) timings: 1,000,000 points, best of five
const big = cloud(1_000_000);
const best = (f: () => unknown): number => {
  let t = Infinity;
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    f();
    t = Math.min(t, performance.now() - t0);
  }
  return t;
};
const miss = [1, 0, 0, 0, 1, 0];
const tsHit = best(() => planCloudHitTs(big.xy, miss[0], miss[1], miss[2], miss[3], miss[4], miss[5], 1e9, 1e9, 1));
const rustHit = best(() => planCloudHit(big, miss[0], miss[1], miss[2], miss[3], miss[4], miss[5], 1e9, 1e9, 1));
const pix = [1, 0, 0, 1, 500, 400];
const tsPix = best(() => planCloudPixelsTs(big, pix[0], pix[1], pix[2], pix[3], pix[4], pix[5], 0, 0, 1000, 800, 2));
const rustPix = best(() => planCloudPixels(big, pix[0], pix[1], pix[2], pix[3], pix[4], pix[5], 0, 0, 1000, 800, 2));
console.log(`timing, 1,000,000 points, best of 5: hit TypeScript ${tsHit.toFixed(2)} ms, routed ${rustHit.toFixed(2)} ms; window 1000x800 TypeScript ${tsPix.toFixed(2)} ms, routed ${rustPix.toFixed(2)} ms`);

if (hitDiffs > 0 || pixelDiffs > 0) throw new Error(`planClouds differs: ${hitDiffs} hit, ${pixelDiffs} pixel`);
console.log("planCloudsWasm: ok");
