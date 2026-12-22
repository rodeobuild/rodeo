// Checks raster.wasm (rust/src/paint_tone.rs, module 43, ops 4301 to 4305) against the TypeScript bodies in toneStroke.ts
// (blurDabsTs, sharpenDabsTs, smudgeDabsTs, toneDabsTs, spongeDabsTs). Each brush's strokes go on made-up pictures of sizes
// 1 × 1, 1 × 9, 9 × 1, 2 × 2, 3 × 5, 17 × 9, 33 × 21 and 64 × 48, three pictures each, and once 512 × 512. A stroke is several
// batches (as the Paint tool sends a stroke: one batch a move), each of several dabs at points inside, on the edges and outside
// the picture, with sizes 1 to 50, hardness 0 to 100, Strength, Exposure and Flow from 0 to 100, every Range, Blur's blend mode
// from every blend mode except dissolve, Protect Detail and Protect Tones and Vibrance on and off, Dodge and Burn, Sponge's
// Saturate and Desaturate, and with and without a pixel selection. Smudge's carried colour is kept by each side and compared.
// Both sides run the same strokes; every byte of the picture (Object.is), the coverage, the carried colour and the dirty box are
// compared after each batch. Every routed call runs with wasm.strict and must reach the module. Then it times a 100-dab stroke
// (one call, and moves of 3 dabs) and a 2,000-dab stroke on a made-up 2048 × 2048 picture, the TypeScript against the module
// (best of two, warm), for each brush. Run from web/:
//   npx tsx packages/raster/src/paint/toneStrokeWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { BLEND_MODES } from "../blend.ts";
import { wasm } from "../wasm.ts";
import { newMask, type Mask, type PixelRect, type Raster } from "../types.ts";
import { blurDabs, blurDabsTs, sharpenDabs, sharpenDabsTs, smudgeDabs, smudgeDabsTs, spongeDabs, spongeDabsTs, toneDabs, toneDabsTs, type SmudgeOpts } from "./toneStroke.ts";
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
let heldKeyCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 4301 && op <= 4305 && wasm.inUse()) {
    moduleCalls++;
    if (Array.isArray(input) && input[1] instanceof Float64Array) heldKeyCalls++;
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
const RANGES = ["shadows", "midtones", "highlights"];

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
    if (calls.same) check(calls.same(), `${label}: carried state`);
  }
}

// ---- The six brushes on the small pictures and once 512 × 512 ----------------------------------------------------------

const samples: [number, number][] = [...SIZES, [512, 512]];
for (const [w, h] of samples) {
  const reps = w === 512 ? 1 : 3;
  for (let rep = 0; rep < reps; rep++) {
    const before = picture(w, h);
    const sel = rnd() < 0.5 ? selection(w, h) : null;
    const size = pick(BRUSHES);
    const hardness = int(0, 100);
    const strength = int(0, 100);

    strokeCase("blur", w, h, 3, (ts, mod) => {
      const pts = points(w, h, int(1, 6));
      const o = { size: rnd() < 0.7 ? size : pick(BRUSHES), hardness, strength, mode: pick(BLENDS) };
      return { ts: () => blurDabsTs(ts, pts, o), mod: () => blurDabs(mod, pts, o) };
    }, before, sel);

    const protect = rnd() < 0.5;
    strokeCase("sharpen", w, h, 3, (ts, mod) => {
      const pts = points(w, h, int(1, 6));
      const o = { size, hardness, strength, protect };
      return { ts: () => sharpenDabsTs(ts, pts, o), mod: () => sharpenDabs(mod, pts, o) };
    }, before, sel);

    // Smudge carries its colour along the stroke: each side keeps its own, starting from the same colour
    const smudgeStart = [int(0, 255), int(0, 255), int(0, 255)];
    const tsCarry = [...smudgeStart];
    const modCarry = [...smudgeStart];
    const smudgeOpts: SmudgeOpts = { size, hardness, strength };
    strokeCase("smudge", w, h, 4, (ts, mod) => {
      const pts = points(w, h, int(1, 6));
      return {
        ts: () => smudgeDabsTs(ts, pts, smudgeOpts, tsCarry),
        mod: () => smudgeDabs(mod, pts, smudgeOpts, modCarry),
        same: () => sameBytes(tsCarry, modCarry),
      };
    }, before, sel);

    const range = pick(RANGES);
    const exposure = int(0, 100);
    const toneProtect = rnd() < 0.5;
    const burn = rnd() < 0.5;
    strokeCase(burn ? "burn" : "dodge", w, h, 3, (ts, mod) => {
      const pts = points(w, h, int(1, 6));
      const o = { size, hardness, range, exposure, protect: toneProtect, burn };
      return { ts: () => toneDabsTs(ts, pts, o), mod: () => toneDabs(mod, pts, o) };
    }, before, sel);

    const saturate = rnd() < 0.5;
    const flow = int(0, 100);
    const vibrance = rnd() < 0.5;
    strokeCase("sponge", w, h, 3, (ts, mod) => {
      const pts = points(w, h, int(1, 6));
      const o = { size, hardness, saturate, flow, vibrance };
      return { ts: () => spongeDabsTs(ts, pts, o), mod: () => spongeDabs(mod, pts, o) };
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
const blurO = { size: 30, hardness: 50, strength: 50, mode: "normal" };
const sharpenO = { size: 30, hardness: 50, strength: 50, protect: true };
const smudgeO: SmudgeOpts = { size: 30, hardness: 50, strength: 50 };
const toneO = { size: 30, hardness: 50, range: "midtones", exposure: 50, protect: true, burn: false };
const spongeO = { size: 30, hardness: 50, saturate: false, flow: 50, vibrance: true };
type Run = (s: PaintStroke, pts: Float64Array, carry: number[]) => void;
const runs: [string, Run, Run][] = [
  ["blur", (s, p) => blurDabsTs(s, p, blurO), (s, p) => blurDabs(s, p, blurO)],
  ["sharpen", (s, p) => sharpenDabsTs(s, p, sharpenO), (s, p) => sharpenDabs(s, p, sharpenO)],
  ["smudge", (s, p, c) => smudgeDabsTs(s, p, smudgeO, c), (s, p, c) => smudgeDabs(s, p, smudgeO, c)],
  ["dodge", (s, p) => toneDabsTs(s, p, toneO), (s, p) => toneDabs(s, p, toneO)],
  ["sponge", (s, p) => spongeDabsTs(s, p, spongeO), (s, p) => spongeDabs(s, p, spongeO)],
];
for (const n of [100, 2000]) {
  const pts = drag(n);
  for (const [name, ts, mod] of runs) {
    const whole = (run: Run): number => time(() => run(fresh(), pts, [10, 200, 30]));
    const moves = (run: Run): number =>
      time(() => {
        const s = fresh();
        const carry = [10, 200, 30];
        for (let k = 0; k < n; k += 3) run(s, pts.subarray(k * 2, Math.min(n, k + 3) * 2), carry);
      });
    console.log(`${name} ${n} dabs on ${BIG}×${BIG}: one call TypeScript ${whole(ts).toFixed(1)} ms, module ${whole(mod).toFixed(1)} ms; moves of 3 dabs TypeScript ${moves(ts).toFixed(1)} ms, module ${moves(mod).toFixed(1)} ms`);
  }
}

// ---- A module restart in the middle of a stroke ------------------------------------------------------------------------
// The module is started afresh after the fourth batch of an eight-batch stroke on 64 × 48: what it held (the start picture,
// under the key the stroke sends) is gone, so the next batch's key answers -1, the picture is held again, and the batch is
// asked once more. Every batch is compared with the TypeScript as above, and the held-key calls before and after are counted.
// Smudge, Dodge, Burn and Sponge read no start picture: their restart only checks that nothing else was lost.
{
  const RW = 64;
  const RH = 48;
  for (const [name, ts, mod] of runs) {
    const before = picture(RW, RH);
    const tsS: PaintStroke = { raster: copyRaster(before), before: copyRaster(before), mask: null, dirty: null, state: {} };
    const modS: PaintStroke = { raster: copyRaster(before), before: copyRaster(before), mask: null, dirty: null, state: {} };
    const tsC = [40, 120, 200];
    const modC = [40, 120, 200];
    let keyedBefore = 0;
    let keyedAfter = 0;
    for (let k = 0; k < 8; k++) {
      if (k === 4) await wasm.use(bytes);
      const pts = points(RW, RH, 12);
      const keyed0 = heldKeyCalls;
      ts(tsS, pts, tsC);
      mod(modS, pts, modC);
      if (k < 4) keyedBefore += heldKeyCalls - keyed0;
      else keyedAfter += heldKeyCalls - keyed0;
      const label = `${name} restart batch ${k}`;
      check(sameBytes(tsS.raster.data, modS.raster.data), `${label}: picture bytes`);
      check(sameBox(tsS.dirty, modS.dirty), `${label}: dirty box`);
      check(sameBytes(tsC, modC), `${label}: carried colour`);
    }
    // Blur and Sharpen read the start picture (by key once it is held); the other four read none, so they restart with no key.
    if (name === "blur" || name === "sharpen") check(keyedBefore > 0 && keyedAfter > 0, `${name}: the start picture was held on both sides of the restart (${keyedBefore}, ${keyedAfter})`);
    console.log(`restart ${name}: start picture sent by key ${keyedBefore} batches before, ${keyedAfter} after the restart; picture, dirty box and carried colour compared after each of 8 batches`);
  }
}

check(moduleCalls > 0, "the module was called");
console.log(`compared ${compared} batches (${[...perMode].map(([k, v]) => `${k} ${v}`).join(", ")}); module calls ${moduleCalls}`);
if (failures > 0) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("tone brushes (blur, sharpen, smudge, dodge, burn, sponge): every byte, coverage, carried colour and dirty box the same");
