// Checks raster.wasm (rust/src/paint_erase.rs, module 40, ops 4001 to 4003) against the TypeScript bodies in eraseStroke.ts
// (eraserDabsTs, bgEraserDabsTs, magicEraserClickTs). Eraser strokes (round, pencil and block tips; Erase to History on and
// off with a made-up history picture; Opacity, Flow, Hardness and selections) and Background Eraser strokes (Tolerance,
// Hardness, contiguous and discontiguous, Protect Foreground, selections) go on made-up pictures of sizes 1 × 1, 1 × 9,
// 9 × 1, 2 × 2, 3 × 5, 17 × 9, 33 × 21 and 64 × 48, three pictures each, and once 512 × 512; each stroke is several batches
// with dabs inside, on the edges and outside the picture. Magic Eraser clicks go on the same pictures (tolerance 0 to 255,
// anti-alias, contiguous, Opacity, selections), clicks inside and outside. Every byte (Object.is), the coverage and the
// dirty box are compared after each batch. Every routed call runs with wasm.strict and must reach the module. Then it times
// a drag of 100 and of 2,000 eraser dabs and of Background Eraser dabs on 2048 × 2048 (one call for the drag, and moves of 3
// dabs), and one Magic Eraser click, the TypeScript against the module (warm, best of two). Run from web/:
//   npx tsx packages/raster/src/paint/eraseStrokeWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import { newMask, type Mask, type PixelRect, type Raster, type Rgb } from "../types.ts";
import {
  bgEraserDabs,
  bgEraserDabsTs,
  eraserDabs,
  eraserDabsTs,
  magicEraserClick,
  magicEraserClickTs,
  type BgEraserOpts,
  type EraseTip,
  type EraserOpts,
  type MagicEraserOpts,
} from "./eraseStroke.ts";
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
  if (op >= 4001 && op <= 4003 && wasm.inUse()) {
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
const TIPS: EraseTip[] = ["round", "hard", "square"];

function points(w: number, h: number, n: number): number[] {
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    out.push(int(-3, w + 2) + (rnd() < 0.5 ? 0.5 : rnd() < 0.5 ? 0.25 : 0));
    out.push(int(-3, h + 2) + (rnd() < 0.5 ? 0.5 : 0));
  }
  return out;
}

let compared = 0;
const perMode = new Map<string, number>();

/** One stroke's two sides, batch by batch: each side's state is its own; the module side is compared after each batch. */
function strokeCase(name: string, w: number, h: number, batches: number, before: Raster, sel: Mask | null, run: (ts: PaintStroke, mod: PaintStroke, k: number) => { ts: () => void; mod: () => void }): void {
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
    // a cover that was never made is the same as one of zeros (a stroke with no dab on the picture makes none)
    const sz = ts.raster.width * ts.raster.height;
    check(sameBytes(tc ?? new Float32Array(sz), mc ?? new Float32Array(sz)), `${label}: coverage`);
  }
}

const samples: [number, number][] = [...SIZES, [512, 512]];
for (const [w, h] of samples) {
  const reps = w === 512 ? 1 : 3;
  for (let rep = 0; rep < reps; rep++) {
    const before = picture(w, h);
    const sel = rnd() < 0.5 ? selection(w, h) : null;
    const history = copyRaster(picture(w, h));
    const size = pick(BRUSHES);
    const hardness = int(0, 100);
    const useHistory = rnd() < 0.5;
    strokeCase("eraser", w, h, 4, before, sel, (ts, mod) => {
      const pts = points(w, h, int(1, 6));
      const tip = pick(TIPS);
      const o: EraserOpts = { size: rnd() < 0.7 ? size : pick(BRUSHES), hardness, opacity: int(0, 100), flow: int(0, 100), tip, history: useHistory ? history : null };
      return { ts: () => eraserDabsTs(ts, pts, o), mod: () => eraserDabs(mod, pts, o) };
    }, );
    strokeCase("bgeraser", w, h, 4, before, sel, (ts, mod) => {
      const pts = points(w, h, int(1, 6));
      const fg: Rgb = { r: int(0, 255), g: int(0, 255), b: int(0, 255) };
      const o: BgEraserOpts = { size: pick(BRUSHES), hardness: int(0, 100), tolerance: int(0, 100), discontiguous: rnd() < 0.4, protect: rnd() < 0.4, fg };
      return { ts: () => bgEraserDabsTs(ts, pts, o), mod: () => bgEraserDabs(mod, pts, o) };
    });
    // Magic Eraser: clicks, one per batch, inside and outside the picture
    for (let k = 0; k < 4; k++) {
      const x = int(-2, w + 1) + 0.5;
      const y = int(-2, h + 1) + 0.25;
      const o: MagicEraserOpts = { tolerance: int(0, 255), antiAlias: rnd() < 0.5, contiguous: rnd() < 0.5, opacity: int(0, 100) };
      const label = `magic ${w}×${h} click ${k} at ${x},${y} tolerance ${o.tolerance} selection ${sel !== null}`;
      const tsS: PaintStroke = { raster: copyRaster(before), before: copyRaster(before), mask: sel, dirty: null, state: {} };
      const modS: PaintStroke = { raster: copyRaster(before), before: copyRaster(before), mask: sel, dirty: null, state: {} };
      magicEraserClickTs(tsS, x, y, o);
      magicEraserClick(modS, x, y, o);
      compared++;
      perMode.set("magic", (perMode.get("magic") ?? 0) + 1);
      check(sameBytes(tsS.raster.data, modS.raster.data), `${label}: picture bytes`);
      check(sameBox(tsS.dirty, modS.dirty), `${label}: dirty box ${JSON.stringify(tsS.dirty)} vs ${JSON.stringify(modS.dirty)}`);
    }
  }
}

// ---- Timing: 2048 × 2048, a drag of 100 and of 2,000 dabs (one call for the drag, and moves of 3 dabs), and a click ----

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
function drag(n: number): number[] {
  const p: number[] = [];
  for (let k = 0; k < n; k++) {
    const t = n === 1 ? 0 : k / (n - 1);
    p.push(200 + 1600 * t, 200 + 1600 * t);
  }
  return p;
}
const freshBig = (): PaintStroke => ({ raster: copyRaster(big), before: big, mask: null, dirty: null, state: {} });
const eraserOpts: EraserOpts = { size: 30, hardness: 50, opacity: 80, flow: 60, tip: "round", history: null };
const bgOpts: BgEraserOpts = { size: 30, hardness: 100, tolerance: 40, discontiguous: false, protect: false, fg: { r: 10, g: 200, b: 30 } };
for (const n of [100, 2000]) {
  const pts = drag(n);
  const runs: [string, (s: PaintStroke, p: number[]) => void, (s: PaintStroke, p: number[]) => void][] = [
    ["eraser", (s, p) => eraserDabsTs(s, p, eraserOpts), (s, p) => eraserDabs(s, p, eraserOpts)],
    ["bgeraser", (s, p) => bgEraserDabsTs(s, p, bgOpts), (s, p) => bgEraserDabs(s, p, bgOpts)],
  ];
  for (const [name, ts, mod] of runs) {
    const whole = (run: (s: PaintStroke, p: number[]) => void): number => time(() => run(freshBig(), pts));
    const moves = (run: (s: PaintStroke, p: number[]) => void): number =>
      time(() => {
        const s = freshBig();
        for (let k = 0; k < n; k += 3) run(s, pts.slice(k * 2, Math.min(n, k + 3) * 2));
      });
    console.log(`${name} ${n} dabs on ${BIG}×${BIG}: one call TypeScript ${whole(ts).toFixed(1)} ms, module ${whole(mod).toFixed(1)} ms; moves of 3 dabs TypeScript ${moves(ts).toFixed(1)} ms, module ${moves(mod).toFixed(1)} ms`);
  }
}
const magicOpts: MagicEraserOpts = { tolerance: 32, antiAlias: true, contiguous: true, opacity: 100 };
console.log(`magic click on ${BIG}×${BIG}: TypeScript ${time(() => magicEraserClickTs(freshBig(), 700, 700, magicOpts)).toFixed(1)} ms, module ${time(() => magicEraserClick(freshBig(), 700, 700, magicOpts)).toFixed(1)} ms`);

check(moduleCalls > 0, "the module was called");
console.log(`compared ${compared} strokes and clicks (${[...perMode].map(([k, v]) => `${k} ${v}`).join(", ")}); module calls ${moduleCalls}`);
if (failures > 0) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("erasers: every byte, coverage and dirty box the same");
