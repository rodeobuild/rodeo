// Checks Auto-Level (autoLevel.ts, psd.wasm operation 15, rust/src/auto_level.rs) against autoLevelTs (the editor's
// imageAdjust.ts Auto-Level) to the bit: the same Exposure and Contrast for made-up pictures. Made-up input: pictures of 0
// to 60 pixels, with transparent pixels (left out of the histogram), flat pictures (zero), two-tone pictures, dark and
// light pictures, pictures of full range, random ones, pictures with NaN-free extremes at 0 and 255. A picture whose bytes
// are not whole pixels is handed to the TypeScript, which must answer as it does. A timing on a 1000 × 1000 picture, warm,
// best of three. Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/psd/src/autoLevelWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import { autoLevel, autoLevelTs } from "./autoLevel.ts";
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

/** A made-up RGBA picture of `n` pixels in one of several shapes of lightness. */
function pictureOf(r: () => number, n: number): Uint8ClampedArray {
  const px = new Uint8ClampedArray(4 * n);
  const shape = Math.floor(r() * 6);
  const lo = Math.floor(r() * 256);
  const hi = Math.floor(r() * 256);
  for (let i = 0; i < n; i++) {
    let v: number;
    if (shape === 0) v = 128; // flat
    else if (shape === 1) v = r() < 0.5 ? lo : hi; // two tones
    else if (shape === 2) v = Math.floor(r() * 64); // dark
    else if (shape === 3) v = 192 + Math.floor(r() * 64); // light
    else if (shape === 4) v = r() < 0.02 ? 0 : r() < 0.02 ? 255 : Math.floor(r() * 256); // full range with extremes
    else v = Math.floor(r() * 256);
    px[4 * i] = v;
    px[4 * i + 1] = r() < 0.5 ? v : Math.floor(r() * 256);
    px[4 * i + 2] = r() < 0.5 ? v : Math.floor(r() * 256);
    px[4 * i + 3] = r() < 0.2 ? 0 : r() < 0.1 ? Math.floor(r() * 256) : 255;
  }
  return px;
}

let rounds = 0;
for (let seed = 1; seed <= 600; seed++) {
  const r = rng(seed);
  const n = Math.floor(r() * 61);
  const px = pictureOf(r, n);
  const a = autoLevelTs(px);
  rounds++;
  const got = wasm.call(15, { px: new Uint8Array(px.buffer, px.byteOffset, px.byteLength) });
  if (got === NO_WASM) {
    handed++;
    continue;
  }
  compared++;
  const d = differ(a, got);
  if (d) check(false, `picture ${seed} (${n} pixels): ${d}`);
  const routed = autoLevel(px);
  const dr = differ(a, routed);
  if (dr) check(false, `routed picture ${seed} (${n} pixels): ${dr}`);
}
check(failures === 0, `${rounds} made-up pictures: ${compared} compared through the module, ${handed} handed back, 0 differences`);

// a picture whose bytes are not whole pixels: the module hands it back, the routed answer is the TypeScript's
{
  const odd = new Uint8ClampedArray([10, 20, 30, 255, 200, 200, 200]);
  const d = differ(autoLevelTs(odd), autoLevel(odd));
  check(d === "", "bytes that are not whole pixels: the routed answer is the TypeScript's");
}

// timing: a 1000 × 1000 picture, warm, best of three
{
  const r = rng(99);
  const big = pictureOf(r, 1_000_000);
  let tsBest = Infinity;
  let wasmBest = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    let t0 = performance.now();
    autoLevelTs(big);
    tsBest = Math.min(tsBest, performance.now() - t0);
    t0 = performance.now();
    autoLevel(big);
    wasmBest = Math.min(wasmBest, performance.now() - t0);
  }
  console.log(`     1000 × 1000 picture: TypeScript ${tsBest.toFixed(2)} ms, module (routed) ${wasmBest.toFixed(2)} ms (warm, best of 3)`);
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all ok");
