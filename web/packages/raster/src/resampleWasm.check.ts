// Checks raster.wasm (the Rust in ../rust, module 2: resample.rs) against resample.ts's resampleRasterTs: the same bytes
// for every Image Size method, on seeded made-up pictures (clear, opaque and partly transparent pixels) of many sizes,
// enlarged, reduced, odd, and down to 1 × 1, plus the routed export and a timing at 2048 × 2048. Run from web/:
//   npx tsx packages/raster/src/resampleWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { newRaster, type Raster } from "./types.ts";
import { resampleRaster, resampleRasterTs, type ResampleMethod } from "./resample.ts";

let failures = 0;
let cases = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../raster.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `raster.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
const rnd = prng(77);
const int = (n: number): number => Math.floor(rnd() * n);

/** a made-up picture: a gradient with noise, clear and partly transparent pixels, and hard edges */
function randPicture(w: number, h: number): Raster {
  const r = newRaster(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const edge = (x + y) % 7 === 0;
      r.data[o] = edge ? 0 : (x * 255) / Math.max(1, w - 1) + int(20);
      r.data[o + 1] = edge ? 255 : (y * 255) / Math.max(1, h - 1);
      r.data[o + 2] = int(256);
      r.data[o + 3] = rnd() < 0.15 ? 0 : rnd() < 0.2 ? int(256) : 255;
    }
  }
  return r;
}

function firstDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return 0;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return i;
  return -1;
}

const METHODS: readonly ResampleMethod[] = ["automatic", "preserve", "bicubic-smoother", "bicubic-sharper", "bicubic", "nearest", "bilinear"];

// source sizes, and the target sizes each is resampled to (never the same size: that is a copy, not a resample)
const CASES: readonly (readonly [number, number, number, number])[] = [
  [1, 1, 3, 3],
  [1, 1, 1, 5],
  [1, 5, 4, 1],
  [5, 1, 1, 1],
  [3, 3, 1, 1],
  [3, 3, 9, 7],
  [17, 9, 8, 4],
  [17, 9, 40, 23],
  [64, 48, 33, 25],
  [64, 48, 128, 96],
  [257, 129, 100, 50],
];

for (const [sw, sh, w, h] of CASES) {
  const src = randPicture(sw, sh);
  for (const method of METHODS) {
    cases++;
    const label = `resample ${sw}×${sh} → ${w}×${h} ${method}`;
    let r: Uint8Array;
    try {
      r = wasm.strict(201, [new Uint8Array(src.data.buffer, src.data.byteOffset, src.data.length), sw, sh, w, h, method]) as Uint8Array;
    } catch (e) {
      check(false, `${label}: the module threw ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    const t = resampleRasterTs(src, w, h, method).data;
    const i = firstDiff(r, t);
    if (i !== -1) check(false, `${label}: differs at ${i} (${r[i]} against ${t[i]})`);
    else check(true, label);
  }
}

// the routed export agrees, and a picture the module does not take (a length that is not w × h × 4) stays in TypeScript
{
  const src = randPicture(40, 30);
  for (const method of METHODS) {
    cases++;
    const routed = resampleRaster(src, 24, 18, method).data;
    const t = resampleRasterTs(src, 24, 18, method).data;
    const i = firstDiff(routed, t);
    check(i === -1, `resampleRaster (routed) 40×30 → 24×18 ${method}`);
  }
  const short: Raster = { width: 4, height: 4, data: new Uint8ClampedArray(10) };
  check(resampleRaster(short, 2, 2, "bilinear").data.length === 16, "a picture of the wrong length goes to the TypeScript");
}

// timing: 2048 × 2048 reduced to 1024 × 1024, bicubic
{
  const src = randPicture(2048, 2048);
  const time = (f: () => unknown): number => {
    f();
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  const tsMs = time(() => resampleRasterTs(src, 1024, 1024, "bicubic"));
  const wasmMs = time(() => wasm.strict(201, [new Uint8Array(src.data.buffer, src.data.byteOffset, src.data.length), 2048, 2048, 1024, 1024, "bicubic"]));
  console.log(`resample 2048×2048 → 1024×1024 bicubic (warm, one run): TypeScript ${tsMs.toFixed(1)} ms, module ${wasmMs.toFixed(1)} ms`);
  check(true, "timings printed");
}

console.log(`${cases} cases compared`);
console.log(failures === 0 ? "resampleWasm.check: all checks passed" : `resampleWasm.check: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
