// Checks raster.wasm (the Rust in ../rust, module 3: inpaint.rs) against inpaint.ts's TypeScript bodies: the same bytes
// from inpaint (the fill, with its random patch search) and healBlend, on seeded made-up pictures and holes of many
// shapes and sizes, and on the option values the editor passes (patch sizes, seeds, reach, samples, texture on and
// off). Run from web/:
//   npx tsx packages/raster/src/inpaintWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { newMask, newRaster, cloneRaster, type Mask, type Raster } from "./types.ts";
import { healBlend, healBlendTs, inpaint, inpaintTs, type InpaintOpts } from "./inpaint.ts";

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
const rnd = prng(31337);
const int = (n: number): number => Math.floor(rnd() * n);

/** a made-up picture: a diagonal gradient with noise and a few flat blocks */
function randPicture(w: number, h: number): Raster {
  const r = newRaster(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const flat = (x >> 3) % 2 === 0 && (y >> 3) % 3 === 0;
      r.data[o] = flat ? 200 : ((x + y) * 255) / Math.max(1, w + h - 2) + int(30);
      r.data[o + 1] = flat ? 30 : (x * 255) / Math.max(1, w - 1);
      r.data[o + 2] = int(256);
      r.data[o + 3] = rnd() < 0.05 ? 0 : 255;
    }
  }
  return r;
}

/** a hole of a given shape: a rectangle, a disc, a single pixel, a strip on the edge, or the whole picture */
function holeOf(w: number, h: number, shape: "rect" | "disc" | "pixel" | "edge" | "all"): Mask {
  const m = newMask(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let on: boolean;
      if (shape === "rect") on = x >= w / 4 && x < (3 * w) / 4 && y >= h / 4 && y < (3 * h) / 4;
      else if (shape === "disc") on = (x - w / 2) ** 2 + (y - h / 2) ** 2 <= (Math.min(w, h) / 4) ** 2;
      else if (shape === "pixel") on = x === Math.floor(w / 2) && y === Math.floor(h / 2);
      else if (shape === "edge") on = x < Math.max(1, Math.floor(w / 5));
      else on = true;
      m.data[y * w + x] = on ? 255 : 0;
    }
  }
  return m;
}

function firstDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return 0;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return i;
  return -1;
}

/** Compares the module (strict: a fallback or a trap fails) with the TypeScript body, by the bytes they leave. */
function compareFill(what: string, src: Raster, hole: Mask, opts: InpaintOpts): void {
  cases++;
  const seedOpt = opts.seed ?? 1;
  let got: Uint8Array;
  try {
    got = wasm.strict(301, [new Uint8Array(src.data.buffer, src.data.byteOffset, src.data.length), src.width, src.height, hole.data, opts.patch ?? 9, seedOpt, opts.reach ?? null, opts.samples ?? 12, opts.texture === true]) as Uint8Array;
  } catch (e) {
    check(false, `${what}: the module threw ${e instanceof Error ? e.message : String(e)}`);
    return;
  }
  const t = cloneRaster(src);
  inpaintTs(t, hole, opts);
  const i = firstDiff(got, t.data);
  if (i !== -1) check(false, `${what}: differs at ${i} (${got[i]} against ${t.data[i]})`);
  else check(true, what);
}

function compareBlend(what: string, src: Raster, dst: Raster, mask: Mask): void {
  cases++;
  let got: Uint8Array;
  try {
    got = wasm.strict(302, [new Uint8Array(src.data.buffer, src.data.byteOffset, src.data.length), new Uint8Array(dst.data.buffer, dst.data.byteOffset, dst.data.length), mask.data, dst.width, dst.height]) as Uint8Array;
  } catch (e) {
    check(false, `${what}: the module threw ${e instanceof Error ? e.message : String(e)}`);
    return;
  }
  const t = healBlendTs(src, dst, mask).data;
  const i = firstDiff(got, t);
  if (i !== -1) check(false, `${what}: differs at ${i} (${got[i]} against ${t[i]})`);
  else check(true, what);
}

// ---- inpaint: shapes and sizes, with the default options -----------------------------------------------------------

const SIZES: readonly (readonly [number, number])[] = [
  [1, 1],
  [2, 3],
  [5, 5],
  [17, 9],
  [40, 30],
  [64, 48],
];
const SHAPES = ["rect", "disc", "pixel", "edge", "all"] as const;
for (const [w, h] of SIZES) {
  const src = randPicture(w, h);
  for (const shape of SHAPES) {
    compareFill(`inpaint ${w}×${h} ${shape} hole, defaults`, src, holeOf(w, h, shape), {});
  }
}

// ---- inpaint: the options the editor passes -------------------------------------------------------------------------

{
  const src = randPicture(48, 36);
  const hole = holeOf(48, 36, "disc");
  for (const patch of [3, 4, 5, 9, 15, 25, 31]) {
    compareFill(`inpaint 48×36 patch ${patch}`, src, hole, { patch });
  }
  for (const seed of [0, 1, 7, -3, 4294967301, 123456789]) {
    compareFill(`inpaint 48×36 seed ${seed}`, src, hole, { seed });
  }
  for (const reach of [0, 3, 12, 40]) {
    compareFill(`inpaint 48×36 reach ${reach}`, src, hole, { reach });
  }
  for (const samples of [1, 3, 12, 64, 100]) {
    compareFill(`inpaint 48×36 samples ${samples}`, src, hole, { samples });
  }
  compareFill("inpaint 48×36 texture", src, hole, { texture: true });
  compareFill("inpaint 48×36 texture with a rectangle", src, holeOf(48, 36, "rect"), { texture: true, patch: 5 });
  // a random hole: scattered pixels, as a stroke leaves them
  const scatter = newMask(48, 36);
  for (let p = 0; p < scatter.data.length; p++) scatter.data[p] = rnd() < 0.3 ? 255 : 0;
  for (const seed of [1, 2]) compareFill(`inpaint 48×36 scattered hole seed ${seed}`, src, scatter, { seed });
}

// a random picture and holes, several seeds
for (let trial = 0; trial < 12; trial++) {
  const w = 3 + int(40);
  const h = 3 + int(30);
  const src = randPicture(w, h);
  const hole = newMask(w, h);
  const x0 = int(w);
  const y0 = int(h);
  const bw = 1 + int(Math.max(1, w - x0));
  const bh = 1 + int(Math.max(1, h - y0));
  for (let y = y0; y < Math.min(h, y0 + bh); y++) for (let x = x0; x < Math.min(w, x0 + bw); x++) hole.data[y * w + x] = 255;
  compareFill(`inpaint random ${w}×${h} hole ${bw}×${bh} at ${x0},${y0} trial ${trial}`, src, hole, { seed: trial + 1, patch: 5 + 2 * (trial % 4) });
}

// ---- healBlend ------------------------------------------------------------------------------------------------------

for (const [w, h] of SIZES) {
  const src = randPicture(w, h);
  const dst = randPicture(w, h);
  dst.data.forEach((_, i) => (dst.data[i] = (dst.data[i]! * 7 + i) & 255));
  for (const shape of ["rect", "disc", "pixel", "edge", "all"] as const) {
    compareBlend(`healBlend ${w}×${h} ${shape}`, src, dst, holeOf(w, h, shape));
  }
  compareBlend(`healBlend ${w}×${h} no mask`, src, dst, newMask(w, h));
}
{
  // a mask with soft values, as a brush leaves them
  const w = 60;
  const h = 44;
  const src = randPicture(w, h);
  const dst = randPicture(w, h);
  const soft = newMask(w, h);
  for (let p = 0; p < soft.data.length; p++) soft.data[p] = int(256);
  compareBlend("healBlend 60×44 soft mask", src, dst, soft);
}

// ---- the routed exports agree with their TypeScript bodies ----------------------------------------------------------

{
  const src = randPicture(32, 24);
  const hole = holeOf(32, 24, "rect");
  const a = cloneRaster(src);
  inpaint(a, hole, { seed: 3 });
  const b = cloneRaster(src);
  inpaintTs(b, hole, { seed: 3 });
  const i = firstDiff(a.data, b.data);
  cases++;
  check(i === -1, "inpaint (routed) 32×24 rect");
  const dst = randPicture(32, 24);
  const hb = healBlend(src, dst, hole);
  const hbt = healBlendTs(src, dst, hole);
  cases++;
  check(firstDiff(hb.data, hbt.data) === -1, "healBlend (routed) 32×24 rect");
  // a hole of the wrong size is still an error, from the TypeScript
  let threw = false;
  try {
    inpaint(src, newMask(3, 3), {});
  } catch {
    threw = true;
  }
  check(threw, "a hole of the wrong size throws, as the TypeScript does");
}

// ---- timing: a 200 × 200 hole in a 2048 × 2048 picture --------------------------------------------------------------

{
  const w = 2048;
  const h = 2048;
  const src = randPicture(w, h);
  const hole = newMask(w, h);
  for (let y = 900; y < 1100; y++) for (let x = 900; x < 1100; x++) hole.data[y * w + x] = 255;
  const time = (f: () => void): number => {
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  const tsMs = time(() => inpaintTs(cloneRaster(src), hole, { seed: 1 }));
  const wasmMs = time(() => wasm.strict(301, [new Uint8Array(src.data.buffer, src.data.byteOffset, src.data.length), w, h, hole.data, 9, 1, null, 12, false]));
  console.log(`inpaint 2048×2048 with a 200×200 hole (one run each): TypeScript ${tsMs.toFixed(1)} ms, module ${wasmMs.toFixed(1)} ms`);
  check(true, "timings printed");
}

console.log(`${cases} cases compared`);
console.log(failures === 0 ? "inpaintWasm.check: all checks passed" : `inpaintWasm.check: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
