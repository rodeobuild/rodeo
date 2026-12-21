// Checks raster.wasm (rust/src/paint_retouch.rs, module 42, ops 4201 and 4202) against the TypeScript bodies in retouchStroke.ts
// (artHistoryDabsTs, stampDabsTs). Each mode's strokes go on made-up pictures of sizes 1 × 1, 1 × 9, 9 × 1, 2 × 2, 3 × 5,
// 17 × 9, 33 × 21 and 64 × 48, three pictures each, and once 512 × 512. A stroke is several batches (as the Paint tool sends a
// stroke: one batch a move), each of several dabs at points inside, on the edges and outside the picture, with sizes 1 to 50,
// hardness 0 to 100, Opacity, Flow, the Mode from every blend mode except dissolve, the Art History Brush's area, length and
// turn, the clone offset (inside and outside the picture, whole and fractional), and with and without a pixel selection. The
// stamps cover Clone Stamp (a source picture at a made-up offset), Pattern Stamp (a repeating tile, aligned and not, with and
// without Impressionist's jitter) and History Brush (the picture as it was). Both sides run the same strokes; every byte of the
// picture (Object.is), the coverage, the Art History Brush's seed and the dirty box are compared after each batch. Every routed
// call runs with wasm.strict and must reach the module. Then it times a 100-dab stroke (one call, and moves of 3 dabs) and a
// 2,000-dab stroke on a made-up 2048 × 2048 picture, the TypeScript against the module (best of two, warm), for each mode.
// Run from web/:
//   npx tsx packages/raster/src/paint/retouchStrokeWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { BLEND_MODES } from "../blend.ts";
import { wasm } from "../wasm.ts";
import { newMask, type Mask, type PixelRect, type Raster } from "../types.ts";
import { artHistoryDabs, artHistoryDabsTs, stampDabs, stampDabsTs, type ArtOpts, type StampOpts, type StampSource } from "./retouchStroke.ts";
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
const OPS = new Set([4201, 4202]);
callWasm.call = (op: number, input: unknown): unknown => {
  if (OPS.has(op) && wasm.inUse()) {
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

const rnd = prng(20261222);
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

/** A made-up pattern tile: a small picture that repeats, with clear and edge pixels. */
function tile(w: number, h: number): Raster {
  return picture(w, h);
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
const ART_AREAS = [1, 4, 10, 50, 200];
const ART_STYLES = [
  { length: 6, turn: 0 },
  { length: 10, turn: 0 },
  { length: 16, turn: 0 },
  { length: 0, turn: 0 },
  { length: 10, turn: 0.35 },
];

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
    check(Object.is(ts.state.seed, mod.state.seed), `${label}: seed ${String(ts.state.seed)} vs ${String(mod.state.seed)}`);
    if (calls.same) check(calls.same(), `${label}: carried state`);
  }
}

// ---- Art History Brush and the three stamps on the small pictures and once 512 × 512 --------------------------------------

const samples: [number, number][] = [...SIZES, [512, 512]];
for (const [w, h] of samples) {
  const reps = w === 512 ? 1 : 3;
  for (let rep = 0; rep < reps; rep++) {
    const before = picture(w, h);
    const hist = picture(w, h);
    const sel = rnd() < 0.5 ? selection(w, h) : null;

    // Art History Brush: the source is the history or the picture itself, as the editor's begin picks it
    const artSrc = rnd() < 0.5 ? hist : before;
    const style = pick(ART_STYLES);
    const artOpts: ArtOpts = { size: pick(BRUSHES), area: pick(ART_AREAS), opacity: int(0, 100) / 100, length: style.length, turn: style.turn };
    strokeCase("arthistory", w, h, 3, (ts, mod) => {
      const pts = points(w, h, int(1, 5));
      return { ts: () => artHistoryDabsTs(ts, artSrc, pts, artOpts), mod: () => artHistoryDabs(mod, artSrc, pts, artOpts) };
    }, before, sel);

    // Clone Stamp: a source picture read at an offset (whole or fractional, inside and outside the picture)
    const cloneSrc = picture(w, h);
    const cdx = int(-w - 2, w + 2);
    const cdy = int(-h - 2, h + 2);
    const cloneOpts: StampOpts = { size: pick(BRUSHES), hardness: int(0, 100), opacity: int(0, 100), flow: int(0, 100), mode: pick(BLENDS) };
    const cloneSource: StampSource = { raster: cloneSrc, dx: cdx, dy: cdy, wrap: false };
    strokeCase("clone", w, h, 4, (ts, mod) => {
      const pts = points(w, h, int(1, 6));
      return { ts: () => stampDabsTs(ts, pts, cloneSource, cloneOpts), mod: () => stampDabs(mod, pts, cloneSource, cloneOpts) };
    }, before, sel);

    // Pattern Stamp: a tile that repeats, read aligned (a whole offset) or not (a fractional one), with and without jitter
    const pat = tile(int(1, 24), int(1, 24));
    const aligned = rnd() < 0.5;
    const pdx = aligned ? 0 : -(rnd() * w);
    const pdy = aligned ? 0 : -(rnd() * h);
    const patSource: StampSource = { raster: pat, dx: pdx, dy: pdy, wrap: true, jitter: rnd() < 0.5 ? 3 : undefined };
    const patOpts: StampOpts = { size: pick(BRUSHES), hardness: int(0, 100), opacity: int(0, 100), flow: int(0, 100), mode: pick(BLENDS) };
    strokeCase("pattern", w, h, 4, (ts, mod) => {
      const pts = points(w, h, int(1, 6));
      return { ts: () => stampDabsTs(ts, pts, patSource, patOpts), mod: () => stampDabs(mod, pts, patSource, patOpts) };
    }, before, sel);

    // History Brush: the picture as it was, at no offset
    const histSource: StampSource = { raster: hist, dx: 0, dy: 0, wrap: false };
    const histOpts: StampOpts = { size: pick(BRUSHES), hardness: int(0, 100), opacity: int(0, 100), flow: int(0, 100), mode: pick(BLENDS) };
    strokeCase("history", w, h, 4, (ts, mod) => {
      const pts = points(w, h, int(1, 6));
      return { ts: () => stampDabsTs(ts, pts, histSource, histOpts), mod: () => stampDabs(mod, pts, histSource, histOpts) };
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
const bigTile = tile(16, 16);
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
const artOpt: ArtOpts = { size: 30, area: 50, opacity: 0.8, length: 10, turn: 0.35 };
const cloneSource: StampSource = { raster: big, dx: -150, dy: 60, wrap: false };
const cloneOpt: StampOpts = { size: 30, hardness: 0, opacity: 80, flow: 60, mode: "normal" };
const patSource: StampSource = { raster: bigTile, dx: 0, dy: 0, wrap: true, jitter: 3 };
const patOpt: StampOpts = { size: 30, hardness: 0, opacity: 100, flow: 100, mode: "normal" };
const histSource: StampSource = { raster: big, dx: 0, dy: 0, wrap: false };
type Run = (s: PaintStroke, pts: Float64Array) => void;
const runs: [string, Run, Run][] = [
  ["arthistory", (s, p) => artHistoryDabsTs(s, big, p, artOpt), (s, p) => artHistoryDabs(s, big, p, artOpt)],
  ["clone", (s, p) => stampDabsTs(s, p, cloneSource, cloneOpt), (s, p) => stampDabs(s, p, cloneSource, cloneOpt)],
  ["pattern", (s, p) => stampDabsTs(s, p, patSource, patOpt), (s, p) => stampDabs(s, p, patSource, patOpt)],
  ["history", (s, p) => stampDabsTs(s, p, histSource, cloneOpt), (s, p) => stampDabs(s, p, histSource, cloneOpt)],
];
for (const n of [100, 2000]) {
  const pts = drag(n);
  for (const [name, ts, mod] of runs) {
    const whole = (run: Run): number => time(() => run(fresh(), pts));
    const moves = (run: Run): number =>
      time(() => {
        const s = fresh();
        for (let k = 0; k < n; k += 3) run(s, pts.subarray(k * 2, Math.min(n, k + 3) * 2));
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
console.log("retouch strokes (art history, clone, pattern, history): every byte, coverage, seed and dirty box the same");
