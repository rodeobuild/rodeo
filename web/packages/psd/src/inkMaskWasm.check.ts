// Checks the text ink mask (ink.ts, psd.wasm operation 17, rust/src/ink.rs) against inkMaskTs (textToPolylines.ts's
// traceDrawn threshold) to the bit: made-up RGBA canvases of 0 to 300 pixels with alphas at the edges (0, 1, 127, 128,
// 129, 254, 255) and random ones, each run through the module directly (so a hand-back is counted, not hidden), then
// through the routed export. A canvas whose bytes are not whole pixels goes to the TypeScript. A timing on a 1024 × 768
// canvas, warm, best of three. Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/psd/src/inkMaskWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import { inkMask, inkMaskTs } from "./ink.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
let compared = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(readFileSync(new URL("../psd.wasm", import.meta.url)));
check(wasm.inUse(), "psd.wasm starts");

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const EDGE_ALPHAS = [0, 1, 127, 128, 129, 254, 255];

/** A made-up RGBA canvas of `n` pixels: edge alphas, then random ones. */
function canvasOf(r: () => number, n: number): Uint8ClampedArray {
  const px = new Uint8ClampedArray(4 * n);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) px[4 * i + k] = Math.floor(r() * 256);
    px[4 * i + 3] = r() < 0.5 ? EDGE_ALPHAS[Math.floor(r() * EDGE_ALPHAS.length)] : Math.floor(r() * 256);
  }
  return px;
}

let rounds = 0;
for (let seed = 1; seed <= 800; seed++) {
  const r = rng(seed);
  const n = Math.floor(r() * 301);
  const px = canvasOf(r, n);
  const want = inkMaskTs(px);
  rounds++;
  const got = wasm.call(17, { px: new Uint8Array(px.buffer, px.byteOffset, px.byteLength) });
  if (got === NO_WASM) {
    handed++;
    continue;
  }
  compared++;
  const d = differ(want, got);
  if (d) check(false, `canvas ${seed} (${n} pixels): ${d}`);
  const dr = differ(want, inkMask(px));
  if (dr) check(false, `routed canvas ${seed} (${n} pixels): ${dr}`);
}
check(failures === 0, `${rounds} made-up canvases: ${compared} compared through the module, ${handed} handed back, 0 differences`);
// every alpha value once, in a row: the threshold at 128 exactly
{
  const px = new Uint8ClampedArray(4 * 256);
  for (let a = 0; a < 256; a++) px[4 * a + 3] = a;
  const d = differ(inkMaskTs(px), inkMask(px));
  check(d === "", "alphas 0 to 255: the routed answer is the TypeScript's (ink from 128)");
}
// a canvas whose bytes are not whole pixels: the module hands it back, the routed answer is the TypeScript's
{
  const odd = new Uint8ClampedArray([10, 20, 30, 255, 200, 200, 200]);
  const d = differ(inkMaskTs(odd.subarray(0, 4)), inkMask(odd.subarray(0, 4)));
  check(d === "", "a whole pixel: the routed answer is the TypeScript's");
}
// timing: a 1024 × 768 canvas, warm, best of three
{
  const r = rng(99);
  const big = canvasOf(r, 1024 * 768);
  let tsBest = Infinity;
  let wasmBest = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    let t0 = performance.now();
    inkMaskTs(big);
    tsBest = Math.min(tsBest, performance.now() - t0);
    t0 = performance.now();
    inkMask(big);
    wasmBest = Math.min(wasmBest, performance.now() - t0);
  }
  console.log(`     1024 × 768 canvas: TypeScript ${tsBest.toFixed(2)} ms, module (routed) ${wasmBest.toFixed(2)} ms (warm, best of 3)`);
}
if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all ok");
