// Checks raster.wasm (the Rust in ../../rust, module 8: mask.rs, ops 806 to 808) against select/ops.ts's TypeScript
// bodies quickDabTs, brushDabTs and solidFillTs, on seeded made-up pictures and masks: pictures of flat blocks and
// noise with transparent pixels, sizes from 1×1 to 513×257, dabs at the edges and off the picture, radii below a pixel
// and past the picture, hardness 0 to 1 and outside it, values 0 to 255, every blend mode but dissolve, opacities 0,
// 0.5, 1 and past them, coverage null or a mask, and preserve on and off. The check counts the module's calls for ops
// 806 to 808 and runs them with wasm.strict, so a trap or a hand-off fails rather than falling back. Run from web/:
//   npx tsx packages/raster/src/select/dabWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { BLEND_MODES, type BlendMode } from "../blend.ts";
import { wasm } from "../wasm.ts";
import { newMask, newRaster, type Mask, type Raster } from "../types.ts";
import { brushDab, brushDabTs, quickDab, quickDabTs, solidFill, solidFillTs } from "./ops.ts";

let failures = 0;
let cases = 0;
let moduleCalls = 0;
const counted = new Map<number, number>();
function check(ok: boolean, what: string): void {
  if (!ok) {
    failures++;
    console.log(`FAIL ${what}`);
  }
}

const bytes = readFileSync(new URL("../../raster.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "raster.wasm starts");
console.log(`raster.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// count the module's calls for ops 806 to 808, and run them strictly: a trap or a hand-off throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 806 && op <= 808) {
    moduleCalls++;
    counted.set(op, (counted.get(op) ?? 0) + 1);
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
const rnd = prng(806);
const int = (n: number): number => Math.floor(rnd() * n);

/** a made-up picture: flat blocks in a few colours, some noise, and transparent pixels */
function picture(w: number, h: number): Raster {
  const r = newRaster(w, h);
  const palette = [
    [200, 40, 40],
    [30, 160, 60],
    [20, 40, 220],
    [240, 230, 90],
  ];
  const blocks = 1 + int(5);
  for (let b = 0; b < blocks; b++) {
    const c = palette[int(palette.length)];
    const x0 = int(w);
    const y0 = int(h);
    const x1 = x0 + int(w - x0 + 1);
    const y1 = y0 + int(h - y0 + 1);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * w + x) * 4;
        r.data[i] = c[0];
        r.data[i + 1] = c[1];
        r.data[i + 2] = c[2];
        r.data[i + 3] = 255;
      }
    }
  }
  for (let p = 0; p < w * h; p++) {
    const i = p * 4;
    if (rnd() < 0.1) for (let k = 0; k < 3; k++) r.data[i + k] = int(256);
    if (rnd() < 0.05) r.data[i + 3] = 0;
    else if (r.data[i + 3] === 0 && rnd() < 0.5) r.data[i + 3] = 255;
  }
  return r;
}

/** a made-up mask: solid blobs and noise, so edges, holes and islands all occur */
function maskOf(w: number, h: number): Mask {
  const m = newMask(w, h);
  for (let p = 0; p < w * h; p++) m.data[p] = rnd() < 0.5 ? (rnd() < 0.8 ? 255 : int(256)) : 0;
  return m;
}

function same(what: string, a: ArrayLike<number>, b: ArrayLike<number>): void {
  cases++;
  let i = -1;
  if (a.length !== b.length) i = 0;
  for (let p = 0; i === -1 && p < a.length; p++) if (a[p] !== b[p]) i = p;
  check(i === -1, `${what}${i === -1 ? "" : ` differs at ${i} (${a[i]} against ${b[i]})`}`);
}

const sizes: [number, number][] = [
  [1, 1],
  [2, 3],
  [5, 1],
  [17, 9],
  [64, 33],
  [127, 65],
  [513, 257],
];

// ---- quickDab ------------------------------------------------------------------------------------------------------

for (const [w, h] of sizes) {
  const src = picture(w, h);
  for (let k = 0; k < 14; k++) {
    const cx = k === 0 ? 0 : k === 1 ? w - 1 : (rnd() * 1.4 - 0.2) * w;
    const cy = k === 0 ? 0 : k === 1 ? h - 1 : (rnd() * 1.4 - 0.2) * h;
    const radius = [0, 0.2, 0.5, 1, 3, 8, 40][int(7)];
    const add = rnd() < 0.5;
    const base = maskOf(w, h);
    const a = newMask(w, h);
    a.data.set(base.data);
    const b = newMask(w, h);
    b.data.set(base.data);
    quickDab(src, a, cx, cy, radius, add);
    quickDabTs(src, b, cx, cy, radius, add);
    same(`quickDab ${w}×${h} at (${cx.toFixed(2)}, ${cy.toFixed(2)}) r ${radius} add ${add}`, a.data, b.data);
  }
}

// ---- brushDab ------------------------------------------------------------------------------------------------------

for (const [w, h] of sizes) {
  for (let k = 0; k < 14; k++) {
    const cx = k === 0 ? 0 : (rnd() * 1.4 - 0.2) * w;
    const cy = k === 0 ? 0 : (rnd() * 1.4 - 0.2) * h;
    const radius = [0, 0.2, 0.5, 1, 4, 30][int(6)];
    const value = [0, 255, 128, 37][int(4)];
    const hardness = [0, 0.6, 1, 0.3, 2, -1][int(6)];
    const base = maskOf(w, h);
    const a = newMask(w, h);
    a.data.set(base.data);
    const b = newMask(w, h);
    b.data.set(base.data);
    brushDab(a, cx, cy, radius, value, hardness);
    brushDabTs(b, cx, cy, radius, value, hardness);
    same(`brushDab ${w}×${h} at (${cx.toFixed(2)}, ${cy.toFixed(2)}) r ${radius} value ${value} hardness ${hardness}`, a.data, b.data);
  }
}

// ---- solidFill -----------------------------------------------------------------------------------------------------

const modes: BlendMode[] = BLEND_MODES.map((m) => m.id).filter((id): id is BlendMode => id !== "dissolve");
for (const [w, h] of sizes) {
  for (const mode of modes) {
    for (const preserve of [false, true]) {
      for (const opacity of [1, 0.5, 0, 1.5]) {
        const src = picture(w, h);
        const cover = rnd() < 0.5 ? null : maskOf(w, h);
        const rgb = { r: int(256), g: int(256), b: int(256) };
        const a = picture(w, h);
        const b = newRaster(w, h);
        b.data.set(a.data);
        solidFill(src, a, cover, rgb, opacity, mode, preserve);
        solidFillTs(src, b, cover, rgb, opacity, mode, preserve);
        same(`solidFill ${w}×${h} ${mode} opacity ${opacity} preserve ${preserve} coverage ${cover ? "mask" : "none"}`, a.data, b.data);
      }
    }
  }
}

// the module was called for every routed case
check(counted.get(806) !== undefined && counted.get(807) !== undefined && counted.get(808) !== undefined, "the module ran ops 806, 807 and 808");
console.log(`module calls: ${moduleCalls} (806 ${counted.get(806) ?? 0}, 807 ${counted.get(807) ?? 0}, 808 ${counted.get(808) ?? 0})`);
console.log(`cases: ${cases}`);
console.log(failures === 0 ? `ok, ${cases} cases agree with the TypeScript bodies` : `${failures} failures`);
if (failures > 0) process.exitCode = 1;
