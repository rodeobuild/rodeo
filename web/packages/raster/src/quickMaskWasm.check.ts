// Checks raster.wasm (rust/src/quick_mask.rs, module 14, ops 1401 to 1404) against the TypeScript bodies of
// quickMaskMath.ts (maskRasterTs, selectionMaskTs, tintRasterTs, settleStrokeTs) on seeded made-up masks and pictures:
// sizes from 0 × 0 and 1 × 1 to 64 × 40 and odd ones, all-on, all-off, checkerboard, block, random and gradient masks,
// noise, gradient, checkerboard, clear, full and mixed-alpha pictures, and Eraser values from -5 to 300 (fractional ones
// too). The routed exports run with wasm.strict, so a trap or a hand-off fails here rather than falling back, and every
// compared case must have reached the module. It then times both bodies on a made-up 1024 × 768 picture (best of three,
// warm). Run from web/:
//   npx tsx packages/raster/src/quickMaskWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { newMask, newRaster, type Mask, type Raster } from "./types.ts";
import {
  maskRaster,
  maskRasterTs,
  selectionMask,
  selectionMaskTs,
  settleStroke,
  settleStrokeTs,
  tintRaster,
  tintRasterTs,
} from "./quickMaskMath.ts";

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

// count the module's calls for ops 1401 to 1404, and run them strictly: a trap or a hand-off throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
const moduleCalls = new Map<number, number>();
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 1401 && op <= 1404) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};
const calls = (op: number): number => moduleCalls.get(op) ?? 0;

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

const SIZES: [number, number][] = [
  [0, 0],
  [1, 1],
  [1, 7],
  [7, 1],
  [3, 5],
  [8, 8],
  [17, 9],
  [33, 21],
  [64, 40],
];

type MaskKind = "on" | "off" | "checker" | "block" | "random" | "gradient";
const MASKS: MaskKind[] = ["on", "off", "checker", "block", "random", "gradient"];

function maskOf(w: number, h: number, kind: MaskKind, rnd: () => number): Mask {
  const m = newMask(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inBlock = x >= w / 4 && x < (3 * w) / 4 && y >= h / 4 && y < (3 * h) / 4;
      m.data[y * w + x] =
        kind === "on" ? 255 : kind === "off" ? 0 : kind === "checker" ? ((x + y) % 2 ? 255 : 0) : kind === "block" ? (inBlock ? 255 : 0) : kind === "random" ? (rnd() < 0.5 ? Math.floor(rnd() * 256) : 0) : Math.floor(((x + y) / (w + h)) * 255);
    }
  }
  return m;
}

type PictureKind = "noise" | "gradient" | "checker" | "clear" | "full" | "mixed";
const PICTURES: PictureKind[] = ["noise", "gradient", "checker", "clear", "full", "mixed"];

function picture(w: number, h: number, kind: PictureKind, rnd: () => number): Raster {
  const r = newRaster(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      for (let c = 0; c < 4; c++) {
        r.data[i + c] =
          kind === "noise"
            ? Math.floor(rnd() * 256)
            : kind === "gradient"
              ? Math.floor(((x + c * 7) / Math.max(1, w + 6)) * 255)
              : kind === "checker"
                ? (x + y) % 2
                  ? 230 - c * 40
                  : 20 + c * 50
                : kind === "clear"
                  ? c === 3
                    ? 0
                    : Math.floor(rnd() * 256)
                  : kind === "full"
                    ? c === 3
                      ? 255
                      : Math.floor(rnd() * 256)
                    : c === 3
                      ? Math.floor(rnd() * 256)
                      : Math.floor(rnd() * 256);
      }
    }
  }
  return r;
}

function sameBytes(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

function sameRaster(a: Raster, b: Raster): boolean {
  return a.width === b.width && a.height === b.height && sameBytes(a.data, b.data);
}

function sameMask(a: Mask, b: Mask): boolean {
  return a.width === b.width && a.height === b.height && sameBytes(a.data, b.data);
}

let maskCompared = 0;
let selCompared = 0;
let tintCompared = 0;
let settleCompared = 0;
for (const [w, h] of SIZES) {
  for (const mk of MASKS) {
    for (let seed = 1; seed <= 20; seed++) {
      const rnd = prng(seed * 77 + w * 9 + h + mk.length);
      const m = maskOf(w, h, mk, rnd);
      const before = calls(1401);
      const got = maskRaster(m);
      const want = maskRasterTs(m);
      if (calls(1401) > before) {
        maskCompared++;
        check(sameRaster(got, want), `maskRaster ${w}x${h} ${mk} seed=${seed}`);
      }
    }
  }
  for (const pk of PICTURES) {
    for (let seed = 1; seed <= 20; seed++) {
      const rnd = prng(seed * 131 + w * 5 + h * 3 + pk.length);
      const pic = picture(w, h, pk, rnd);
      const beforeSel = calls(1402);
      const gotSel = selectionMask(pic);
      const wantSel = selectionMaskTs(pic);
      if (calls(1402) > beforeSel) {
        selCompared++;
        check(sameMask(gotSel, wantSel), `selectionMask ${w}x${h} ${pk} seed=${seed}`);
      }
      const beforeTint = calls(1403);
      const gotTint = tintRaster(pic);
      const wantTint = tintRasterTs(pic);
      if (calls(1403) > beforeTint) {
        tintCompared++;
        check(sameRaster(gotTint, wantTint), `tintRaster ${w}x${h} ${pk} seed=${seed}`);
      }
      for (const erase of [0, 1, 37, 128, 254, 255, -5, 300, 12.5]) {
        const a = { width: w, height: h, data: new Uint8ClampedArray(pic.data) };
        const b = { width: w, height: h, data: new Uint8ClampedArray(pic.data) };
        const beforeSettle = calls(1404);
        settleStroke(a, erase);
        settleStrokeTs(b, erase);
        if (calls(1404) > beforeSettle) {
          settleCompared++;
          check(sameRaster(a, b), `settleStroke ${w}x${h} ${pk} erase=${erase} seed=${seed}`);
        }
      }
    }
  }
}
console.log(`maskRaster: ${maskCompared} compared through the module`);
console.log(`selectionMask: ${selCompared} compared through the module`);
console.log(`tintRaster: ${tintCompared} compared through the module`);
console.log(`settleStroke: ${settleCompared} compared through the module`);
check(maskCompared >= 1000, "maskRaster has at least 1,000 compared cases");
check(selCompared >= 1000, "selectionMask has at least 1,000 compared cases");
check(tintCompared >= 1000, "tintRaster has at least 1,000 compared cases");
check(settleCompared >= 1000, "settleStroke has at least 1,000 compared cases");

// timing: a made-up 1024 × 768 picture, best of three, warm
const W = 1024;
const H = 768;
const rndBig = prng(7);
const big = picture(W, H, "noise", rndBig);
const bigMask = maskOf(W, H, "random", rndBig);
function best(fn: () => unknown): number {
  fn();
  let b = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    fn();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
}
const timings: [string, number, number][] = [
  ["maskRaster", best(() => maskRasterTs(bigMask)), best(() => maskRaster(bigMask))],
  ["selectionMask", best(() => selectionMaskTs(big)), best(() => selectionMask(big))],
  ["tintRaster", best(() => tintRasterTs(big)), best(() => tintRaster(big))],
  [
    "settleStroke",
    best(() => settleStrokeTs({ width: W, height: H, data: new Uint8ClampedArray(big.data) }, 40)),
    best(() => settleStroke({ width: W, height: H, data: new Uint8ClampedArray(big.data) }, 40)),
  ],
];
for (const [name, ts, wa] of timings) console.log(`${name}, 1024 × 768: TS ${ts.toFixed(2)} ms, module ${wa.toFixed(2)} ms`);

for (const op of [1401, 1402, 1403, 1404]) check(calls(op) > 0, `op ${op} reached the module`);
check(failures === 0, "no failures");
console.log(failures === 0 ? "quick mask checks: all passed" : `quick mask checks: ${failures} failure(s)`);
if (failures > 0) process.exit(1);
