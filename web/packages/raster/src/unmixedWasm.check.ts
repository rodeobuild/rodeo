// Checks raster.wasm (rust/src/pixels.rs, module 20, op 2001) against the TypeScript body of unmixed.ts (unmixedDataTs)
// on seeded made-up pictures: each drawn on black and on white (a colour with an alpha, composited both ways), noise
// pairs, clear and opaque pictures, and pairs that no picture makes; of sizes from 1 × 1 to 97 × 41 and odd ones. The
// routed export runs with wasm.strict, so a trap or a hand-off fails here rather than falling back. It then times both
// bodies on a made-up 1024 × 768 pair (best of three, warm). Run from web/:
//   npx tsx packages/raster/src/unmixedWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { unmixedData, unmixedDataTs, type PixelsOf } from "./unmixed.ts";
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

// count the module's calls for op 2001 made by the routed export, and run them strictly: a trap or a hand-off throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 2001) {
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

type Kind = "composite" | "noise" | "clear" | "opaque";
const KINDS: Kind[] = ["composite", "noise", "clear", "opaque"];

/** A made-up black and white pair of one kind, w × h. */
function pair(w: number, h: number, kind: Kind, seed: number): { black: PixelsOf; white: PixelsOf } {
  const rnd = prng(seed);
  const black = new Uint8ClampedArray(w * h * 4);
  const white = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) {
    const i = p * 4;
    if (kind === "composite") {
      // a colour with an alpha, drawn on black (colour × alpha) and on white (colour × alpha + 255 × (1 - alpha))
      const a = rnd() < 0.15 ? 0 : rnd() < 0.1 ? 255 : Math.floor(rnd() * 256);
      for (let c = 0; c < 3; c++) {
        const col = Math.floor(rnd() * 256);
        black[i + c] = Math.round((col * a) / 255);
        white[i + c] = Math.round((col * a) / 255 + (255 * (255 - a)) / 255);
      }
    } else if (kind === "noise") {
      for (let c = 0; c < 4; c++) {
        black[i + c] = Math.floor(rnd() * 256);
        white[i + c] = Math.floor(rnd() * 256);
      }
    } else if (kind === "clear") {
      // the same on both: alpha 255 less all of it, so the picture is clear
      for (let c = 0; c < 3; c++) {
        black[i + c] = 0;
        white[i + c] = 0;
      }
    } else {
      for (let c = 0; c < 3; c++) {
        const col = Math.floor(rnd() * 256);
        black[i + c] = col;
        white[i + c] = col;
      }
    }
    black[i + 3] = 255;
    white[i + 3] = 255;
  }
  return { black: { width: w, height: h, data: black }, white: { width: w, height: h, data: white } };
}

function same(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

const SIZES: [number, number][] = [[1, 1], [1, 9], [13, 1], [2, 3], [5, 7], [8, 8], [16, 9], [33, 21], [97, 41]];

let compared = 0;
let nonEmpty = 0;
let mismatch = 0;
for (const [w, h] of SIZES) {
  for (const kind of KINDS) {
    for (let seed = 1; seed <= 20; seed++) {
      const { black, white } = pair(w, h, kind, seed * 131 + w * 7 + h);
      const ts = unmixedDataTs(black, white);
      const direct = wasm.strict(2001, [u8(black.data), u8(white.data), w, h]) as Uint8Array;
      const routed = unmixedData(black, white);
      compared++;
      if (ts.some((v) => v !== 0)) nonEmpty++;
      if (!same(ts, new Uint8ClampedArray(direct)) || !same(ts, routed)) {
        mismatch++;
        if (mismatch <= 5) console.log(`mismatch ${w}x${h} ${kind} seed ${seed}`);
      }
    }
  }
}
// 9 sizes × 4 kinds × 20 seeds = 720 pairs; add noise pairs of odd sizes for more coverage
for (let seed = 1; seed <= 1000; seed++) {
  const w = 1 + Math.floor(prng(seed)() * 40);
  const h = 1 + Math.floor(prng(seed + 99991)() * 30);
  const { black, white } = pair(w, h, KINDS[seed % 4], seed);
  const ts = unmixedDataTs(black, white);
  const routed = unmixedData(black, white);
  compared++;
  if (ts.some((v) => v !== 0)) nonEmpty++;
  if (!same(ts, routed)) {
    mismatch++;
    if (mismatch <= 5) console.log(`mismatch odd ${w}x${h} seed ${seed}`);
  }
}
check(mismatch === 0, "every routed answer equals the TypeScript body");
check(compared >= 1000, "at least 1,000 inputs compared");
check(moduleCalls > 0, "the routed export reached the module");
console.log(`compared ${compared} pairs (${nonEmpty} with a visible result), ${mismatch} mismatches, ${moduleCalls} module calls`);

// time both bodies on a made-up 1024 × 768 pair, best of three warm
{
  const { black, white } = pair(1024, 768, "composite", 7);
  const timeOf = (f: () => unknown): number => {
    let best = Infinity;
    for (let r = 0; r < 3; r++) {
      const t0 = performance.now();
      for (let k = 0; k < 5; k++) f();
      best = Math.min(best, (performance.now() - t0) / 5);
    }
    return best;
  };
  const tsMs = timeOf(() => unmixedDataTs(black, white));
  const wasmMs = timeOf(() => wasm.strict(2001, [u8(black.data), u8(white.data), 1024, 768]));
  check(same(unmixedDataTs(black, white), new Uint8ClampedArray(wasm.strict(2001, [u8(black.data), u8(white.data), 1024, 768]) as Uint8Array)), "big picture agrees");
  console.log(`1024 x 768 pair, best of three warm: TypeScript ${tsMs.toFixed(2)} ms, module ${wasmMs.toFixed(2)} ms`);
}

console.log(failures === 0 ? "unmixed checks: all passed" : `unmixed checks: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
