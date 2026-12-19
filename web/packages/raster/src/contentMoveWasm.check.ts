// Checks raster.wasm (rust/src/content_move.rs, module 12, ops 1201 to 1204) against the TypeScript bodies of
// contentMoveMath.ts (boxBlurTs, featherAlphaTs, blendPatchTs, movePatchBlendTs) on seeded made-up pictures, masks and
// alpha fields: sizes from 1 × 1 to 33 × 21 and odd ones, all-on, all-off, checkerboard, block, random and soft masks,
// noise, gradient, checkerboard, clear and full pictures, radii from -1 to 12, colours from 0 to 13, and offsets inside,
// at and past the picture. The routed exports run with wasm.strict, so a trap or a hand-off fails here rather than
// falling back, and every compared case must have reached the module. It then checks the refusals (a radius of
// Infinity, or above MAX_BLUR_RADIUS, throws in both bodies; a 0 × 0 picture finishes) and times both bodies on a
// made-up 1024 × 768 picture (best of three, warm). Run from web/:
//   npx tsx packages/raster/src/contentMoveWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { newRaster, type Mask, type Raster } from "./types.ts";
import {
  blendPatch,
  blendPatchTs,
  boxBlur,
  boxBlurTs,
  featherAlpha,
  featherAlphaTs,
  featherRadius,
  MAX_BLUR_RADIUS,
  movePatchBlend,
  movePatchBlendTs,
} from "./contentMoveMath.ts";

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

// count the module's calls for ops 1201 to 1204, and run them strictly: a trap or a hand-off throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
const moduleCalls = new Map<number, number>();
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 1201 && op <= 1204) {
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
  [1, 1],
  [1, 9],
  [9, 1],
  [2, 2],
  [3, 5],
  [8, 8],
  [17, 9],
  [33, 21],
  [40, 3],
  [25, 31],
];

type FieldKind = "unit" | "wild" | "zeros" | "ones" | "stripes";
const FIELDS: FieldKind[] = ["unit", "wild", "zeros", "ones", "stripes"];

/** An alpha field of n values (a Float32Array), made up. */
function field(n: number, kind: FieldKind, rnd: () => number): Float32Array {
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    a[i] = kind === "unit" ? rnd() : kind === "wild" ? rnd() * 2 - 0.5 : kind === "zeros" ? 0 : kind === "ones" ? 1 : Math.floor(i / 3) % 2 ? 1 : 0;
  }
  return a;
}

type MaskKind = "on" | "off" | "checker" | "block" | "random" | "soft";
const MASKS: MaskKind[] = ["on", "off", "checker", "block", "random", "soft"];

/** A made-up mask w × h of one kind. */
function maskOf(w: number, h: number, kind: MaskKind, rnd: () => number): Mask {
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const inBlock = x >= w / 4 && x < (3 * w) / 4 && y >= h / 4 && y < (3 * h) / 4;
      data[i] =
        kind === "on" ? 255 : kind === "off" ? 0 : kind === "checker" ? ((x + y) % 2 ? 255 : 0) : kind === "block" ? (inBlock ? 255 : 0) : kind === "random" ? (rnd() < 0.5 ? Math.floor(rnd() * 256) : 0) : Math.floor(rnd() * 256);
    }
  }
  return { width: w, height: h, data };
}

type PictureKind = "noise" | "gradient" | "checker" | "clear" | "full";
const PICTURES: PictureKind[] = ["noise", "gradient", "checker", "clear", "full"];

/** A made-up picture w × h of one kind, the colours and alpha 0 to 255. */
function picture(w: number, h: number, kind: PictureKind, rnd: () => number): Raster {
  const r = newRaster(w, h);
  const d = r.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = [0, 1, 2, 3].map((c) => {
        if (kind === "noise") return Math.floor(rnd() * 256);
        if (kind === "gradient") return Math.floor(((x + c * 7) / Math.max(1, w + 6)) * 255);
        if (kind === "checker") return (x + y) % 2 ? 230 - c * 40 : 20 + c * 50;
        if (kind === "clear") return c === 3 ? 0 : Math.floor(rnd() * 256);
        return c === 3 ? 255 : Math.floor(rnd() * 256);
      });
      d[i] = v[0];
      d[i + 1] = v[1];
      d[i + 2] = v[2];
      d[i + 3] = v[3];
    }
  }
  return r;
}

function sameField(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

function sameRaster(a: Raster, b: Raster): boolean {
  return a.width === b.width && a.height === b.height && sameField(a.data, b.data);
}

// ---- boxBlur (op 1201) -----------------------------------------------------------------------------------------------
let boxCompared = 0;
for (const [w, h] of SIZES) {
  for (const kind of FIELDS) {
    for (let seed = 1; seed <= 3; seed++) {
      const rnd = prng(seed * 97 + w * 13 + h);
      const src = field(w * h, kind, rnd);
      for (const r of [-2, 0, 1, 2, 3, 4, 5, 7, 9, 12]) {
        const before = calls(1201);
        const got = boxBlur(src, w, h, r);
        const want = boxBlurTs(src, w, h, r);
        if (calls(1201) > before) {
          boxCompared++;
          check(sameField(got, want), `boxBlur ${w}x${h} ${kind} r=${r} seed=${seed}`);
        }
      }
    }
  }
}
console.log(`boxBlur: ${boxCompared} compared through the module`);
check(boxCompared >= 1000, "boxBlur has at least 1,000 compared cases");

// ---- featherAlpha (op 1202) ------------------------------------------------------------------------------------------
let featherCompared = 0;
for (const [w, h] of SIZES) {
  for (const kind of MASKS) {
    for (let seed = 1; seed <= 2; seed++) {
      const rnd = prng(seed * 31 + w * 7 + h * 3);
      const m = maskOf(w, h, kind, rnd);
      for (const r of [-1, 0, 1, 2, 3, 4, 6, 8, 10, 12]) {
        const before = calls(1202);
        const got = featherAlpha(m, r);
        const want = featherAlphaTs(m, r);
        if (calls(1202) > before) {
          featherCompared++;
          check(sameField(got, want), `featherAlpha ${w}x${h} ${kind} r=${r} seed=${seed}`);
        }
      }
    }
  }
}
console.log(`featherAlpha: ${featherCompared} compared through the module`);
check(featherCompared >= 1000, "featherAlpha has at least 1,000 compared cases");

// ---- blendPatch (op 1203) --------------------------------------------------------------------------------------------
let blendCompared = 0;
for (const [w, h] of SIZES) {
  for (const pk of PICTURES) {
    for (const ak of ["mask", "wild", "unit"] as const) {
      const rnd = prng(w * 101 + h * 17 + pk.length * 5 + ak.length);
      const dst = picture(w, h, pk, rnd);
      const patch = picture(w, h, PICTURES[(PICTURES.indexOf(pk) + 1) % PICTURES.length], rnd);
      const alpha = ak === "mask" ? featherAlphaTs(maskOf(w, h, "random", rnd), 2) : field(w * h, ak, rnd);
      for (const r of [1, 2, 3, 5, 8, 12]) {
        for (const color of [0, 2.5, 5, 7.5, 10, -3, 13, 0.5]) {
          const before = calls(1203);
          const got = blendPatch(dst, patch, alpha, r, color);
          const want = blendPatchTs(dst, patch, alpha, r, color);
          if (calls(1203) > before) {
            blendCompared++;
            check(sameRaster(got, want), `blendPatch ${w}x${h} ${pk}/${ak} r=${r} color=${color}`);
          }
        }
      }
    }
  }
}
console.log(`blendPatch: ${blendCompared} compared through the module`);
check(blendCompared >= 1000, "blendPatch has at least 1,000 compared cases");

// ---- movePatchBlend (op 1204) ----------------------------------------------------------------------------------------
let moveCompared = 0;
for (const [w, h] of SIZES) {
  for (const pk of PICTURES) {
    for (const mk of MASKS) {
      const rnd = prng(w * 53 + h * 19 + pk.length * 3 + mk.length);
      const base = picture(w, h, pk, rnd);
      const src = picture(w, h, PICTURES[(PICTURES.indexOf(pk) + 2) % PICTURES.length], rnd);
      const mask = maskOf(w, h, mk, rnd);
      for (const [dx, dy] of [
        [0, 0],
        [1, 0],
        [-2, 3],
        [w, 0],
        [0, -h],
        [5, -7],
      ]) {
        for (const structure of [1, 4, 7]) {
          for (const color of [0, 10]) {
            const r = featherRadius(structure);
            const before = calls(1204);
            const got = movePatchBlend(base, src, mask, dx, dy, r, color);
            const want = movePatchBlendTs(base, src, mask, dx, dy, r, color);
            if (calls(1204) > before) {
              moveCompared++;
              check(sameRaster(got, want), `movePatchBlend ${w}x${h} ${pk}/${mk} d=${dx},${dy} s=${structure} c=${color}`);
            }
          }
        }
      }
    }
  }
}
console.log(`movePatchBlend: ${moveCompared} compared through the module`);
check(moveCompared >= 1000, "movePatchBlend has at least 1,000 compared cases");

// ---- refusals and empty pictures ---------------------------------------------------------------------------------------
function throws(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}
const srcSmall = field(12, "unit", prng(5));
const maskSmall = maskOf(4, 3, "block", prng(6));
const rasterSmall = picture(4, 3, "noise", prng(7));
const alphaSmall = field(12, "unit", prng(8));
check(throws(() => boxBlurTs(srcSmall, 4, 3, Infinity)), "boxBlurTs refuses an Infinity radius");
check(throws(() => boxBlur(srcSmall, 4, 3, Infinity)), "boxBlur refuses an Infinity radius");
check(throws(() => boxBlurTs(srcSmall, 4, 3, NaN)), "boxBlurTs refuses a NaN radius");
check(throws(() => boxBlur(srcSmall, 4, 3, MAX_BLUR_RADIUS + 1)), "boxBlur refuses a radius above MAX_BLUR_RADIUS");
check(throws(() => featherAlphaTs(maskSmall, Infinity)), "featherAlphaTs refuses an Infinity radius");
check(throws(() => featherAlpha(maskSmall, Infinity)), "featherAlpha refuses an Infinity radius");
check(throws(() => blendPatchTs(rasterSmall, rasterSmall, alphaSmall, MAX_BLUR_RADIUS, 0)), "blendPatchTs refuses a radius whose double passes the bound");
check(throws(() => blendPatch(rasterSmall, rasterSmall, alphaSmall, MAX_BLUR_RADIUS, 0)), "blendPatch refuses a radius whose double passes the bound");
check(throws(() => movePatchBlendTs(rasterSmall, rasterSmall, maskSmall, 1, 0, Infinity, 0)), "movePatchBlendTs refuses an Infinity radius");
check(throws(() => movePatchBlend(rasterSmall, rasterSmall, maskSmall, 1, 0, Infinity, 0)), "movePatchBlend refuses an Infinity radius");
check(boxBlur(new Float32Array(0), 0, 0, 3).length === 0, "boxBlur of a 0 × 0 picture is empty");
check(featherAlpha({ width: 0, height: 0, data: new Uint8Array(0) }, 4).length === 0, "featherAlpha of a 0 × 0 mask is empty");
const empty = newRaster(0, 0);
check(movePatchBlend(empty, empty, { width: 0, height: 0, data: new Uint8Array(0) }, 2, 2, 3, 5).data.length === 0, "movePatchBlend of a 0 × 0 picture is empty");
console.log("refusals and empty pictures: checked");

// ---- timing: a made-up 1024 × 768 picture, best of three, warm -------------------------------------------------------
const W = 1024;
const H = 768;
const bigRnd = prng(42);
const big = picture(W, H, "noise", bigRnd);
const bigSrc = picture(W, H, "gradient", bigRnd);
const bigMask: Mask = maskOf(W, H, "block", bigRnd);
const bigField = field(W * H, "unit", bigRnd);
const r = featherRadius(4);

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
  ["boxBlur (radius 4)", best(() => boxBlurTs(bigField, W, H, 4)), best(() => boxBlur(bigField, W, H, 4))],
  ["featherAlpha (radius 4)", best(() => featherAlphaTs(bigMask, r)), best(() => featherAlpha(bigMask, r))],
  ["blendPatch (radius 4)", best(() => blendPatchTs(big, bigSrc, bigField, r, 5)), best(() => blendPatch(big, bigSrc, bigField, r, 5))],
  ["movePatchBlend (radius 4)", best(() => movePatchBlendTs(big, bigSrc, bigMask, 37, -11, r, 5)), best(() => movePatchBlend(big, bigSrc, bigMask, 37, -11, r, 5))],
];
for (const [name, ts, wa] of timings) {
  console.log(`${name}, 1024 × 768: TS ${ts.toFixed(1)} ms, module ${wa.toFixed(1)} ms`);
}

for (const op of [1201, 1202, 1203, 1204]) check(calls(op) > 0, `op ${op} reached the module`);
check(failures === 0, "no failures");
console.log(failures === 0 ? "content move checks: all passed" : `content move checks: ${failures} failure(s)`);
if (failures > 0) process.exit(1);
