// Checks raster.wasm (rust/src/paint_fill.rs, module 41, ops 4101 and 4102) against the TypeScript bodies in fillStroke.ts
// (bucketClickTs, gradientDragTs). Paint Bucket clicks (tolerance 0 to 255, anti-alias, contiguous, opacity, blend modes,
// selections, clicks inside and outside the picture) and Gradient drags (all five shapes, all four colour sets, reverse,
// dither, opacity, blend modes, selections, zero-length drags) go on made-up pictures of sizes 1 × 1, 1 × 9, 9 × 1, 2 × 2,
// 3 × 5, 17 × 9, 33 × 21 and 64 × 48, three pictures each, and once 512 × 512. Every byte (Object.is) and the dirty box are
// compared after each call. Dissolve is random, so it is not compared; it runs in TypeScript by design. Then it times a
// whole-picture gradient and a bucket click on 2048 × 2048 (the TypeScript against the module, warm, best of two). Run from web/:
//   node --expose-gc --import tsx packages/raster/src/paint/fillStrokeWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { BLEND_MODES, type BlendMode } from "../blend.ts";
import { wasm } from "../wasm.ts";
import { newMask, type Mask, type PixelRect, type Raster, type Rgb } from "../types.ts";
import { bucketClick, bucketClickTs, gradientDrag, gradientDragTs, type BucketOpts, type GradientColours, type GradientOpts, type GradientShape } from "./fillStroke.ts";
import type { PaintStroke } from "./paintBatch.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../../raster.wasm", import.meta.url));
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 4101 && op <= 4102 && wasm.inUse()) {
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

await wasm.use(bytes);
check(wasm.inUse(), "raster.wasm starts");
console.log(`raster.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const rnd = prng(20261223);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];
const modes: BlendMode[] = BLEND_MODES.map((m) => m.id).filter((id): id is BlendMode => id !== "dissolve");
const SHAPES: GradientShape[] = ["linear", "radial", "angle", "reflected", "diamond"];
const COLOURS: GradientColours[] = ["fgbg", "fgclear", "bw", "spectrum"];

function picture(w: number, h: number): Raster {
  const data = new Uint8ClampedArray(w * h * 4);
  const mood = int(0, 2);
  for (let i = 0; i < w * h; i++) {
    for (let c = 0; c < 3; c++) data[i * 4 + c] = mood === 0 ? int(0, 255) : mood === 1 ? int(100, 255) : int(0, 90);
    data[i * 4 + 3] = rnd() < 0.3 ? int(0, 255) : 255;
  }
  return { width: w, height: h, data };
}

function selection(w: number, h: number): Mask {
  const m = newMask(w, h);
  const mood = int(0, 2);
  for (let p = 0; p < w * h; p++) m.data[p] = mood === 0 ? 255 : mood === 1 ? (rnd() < 0.5 ? 0 : 255) : int(0, 255);
  return m;
}

function copyRaster(r: Raster): Raster {
  return { width: r.width, height: r.height, data: new Uint8ClampedArray(r.data) };
}

function sameBytes(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

function sameBox(a: PixelRect | null, b: PixelRect | null): boolean {
  if (a === null || b === null) return a === b;
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

function rgb(): Rgb {
  return { r: int(0, 255), g: int(0, 255), b: int(0, 255) };
}

/** Runs one call on a fresh copy of the picture for each side, compares the pictures and the dirty boxes. */
function compare(label: string, before: Raster, sel: Mask | null, run: (s: PaintStroke, module: boolean) => void): void {
  const ts: PaintStroke = { raster: copyRaster(before), before: copyRaster(before), mask: sel, dirty: null, state: {} };
  const mod: PaintStroke = { raster: copyRaster(before), before: copyRaster(before), mask: sel, dirty: null, state: {} };
  run(ts, false);
  run(mod, true);
  compared++;
  perKind.set(label.split(" ")[0], (perKind.get(label.split(" ")[0]) ?? 0) + 1);
  check(sameBytes(ts.raster.data, mod.raster.data), `${label}: picture bytes`);
  check(sameBox(ts.dirty, mod.dirty), `${label}: dirty box ${JSON.stringify(ts.dirty)} vs ${JSON.stringify(mod.dirty)}`);
}

let compared = 0;
const perKind = new Map<string, number>();

const samples: [number, number][] = [
  [1, 1],
  [1, 9],
  [9, 1],
  [2, 2],
  [3, 5],
  [17, 9],
  [33, 21],
  [64, 48],
];
for (const [w, h] of [...samples, [512, 512] as [number, number]]) {
  const reps = w === 512 ? 1 : 3;
  for (let rep = 0; rep < reps; rep++) {
    const before = picture(w, h);
    const sel = rnd() < 0.5 ? selection(w, h) : null;
    for (let k = 0; k < 4; k++) {
      // Paint Bucket: a click inside or outside the picture
      const x = int(-2, w + 1) + 0.5;
      const y = int(-2, h + 1) + 0.25;
      const o: BucketOpts = { tolerance: int(0, 255), antiAlias: rnd() < 0.5, contiguous: rnd() < 0.5, opacity: int(0, 100), mode: pick(modes), fg: rgb() };
      compare(`bucket ${w}×${h} at ${x},${y} tolerance ${o.tolerance} mode ${o.mode} selection ${sel !== null}`, before, sel, (s, mod) => {
        if (mod) bucketClick(s, x, y, o);
        else bucketClickTs(s, x, y, o);
      });
      // Gradient Tool: a drag between two points, sometimes zero-length
      const gx0 = int(-3, w + 2) + 0.5;
      const gy0 = int(-3, h + 2) + 0.5;
      const zero = rnd() < 0.1;
      const gx1 = zero ? gx0 : int(-3, w + 2) + 0.25;
      const gy1 = zero ? gy0 : int(-3, h + 2) + 0.75;
      const g: GradientOpts = {
        shape: pick(SHAPES),
        colours: pick(COLOURS),
        reverse: rnd() < 0.4,
        dither: rnd() < 0.5,
        opacity: int(0, 100),
        mode: pick(modes),
        fg: rgb(),
        bg: rgb(),
      };
      compare(`gradient ${w}×${h} ${g.shape} ${g.colours} mode ${g.mode} dither ${g.dither} selection ${sel !== null}`, before, sel, (s, mod) => {
        if (mod) gradientDrag(s, gx0, gy0, gx1, gy1, g);
        else gradientDragTs(s, gx0, gy0, gx1, gy1, g);
      });
    }
  }
}

// ---- Timing: 2048 × 2048, a whole-picture gradient and a bucket click ----

function time(fn: () => void): number {
  let best = Infinity;
  for (let r = 0; r < 2; r++) {
    const t0 = performance.now();
    fn();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}

const BIG = 2048;
const big = picture(BIG, BIG);
const freshBig = (): PaintStroke => ({ raster: copyRaster(big), before: big, mask: null, dirty: null, state: {} });
const gOpts: GradientOpts = { shape: "radial", colours: "fgbg", reverse: false, dither: true, opacity: 80, mode: "normal", fg: { r: 10, g: 200, b: 30 }, bg: { r: 200, g: 20, b: 90 } };
const bOpts: BucketOpts = { tolerance: 32, antiAlias: true, contiguous: true, opacity: 100, mode: "normal", fg: { r: 10, g: 200, b: 30 } };
console.log(
  `gradient on ${BIG}×${BIG}: TypeScript ${time(() => gradientDragTs(freshBig(), 100, 100, 1900, 1200, gOpts)).toFixed(1)} ms, module ${time(() => gradientDrag(freshBig(), 100, 100, 1900, 1200, gOpts)).toFixed(1)} ms`,
);
console.log(
  `bucket click on ${BIG}×${BIG}: TypeScript ${time(() => bucketClickTs(freshBig(), 700, 700, bOpts)).toFixed(1)} ms, module ${time(() => bucketClick(freshBig(), 700, 700, bOpts)).toFixed(1)} ms`,
);

check(moduleCalls > 0, "the module was called");
console.log(`compared ${compared} calls (${[...perKind].map(([k, v]) => `${k} ${v}`).join(", ")}); module calls ${moduleCalls}`);
if (failures > 0) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("fills: every byte and dirty box the same");
