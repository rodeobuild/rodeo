// Checks geom.wasm's bounds passes (../rust/src/bounds.rs, module 50: packShownBoxes op 5000, touchMask op 5001) against
// boundsIndex.ts's TypeScript bodies, on seeded made-up drawings: no objects, one object, drawings of 100,000 objects,
// zero-size and inverted boxes, huge and tiny coordinates, clips that crop to nothing, windows that touch box edges
// exactly. Every answer is taken with wasm.strict (no fallback), so a trap or a hand-off fails the check. Then times a
// 100,000-object cull (pack and touch) and the TypeScript bodies on the same drawing. Run from web/:
//   npx tsx packages/geom/src/boundsIndexWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { packShownBoxes, packShownBoxesTs, touchMask, touchMaskTs } from "./boundsIndex.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** A coordinate: mostly ordinary, sometimes exact integers (for touching edges), huge, tiny or zero. */
function coord(rnd: () => number): number {
  const c = rnd();
  if (c < 0.1) return 0;
  if (c < 0.3) return Math.floor(rnd() * 21) - 10;
  if (c < 0.4) return (rnd() - 0.5) * 2e300;
  if (c < 0.5) return (rnd() - 0.5) * 2e-300;
  return (rnd() - 0.5) * 2e4;
}

/** A box: its low corner from `coord`, its size sometimes zero, sometimes negative (inverted), otherwise ordinary. */
function box(rnd: () => number, out: Float64Array, k: number): void {
  const x0 = coord(rnd);
  const y0 = coord(rnd);
  const s = rnd();
  const w = s < 0.15 ? 0 : s < 0.25 ? -Math.abs(coord(rnd)) : Math.abs(coord(rnd)) * 0.5;
  const h = rnd() < 0.15 ? 0 : rnd() < 0.2 ? -Math.abs(coord(rnd)) : Math.abs(coord(rnd)) * 0.5;
  out[k] = x0;
  out[k + 1] = y0;
  out[k + 2] = x0 + w;
  out[k + 3] = y0 + h;
}

interface Drawing {
  readonly has: Float64Array;
  readonly boxes: Float64Array;
  readonly clipOn: Float64Array;
  readonly clips: Float64Array;
}

/** A made-up drawing of n objects: some without a box, some clipped (the clip sometimes a box that crops to nothing). */
function drawing(rnd: () => number, n: number): Drawing {
  const has = new Float64Array(n);
  const boxes = new Float64Array(n * 4);
  const clipOn = new Float64Array(n);
  const clips = new Float64Array(n * 4);
  for (let i = 0; i < n; i++) {
    has[i] = rnd() < 0.9 ? 1 : 0;
    box(rnd, boxes, 4 * i);
    clipOn[i] = rnd() < 0.3 ? 1 : 0;
    box(rnd, clips, 4 * i);
    if (rnd() < 0.05) {
      // a clip far away, so the crop is empty
      clips[4 * i] = 1e9;
      clips[4 * i + 2] = 1e9 + 1;
    }
  }
  return { has, boxes, clipOn, clips };
}

function sameNums(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// ---- packShownBoxes (op 5000) ----
let packCases = 0;
let packNonEmpty = 0;
function checkPack(d: Drawing, what: string): void {
  const ts = packShownBoxesTs(d.has, d.boxes, d.clipOn, d.clips);
  const out = wasm.strict(5000, [d.has, d.boxes, d.clipOn, d.clips]) as [Float64Array, Float64Array];
  packCases++;
  if (ts.kept.length > 0) packNonEmpty++;
  check(sameNums(out[0], ts.kept), `pack kept, ${what}`);
  check(sameNums(out[1], ts.boxes), `pack boxes, ${what}`);
  const viaWrapper = packShownBoxes(d.has, d.boxes, d.clipOn, d.clips);
  check(sameNums(viaWrapper.kept, ts.kept) && sameNums(viaWrapper.boxes, ts.boxes), `pack wrapper, ${what}`);
}

// ---- touchMask (op 5001) ----
let touchCases = 0;
let touchHits = 0;
function checkTouch(boxes: Float64Array, r: { x0: number; y0: number; x1: number; y1: number }, what: string): void {
  const ts = touchMaskTs(boxes, r);
  const out = wasm.strict(5001, [boxes, Float64Array.of(r.x0, r.y0, r.x1, r.y1)]) as ArrayLike<number>;
  touchCases++;
  for (let i = 0; i < ts.length; i++) touchHits += ts[i];
  check(sameNums(out, ts), `touch, ${what}`);
  const viaWrapper = touchMask(boxes, r);
  check(sameNums(viaWrapper, ts), `touch wrapper, ${what}`);
}

const rnd = prng(20261219);

// the edge cases
checkPack({ has: new Float64Array(0), boxes: new Float64Array(0), clipOn: new Float64Array(0), clips: new Float64Array(0) }, "empty");
checkTouch(new Float64Array(0), { x0: 0, y0: 0, x1: 1, y1: 1 }, "empty touch");
const one = drawing(rnd, 1);
checkPack(one, "one object");
checkTouch(one.boxes, { x0: -1e9, y0: -1e9, x1: 1e9, y1: 1e9 }, "one object, a window round everything");

// seeded drawings: 2,000 of each op, of sizes from 0 to 60, with windows at random and on the box edges
for (let c = 0; c < 2000; c++) {
  const n = c % 25 === 0 ? 0 : 1 + Math.floor(rnd() * 60);
  const d = drawing(rnd, n);
  checkPack(d, `drawing ${c} of ${n}`);
  const r = { x0: coord(rnd), y0: coord(rnd), x1: 0, y1: 0 };
  r.x1 = r.x0 + Math.abs(coord(rnd));
  r.y1 = r.y0 + Math.abs(coord(rnd));
  if (c % 3 === 0 && n > 0) {
    // a window whose edges are the first box's edges exactly
    r.x0 = d.boxes[0];
    r.y0 = d.boxes[1];
    r.x1 = d.boxes[2];
    r.y1 = d.boxes[3];
  }
  checkTouch(d.boxes, r, `drawing ${c} of ${n}`);
}

// a drawing of 100,000 objects, the cull's size
const big = drawing(prng(7), 100000);
checkPack(big, "100,000 objects");
checkTouch(big.boxes, { x0: -500, y0: -500, x1: 500, y1: 500 }, "100,000 objects, a window");

// ---- timing: 100,000 objects, best of nine warm calls, TypeScript against the module ----
function best(f: () => unknown): number {
  let b = Infinity;
  for (let i = 0; i < 9; i++) {
    const t0 = performance.now();
    f();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
}
const window = { x0: -500, y0: -500, x1: 500, y1: 500 };
const packTs = best(() => packShownBoxesTs(big.has, big.boxes, big.clipOn, big.clips));
const packWasm = best(() => wasm.strict(5000, [big.has, big.boxes, big.clipOn, big.clips]));
const touchTs = best(() => touchMaskTs(big.boxes, window));
const touchWasm = best(() => wasm.strict(5001, [big.boxes, Float64Array.of(window.x0, window.y0, window.x1, window.y1)]));
console.log(`pack 100,000 objects: TypeScript ${packTs.toFixed(3)} ms, module ${packWasm.toFixed(3)} ms`);
console.log(`touch 100,000 objects: TypeScript ${touchTs.toFixed(3)} ms, module ${touchWasm.toFixed(3)} ms`);

check(packCases >= 1000 && touchCases >= 1000, "at least 1,000 cases per op");
console.log(`pack: ${packCases} drawings (${packNonEmpty} non-empty); touch: ${touchCases} windows (${touchHits} object hits)`);
console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
process.exit(failures === 0 ? 0 : 1);
