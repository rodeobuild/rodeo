// Checks raster.wasm (rust/src/paint_basic.rs, module 39, ops 3901 to 3904) against the TypeScript bodies in basicStroke.ts
// (brushDabsTs, pencilDabsTs, colourReplaceDabsTs, mixerDabsTs). Each mode's strokes go on made-up pictures of sizes 1 × 1,
// 1 × 9, 9 × 1, 2 × 2, 3 × 5, 17 × 9, 33 × 21 and 64 × 48, three pictures each, and once 512 × 512. A stroke is several
// batches (as the Paint tool sends a stroke: one batch a move), each of several dabs at points inside, on the edges and outside
// the picture, with sizes 1 to 50, hardness 0 to 100, Opacity, Flow and the Mode from every blend mode except dissolve, with
// and without a pixel selection. Both sides run the same strokes; every byte of the picture (Object.is), the coverage, the
// mixer's carried colour and paint, and the dirty box are compared after each batch. Every routed call runs with wasm.strict
// and must reach the module. Then it times a 100-dab and a 2,000-dab stroke on a made-up 2048 × 2048 picture, the TypeScript
// against the module (best of two, warm), for each mode. Run from web/:
//   npx tsx packages/raster/src/paint/basicStrokeWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { BLEND_MODES } from "../blend.ts";
import { wasm } from "../wasm.ts";
import { newMask, type Mask, type PixelRect, type Raster, type Rgb } from "../types.ts";
import { brushDabs, brushDabsTs, colourReplaceDabs, colourReplaceDabsTs, mixerDabs, mixerDabsTs, pencilDabs, pencilDabsTs, type MixerState } from "./basicStroke.ts";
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
  if (op >= 3901 && op <= 3904 && wasm.inUse()) {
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

const rnd = prng(20261221);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];

/** A made-up picture: noise with some clear and some edge pixels. */
function picture(w: number, h: number): Raster {
  const data = new Uint8ClampedArray(w * h * 4);
  const mood = int(0, 2);
  for (let i = 0; i < w * h; i++) {
    for (let c = 0; c < 3; c++) data[i * 4 + c] = mood === 0 ? int(0, 255) : mood === 1 ? int(100, 255) : int(0, 90);
    data[i * 4 + 3] = rnd() < 0.15 ? int(0, 255) : 255;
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

const SIZES: [number, number][] = [
  [1, 1],
  [1, 9],
  [9, 1],
  [2, 2],
  [3, 5],
  [17, 9],
  [33, 21],
  [64, 48],
];
const BRUSHES = [1, 3, 9, 19, 50];
const BLENDS = BLEND_MODES.map((m) => m.id).filter((id) => id !== "dissolve");
const HUE = ["hue", "saturation", "color", "luminosity"];

function rgb(): Rgb {
  return { r: int(0, 255), g: int(0, 255), b: int(0, 255) };
}

/** Points for one batch: inside, on the edges, and outside the picture. */
function points(w: number, h: number, n: number): Float64Array {
  const out = new Float64Array(n * 2);
  for (let k = 0; k < n; k++) {
    out[k * 2] = int(-3, w + 2) + (rnd() < 0.5 ? 0.5 : rnd() < 0.5 ? 0.25 : 0);
    out[k * 2 + 1] = int(-3, h + 2) + (rnd() < 0.5 ? 0.5 : 0);
  }
  return out;
}

let compared = 0;
const perMode = new Map<string, number>();

/** One stroke's two sides: the same batches go to the TypeScript body and to the routed call, and both are compared after each. */
function strokeCase(name: string, w: number, h: number, batches: number, run: (ts: PaintStroke, mod: PaintStroke, batch: number) => { ts: () => void; mod: () => void; same?: () => boolean }, before: Raster, sel: Mask | null): void {
  const ts: PaintStroke = { raster: copyRaster(before), before: copyRaster(before), mask: sel, dirty: null, state: {} };
  const mod: PaintStroke = { raster: copyRaster(before), before: copyRaster(before), mask: sel, dirty: null, state: {} };
  for (let k = 0; k < batches; k++) {
    const calls = run(ts, mod, k);
    calls.ts();
    calls.mod();
    compared++;
    perMode.set(name, (perMode.get(name) ?? 0) + 1);
    const label = `${name} ${w}×${h} batch ${k} selection ${sel !== null}`;
    check(sameBytes(ts.raster.data, mod.raster.data), `${label}: picture bytes`);
    check(sameBox(ts.dirty, mod.dirty), `${label}: dirty box ${JSON.stringify(ts.dirty)} vs ${JSON.stringify(mod.dirty)}`);
    const tc = ts.state.cover as Float32Array | undefined;
    const mc = mod.state.cover as Float32Array | undefined;
    check((tc === undefined) === (mc === undefined) && (tc === undefined || sameBytes(tc, mc!)), `${label}: coverage`);
    if (calls.same) check(calls.same(), `${label}: carried colour and paint`);
  }
}

// ---- Brush, Pencil, Colour Replacement and Mixer on the small pictures -----------------------------------

const samples: [number, number][] = [...SIZES, [512, 512]];
for (const [w, h] of samples) {
  const reps = w === 512 ? 1 : 3;
  for (let rep = 0; rep < reps; rep++) {
    const before = picture(w, h);
    const sel = rnd() < 0.5 ? selection(w, h) : null;
    const size = pick(BRUSHES);
    const hardness = int(0, 100);
    const opacity = int(0, 100);
    const flow = int(0, 100);
    const mode = pick(BLENDS);
    const fg = rgb();
    strokeCase("brush", w, h, 4, (ts, mod) => {
      const pts = points(w, h, int(1, 6));
      const o = { size: rnd() < 0.7 ? size : pick(BRUSHES), hardness, opacity, flow, mode, fg };
      return { ts: () => brushDabsTs(ts, pts, o), mod: () => brushDabs(mod, pts, o) };
    }, before, sel);
    strokeCase("pencil", w, h, 4, (ts, mod) => {
      const pts = points(w, h, int(1, 6));
      const o = { size: int(1, 12), opacity, mode, colour: fg };
      return { ts: () => pencilDabsTs(ts, pts, o), mod: () => pencilDabs(mod, pts, o) };
    }, before, sel);
    // Colour Replacement: the sample is a pixel of the picture, as the editor takes it at the press
    const sx = int(0, w - 1);
    const sy = int(0, h - 1);
    const si = (sy * w + sx) * 4;
    const sample: [number, number, number, number] = [before.data[si], before.data[si + 1], before.data[si + 2], before.data[si + 3]];
    strokeCase("colourreplace", w, h, 3, (ts, mod) => {
      const pts = points(w, h, int(1, 6));
      const o = { size: pick(BRUSHES), hardness: int(0, 100), tolerance: int(0, 100), mode: pick(HUE) as "hue", fg, sample };
      return { ts: () => colourReplaceDabsTs(ts, pts, o), mod: () => colourReplaceDabs(mod, pts, o) };
    }, before, sel);
    // Mixer: each side carries its own state; the first batch starts it from the foreground
    const mixOpts = { size: pick(BRUSHES), hardness, wet: int(0, 100), mix: int(0, 100) };
    const mixStart = { carry: [fg.r, fg.g, fg.b], paint: int(0, 100) / 100 };
    const tsMix: MixerState = { carry: [...mixStart.carry], paint: mixStart.paint };
    const modMix: MixerState = { carry: [...mixStart.carry], paint: mixStart.paint };
    strokeCase("mixer", w, h, 4, (ts, mod) => {
      const pts = points(w, h, int(1, 6));
      return {
        ts: () => mixerDabsTs(ts, pts, mixOpts, tsMix),
        mod: () => mixerDabs(mod, pts, mixOpts, modMix),
        same: () => sameBytes(tsMix.carry, modMix.carry) && Object.is(tsMix.paint, modMix.paint),
      };
    }, before, sel);
  }
}


// ---- Timing: a drag of 100 and of 2,000 dabs on 2048 × 2048, the TypeScript against the module: as one call for the whole
// drag, and as moves of 3 dabs each (one call a move, the way the Paint tool sends them). Warm, best of two.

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
/** A straight drag from (200, 200) to (1800, 1800), n dabs evenly along it. */
function drag(n: number): Float64Array {
  const p = new Float64Array(n * 2);
  for (let k = 0; k < n; k++) {
    const t = n === 1 ? 0 : k / (n - 1);
    p[k * 2] = 200 + 1600 * t;
    p[k * 2 + 1] = 200 + 1600 * t;
  }
  return p;
}
const fresh = (): PaintStroke => ({ raster: copyRaster(big), before: big, mask: null, dirty: null, state: {} });
const fg: Rgb = { r: 10, g: 200, b: 30 };
const brushOpts = { size: 30, hardness: 50, opacity: 80, flow: 60, mode: "normal", fg };
const pencilOpts = { size: 6, opacity: 100, mode: "normal", colour: fg };
const sp = (900 * BIG + 900) * 4;
const sample: [number, number, number, number] = [big.data[sp], big.data[sp + 1], big.data[sp + 2], 255];
const replaceOpts = { size: 30, hardness: 100, tolerance: 30, mode: "color" as const, fg, sample };
const mixOpts = { size: 30, hardness: 0, wet: 50, mix: 50 };
type Run = (s: PaintStroke, pts: Float64Array, m: MixerState) => void;
const runs: [string, Run, Run][] = [
  ["brush", (s, p) => brushDabsTs(s, p, brushOpts), (s, p) => brushDabs(s, p, brushOpts)],
  ["pencil", (s, p) => pencilDabsTs(s, p, pencilOpts), (s, p) => pencilDabs(s, p, pencilOpts)],
  ["colourreplace", (s, p) => colourReplaceDabsTs(s, p, replaceOpts), (s, p) => colourReplaceDabs(s, p, replaceOpts)],
  ["mixer", (s, p, m) => mixerDabsTs(s, p, mixOpts, m), (s, p, m) => mixerDabs(s, p, mixOpts, m)],
];
const newMixer = (): MixerState => ({ carry: [10, 200, 30], paint: 1 });
for (const n of [100, 2000]) {
  const pts = drag(n);
  for (const [name, ts, mod] of runs) {
    const whole = (run: Run): number => time(() => run(fresh(), pts, newMixer()));
    const moves = (run: Run): number =>
      time(() => {
        const s = fresh();
        const m = newMixer();
        for (let k = 0; k < n; k += 3) run(s, pts.subarray(k * 2, Math.min(n, k + 3) * 2), m);
      });
    console.log(`${name} ${n} dabs on ${BIG}×${BIG}: one call TypeScript ${whole(ts).toFixed(1)} ms, module ${whole(mod).toFixed(1)} ms; moves of 3 dabs TypeScript ${moves(ts).toFixed(1)} ms, module ${moves(mod).toFixed(1)} ms`);
  }
}

check(moduleCalls > 0, "the module was called");
console.log(`compared ${compared} batches (${[...perMode].map(([k, v]) => `${k} ${v}`).join(", ")}); module calls ${moduleCalls}`);
if (failures > 0) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("basic strokes: every byte, coverage, dirty box and mixer state the same");
