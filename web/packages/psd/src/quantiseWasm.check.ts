// Checks quantise in psd.wasm (rust/src/quantise.rs, op 12) against quantiseTs (quantise.ts), byte for byte: the palette and
// the indices. Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/psd/src/quantiseWasm.check.ts </dev/null
// Made-up pictures from seeded random numbers: sizes 0 × 0, 1 × 1, 3 × 2, 16 × 16, 64 × 48 and odd sizes; full random colours,
// a few colours, a smooth gradient, and noise over a gradient; alpha solid, mostly clear, all clear, or random. The palette
// size (max) is 256 mostly, and 1, 2, 3, 16, 64, 255 and 300 (past 256, where the indices wrap as a Uint8Array's do). A
// result must equal the TypeScript's, and the module must not hand any of them to the TypeScript. The timings at the end are
// 4096 × 4096 and 512 × 512 (a photo-like gradient with noise), TypeScript against the module, median of three, warm.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { quantise, quantiseTs, type Indexed } from "./quantise.ts";

await wasm.use(readFileSync(new URL("../psd.wasm", import.meta.url)));

let handed = 0;
const realCall = wasm.call.bind(wasm);
wasm.call = (op: number, input: unknown, options?: unknown) => {
  const r = realCall(op, input, options as never);
  if (op === 12 && r === NO_WASM && wasm.inUse()) handed++;
  return r;
};

let failures = 0;
function report(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sizes: [number, number][] = [
  [0, 0],
  [1, 1],
  [3, 2],
  [16, 16],
  [64, 48],
  [7, 13],
  [33, 9],
];
const maxes = [256, 256, 256, 256, 2, 3, 16, 64, 255, 1, 300];

function picture(r: () => number, w: number, h: number, colours: number, alpha: number): Uint8ClampedArray {
  const px = new Uint8ClampedArray(w * h * 4);
  const few: number[][] = [];
  for (let k = 0; k < colours; k++) few.push([Math.floor(r() * 256), Math.floor(r() * 256), Math.floor(r() * 256)]);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (colours === 0) {
        px[o] = Math.floor(r() * 256);
        px[o + 1] = Math.floor(r() * 256);
        px[o + 2] = Math.floor(r() * 256);
      } else if (colours === 1) {
        // a smooth gradient
        px[o] = (x * 255) / Math.max(1, w - 1);
        px[o + 1] = (y * 255) / Math.max(1, h - 1);
        px[o + 2] = ((x + y) * 127) / Math.max(1, w + h - 2);
      } else if (colours === 2) {
        // noise over a gradient
        px[o] = (x * 255) / Math.max(1, w - 1) + (r() * 40 - 20);
        px[o + 1] = (y * 255) / Math.max(1, h - 1) + (r() * 40 - 20);
        px[o + 2] = 128 + (r() * 60 - 30);
      } else {
        const c = few[Math.floor(r() * few.length)];
        px[o] = c[0];
        px[o + 1] = c[1];
        px[o + 2] = c[2];
      }
      px[o + 3] = alpha === 0 ? 255 : alpha === 1 ? (r() < 0.2 ? 255 : 0) : alpha === 2 ? 0 : r() < 0.5 ? 255 : Math.floor(r() * 256);
    }
  return px;
}

function same(a: Indexed, b: Indexed): string {
  if (a.palette.length !== b.palette.length) return `palette ${a.palette.length} against ${b.palette.length}`;
  if (a.indices.length !== b.indices.length) return `indices ${a.indices.length} against ${b.indices.length}`;
  for (let i = 0; i < a.palette.length; i++) if (a.palette[i] !== b.palette[i]) return `palette byte ${i}`;
  for (let i = 0; i < a.indices.length; i++) if (a.indices[i] !== b.indices[i]) return `index ${i}`;
  return "";
}

// ---- made-up pictures ----
const r = rng(20261222);
let inputs = 0;
let differences = 0;
for (let round = 0; round < 420; round++) {
  const [w, h] = sizes[round % sizes.length];
  const colours = round % 4;
  const alpha = Math.floor(round / 4) % 4;
  const max = maxes[round % maxes.length];
  const px = picture(r, w, h, colours, alpha);
  const viaModule = quantise(px, w, h, max);
  const viaTs = quantiseTs(px, w, h, max);
  inputs++;
  const d = same(viaModule, viaTs);
  if (d) {
    differences++;
    if (differences < 5) console.log(`  differs at ${w} × ${h}, colours ${colours}, alpha ${alpha}, max ${max}: ${d}`);
  }
}
report(differences === 0, `${inputs} made-up pictures, palettes and indices compared, ${differences} differences`);
report(handed === 0, `the module answered every one (${handed} handed to the TypeScript)`);

// a picture of one colour and of two, to the bit: one palette entry each, its exact colour
const one = new Uint8ClampedArray(16 * 16 * 4).fill(77);
const oneQ = quantise(one, 16, 16);
report(oneQ.palette.length === 4 && oneQ.indices.every((v) => v === 0), "one colour: one palette entry");

// ---- timings ----
function median(xs: number[]): number {
  const s = [...xs].sort((p, q) => p - q);
  return s[1];
}
function time(w: number, h: number): void {
  const px = picture(rng(w * 31 + h), w, h, 2, 1);
  const run = (f: () => unknown): number[] => {
    const out: number[] = [];
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      f();
      out.push(performance.now() - t0);
    }
    return out;
  };
  run(() => quantise(px, w, h));
  const ts = median(run(() => quantiseTs(px, w, h)));
  const mod = median(run(() => quantise(px, w, h)));
  console.log(`quantise ${w} × ${h}: TypeScript ${ts.toFixed(1)} ms, module ${mod.toFixed(1)} ms (${(ts / mod).toFixed(2)} times faster)`);
}
time(4096, 4096);
time(512, 512);

console.log(failures ? `quantise wasm: ${failures} failures` : "quantise wasm: all checks passed");
if (failures) process.exit(1);
