// Checks raster.wasm (rust/src/pixels.rs, module 20, ops 2002 to 2004) against the TypeScript bodies of textureMaths.ts
// (alphaMaskPixelsTs, averageOfTs, colorizePixelsTs) on seeded made-up pictures of many sizes and alphas: noise, clear,
// opaque and half-cut pictures, with cutoffs of none, 0, 0.25, 0.5, 1 and NaN, colours and averages of whole and
// fractional channels, and both "shift" and "tint". The routed exports run with wasm.strict, so a trap or a hand-off
// fails here rather than falling back. It then times the TypeScript and the module on a made-up 1024 × 768 picture
// (best of three, warm). Run from web/:
//   npx tsx packages/raster/src/textureMathsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { alphaMaskPixels, alphaMaskPixelsTs, averageOf, averageOfTs, colorizePixels, colorizePixelsTs, type Rgb } from "./textureMaths.ts";
import { u8 } from "./adjust/color.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../raster.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "raster.wasm starts");
console.log(`raster.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// count the routed exports' module calls by op, and run them strictly: a trap or a hand-off throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
const calls = new Map<number, number>();
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 2002 && op <= 2004) {
    calls.set(op, (calls.get(op) ?? 0) + 1);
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

type Kind = "noise" | "clear" | "opaque" | "half";
const KINDS: Kind[] = ["noise", "clear", "opaque", "half"];

/** A made-up RGBA picture of one kind, w × h pixels. */
function picture(w: number, h: number, kind: Kind, seed: number): Uint8ClampedArray {
  const rnd = prng(seed);
  const d = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) {
    const i = p * 4;
    for (let c = 0; c < 3; c++) d[i + c] = Math.floor(rnd() * 256);
    let a: number;
    if (kind === "noise") a = Math.floor(rnd() * 256);
    else if (kind === "clear") a = rnd() < 0.5 ? 0 : Math.floor(rnd() * 256);
    else if (kind === "opaque") a = 255;
    else a = rnd() < 0.5 ? 255 : Math.floor(rnd() * 256);
    d[i + 3] = a;
  }
  return d;
}

function same(a: ArrayLike<number> | undefined, b: ArrayLike<number> | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function sameRgb(a: Rgb, b: Rgb): boolean {
  return Object.is(a[0], b[0]) && Object.is(a[1], b[1]) && Object.is(a[2], b[2]);
}

const SIZES: [number, number][] = [[1, 1], [1, 9], [13, 1], [2, 3], [5, 7], [8, 8], [16, 9], [16, 16], [33, 21], [64, 48]];
const CUTOFFS: (number | undefined)[] = [undefined, 0, 0.25, 0.5, 1, Number.NaN];

// ---- the alpha mask (op 2002)
let maskCompared = 0;
let maskCut = 0;
let maskMismatch = 0;
for (const [w, h] of SIZES) {
  for (const kind of KINDS) {
    for (let seed = 1; seed <= 6; seed++) {
      for (const cutoff of CUTOFFS) {
        const px = picture(w, h, kind, seed * 97 + w * 3 + h);
        const ts = alphaMaskPixelsTs(px, cutoff);
        const routed = alphaMaskPixels(px, cutoff);
        const direct = wasm.strict(2002, [u8(px), cutoff === undefined ? 0 : 1, cutoff ?? 0]) as Uint8Array | undefined;
        maskCompared++;
        if (ts !== undefined) maskCut++;
        if (!same(ts, routed) || !same(ts, direct)) {
          maskMismatch++;
          if (maskMismatch <= 5) console.log(`mask mismatch ${w}x${h} ${kind} cutoff ${cutoff} seed ${seed}`);
        }
      }
    }
  }
}
check(maskMismatch === 0, "alpha masks agree with the TypeScript body");
check(maskCompared >= 1000, "at least 1,000 alpha masks compared");
console.log(`alpha mask: ${maskCompared} pictures compared (${maskCut} cut), ${maskMismatch} mismatches`);

// ---- the average (op 2004): 16 × 16 pictures, and other sizes of whole pixels
let avgCompared = 0;
let avgMismatch = 0;
for (let seed = 1; seed <= 1200; seed++) {
  const w = seed % 3 === 0 ? 16 : 1 + Math.floor(prng(seed)() * 24);
  const h = seed % 3 === 0 ? 16 : 1 + Math.floor(prng(seed + 7777)() * 24);
  const px = picture(w, h, KINDS[seed % 4], seed);
  const ts = averageOfTs(px);
  const routed = averageOf(px);
  const direct = wasm.strict(2004, [u8(px)]) as number[];
  avgCompared++;
  if (!sameRgb(ts, routed) || !sameRgb(ts, [direct[0], direct[1], direct[2]])) {
    avgMismatch++;
    if (avgMismatch <= 5) console.log(`average mismatch ${w}x${h} seed ${seed}`);
  }
}
check(avgMismatch === 0, "averages agree with the TypeScript body");
check(avgCompared >= 1000, "at least 1,000 averages compared");
console.log(`average: ${avgCompared} pictures compared, ${avgMismatch} mismatches`);

// ---- the colorizing (op 2003): shift and tint, colours and averages of whole and fractional channels
let colCompared = 0;
let colMismatch = 0;
for (let seed = 1; seed <= 1200; seed++) {
  const rnd = prng(seed * 31 + 5);
  const w = 1 + Math.floor(rnd() * 30);
  const h = 1 + Math.floor(rnd() * 20);
  const px = picture(w, h, KINDS[seed % 4], seed * 13);
  const color: Rgb = [Math.floor(rnd() * 256), Math.floor(rnd() * 256), Math.floor(rnd() * 256)];
  if (seed % 5 === 0) color[1] = color[0]; // grey or a colour with equal channels, the hls grey path
  if (seed % 7 === 0) color[2] = Number((rnd() * 255).toFixed(3)); // fractional
  const average: Rgb = seed % 3 === 0 ? averageOfTs(picture(8, 8, "noise", seed)) : [rnd() * 255, rnd() * 255, rnd() * 255];
  const by: "shift" | "tint" = seed % 2 === 0 ? "tint" : "shift";
  const ts = colorizePixelsTs(px, { color, by }, average);
  const routed = colorizePixels(px, { color, by }, average);
  const direct = wasm.strict(2003, [u8(px), by === "tint" ? 1 : 0, color[0], color[1], color[2], average[0], average[1], average[2]]) as Uint8Array;
  colCompared++;
  if (!same(ts, routed) || !same(ts, new Uint8ClampedArray(direct))) {
    colMismatch++;
    if (colMismatch <= 5) console.log(`colorize mismatch ${w}x${h} ${by} seed ${seed}`);
  }
}
check(colMismatch === 0, "colorized pictures agree with the TypeScript body");
check(colCompared >= 1000, "at least 1,000 colorized pictures compared");
console.log(`colorize: ${colCompared} pictures compared, ${colMismatch} mismatches`);

check(calls.get(2002) === maskCompared && calls.get(2004)! >= avgCompared && calls.get(2003)! >= colCompared, "the routed exports reached the module");
console.log(`module calls: alpha mask ${calls.get(2002)}, average ${calls.get(2004)}, colorize ${calls.get(2003)}`);

// time both bodies on a made-up 1024 × 768 picture, best of three warm
{
  const px = picture(1024, 768, "noise", 7);
  const color: Rgb = [200, 120, 40];
  const avg: Rgb = [90, 100, 110];
  const timeOf = (f: () => unknown): number => {
    let best = Infinity;
    for (let r = 0; r < 3; r++) {
      const t0 = performance.now();
      for (let k = 0; k < 5; k++) f();
      best = Math.min(best, (performance.now() - t0) / 5);
    }
    return best;
  };
  const tsMs = timeOf(() => colorizePixelsTs(px, { color, by: "shift" }, avg));
  const wasmMs = timeOf(() => wasm.strict(2003, [u8(px), 0, color[0], color[1], color[2], avg[0], avg[1], avg[2]]));
  const tsMask = timeOf(() => alphaMaskPixelsTs(px, 0.5));
  const wasmMask = timeOf(() => wasm.strict(2002, [u8(px), 1, 0.5]));
  console.log(`1024 x 768 colorize, best of three warm: TypeScript ${tsMs.toFixed(2)} ms, module ${wasmMs.toFixed(2)} ms`);
  console.log(`1024 x 768 alpha mask (cutoff 0.5), best of three warm: TypeScript ${tsMask.toFixed(2)} ms, module ${wasmMask.toFixed(2)} ms`);
}

console.log(failures === 0 ? "texture maths checks: all passed" : `texture maths checks: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
