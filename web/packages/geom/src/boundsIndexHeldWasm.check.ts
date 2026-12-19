// Checks the held layers of geom.wasm's bounds passes (../rust/src/bounds.rs, ops 5004 to 5007): a layer's packed boxes
// (and pick flags) kept in the module under a key, and the touch and pick answers by key, against boundsIndex.ts's
// TypeScript bodies, on seeded made-up layers (empty, one object, inverted and zero-size boxes, huge and tiny
// coordinates, every flag combination). Covers: first use (held on the spot, read back with wasm.strict), a rebuild
// under a new key with the old one dropped, a dropped key, a key never held, a module started afresh between calls
// (wasm.use(null) then wasm.use(bytes)), 1,000 layers held and dropped (wasm.held() back to its base), and timings at
// 100,000 objects: by key, the copying op, and TypeScript. Run from web/:
//   npx tsx packages/geom/src/boundsIndexHeldWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { dropHeldLayer, newHeldKey, pickMask, pickMaskTs, touchMask, touchMaskTs, watchHeldLayer } from "./boundsIndex.ts";

let failures = 0;
let cases = 0;
function check(ok: boolean, what: string): void {
  cases++;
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

/** Four numbers at k: a low corner, and a size that is sometimes zero or negative (inverted). */
function fillBox(rnd: () => number, out: Float64Array, k: number): void {
  const x0 = coord(rnd);
  const y0 = coord(rnd);
  const w = rnd() < 0.15 ? 0 : (rnd() - 0.2) * 1500;
  const h = rnd() < 0.15 ? 0 : (rnd() - 0.2) * 1500;
  out[k] = x0;
  out[k + 1] = y0;
  out[k + 2] = x0 + w;
  out[k + 3] = y0 + h;
}

interface Layer {
  /** four numbers an object (the cull's packed boxes) */
  readonly boxes: Float64Array;
  /** eight numbers an object: the clip box, then the geometry box (the pick bounds) */
  readonly pickBoxes: Float64Array;
  /** the pick flags, 0 to 31 (every kind and bit combination) */
  readonly flags: Float64Array;
}

function makeLayer(seed: number, n: number): Layer {
  const rnd = prng(seed);
  const boxes = new Float64Array(4 * n);
  const pickBoxes = new Float64Array(8 * n);
  const flags = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    fillBox(rnd, boxes, 4 * i);
    fillBox(rnd, pickBoxes, 8 * i);
    fillBox(rnd, pickBoxes, 8 * i + 4);
    flags[i] = Math.floor(rnd() * 32);
  }
  return { boxes, pickBoxes, flags };
}

function windowOf(rnd: () => number): { x0: number; y0: number; x1: number; y1: number } {
  const x0 = coord(rnd);
  const y0 = coord(rnd);
  return { x0, y0, x1: x0 + (rnd() - 0.2) * 1200, y1: y0 + (rnd() - 0.2) * 1200 };
}

function sameAnswer(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** True when the module answers for `key` (an array, not the -1 of a key it does not hold). */
function isHeld(op: number, key: number, args: unknown[]): boolean {
  return typeof wasm.strict(op, [key, ...args]) === "object";
}

const TOUCH_HELD = 5006;
const PICK_HELD = 5007;
const DROP = 5005;

const base0 = wasm.held();

// ---- A: many seeded layers, first use held on the spot, then dropped ----
let touchCases = 0;
let pickCases = 0;
let heldHits = 0;
for (let seed = 1; seed <= 300; seed++) {
  const n = (seed * 37) % 401;
  const layer = makeLayer(seed, n);
  const rnd = prng(seed * 7919);
  const key = newHeldKey();
  const pickKey = newHeldKey();
  for (let q = 0; q < 4; q++) {
    const r = windowOf(rnd);
    const got = touchMask(layer.boxes, r, key);
    check(sameAnswer(got, touchMaskTs(layer.boxes, r)), `touch seed ${seed} window ${q} (n ${n})`);
    touchCases++;
    if (isHeld(TOUCH_HELD, key, [Float64Array.of(r.x0, r.y0, r.x1, r.y1)])) heldHits++;
    const px = coord(rnd);
    const py = coord(rnd);
    const tol = rnd() < 0.2 ? 0 : Math.abs(coord(rnd)) * 0.01;
    const ring = tol + (rnd() < 0.5 ? 0 : 12);
    const gotPick = pickMask(layer.pickBoxes, layer.flags, px, py, tol, ring, pickKey);
    check(sameAnswer(gotPick, pickMaskTs(layer.pickBoxes, layer.flags, px, py, tol, ring)), `pick seed ${seed} click ${q} (n ${n})`);
    pickCases++;
  }
  dropHeldLayer(key);
  dropHeldLayer(pickKey);
}
check(wasm.held() === base0, `A: every layer dropped (held ${wasm.held()}, was ${base0} before)`);
console.log(`A: ${touchCases} touch windows and ${pickCases} clicks over 300 layers (${heldHits} read back from the module)`);

// ---- B: rebuild under a new key; the old key dropped answers not held ----
{
  const a = makeLayer(1001, 500);
  const b = makeLayer(1002, 700);
  const keyA = newHeldKey();
  const keyB = newHeldKey();
  const r = { x0: -300, y0: -300, x1: 300, y1: 300 };
  const win = Float64Array.of(r.x0, r.y0, r.x1, r.y1);
  check(sameAnswer(touchMask(a.boxes, r, keyA), touchMaskTs(a.boxes, r)), "B: layer A by its key");
  check(sameAnswer(touchMask(b.boxes, r, keyB), touchMaskTs(b.boxes, r)), "B: layer B by its key");
  check(isHeld(TOUCH_HELD, keyA, [win]) && isHeld(TOUCH_HELD, keyB, [win]), "B: both layers are held");
  dropHeldLayer(keyA);
  check(!isHeld(TOUCH_HELD, keyA, [win]), "B: a dropped key answers not held");
  check(isHeld(TOUCH_HELD, keyB, [win]), "B: dropping one key leaves the other held");
  check(wasm.strict(DROP, [keyA]) === 0, "B: dropping a key already dropped frees nothing");
  // a rebuilt index gets a new key; the TypeScript holds the layer again from its own arrays
  const keyA2 = newHeldKey();
  check(sameAnswer(touchMask(a.boxes, r, keyA2), touchMaskTs(a.boxes, r)), "B: rebuilt layer under a new key");
  dropHeldLayer(keyA2);
  dropHeldLayer(keyB);
  check(wasm.held() === base0, `B: rebuild and drops leave nothing held (${wasm.held()})`);
}

// ---- C: a module started afresh between calls loses what it held; the answers stay the same ----
{
  const c = makeLayer(2002, 400);
  const key = newHeldKey();
  const pickKey = newHeldKey();
  const r = { x0: -200, y0: -200, x1: 400, y1: 150 };
  const win = Float64Array.of(r.x0, r.y0, r.x1, r.y1);
  check(sameAnswer(touchMask(c.boxes, r, key), touchMaskTs(c.boxes, r)), "C: held before the module is started afresh");
  check(sameAnswer(pickMask(c.pickBoxes, c.flags, 1, 2, 3, 4, pickKey), pickMaskTs(c.pickBoxes, c.flags, 1, 2, 3, 4)), "C: pick held before the restart");
  check(isHeld(TOUCH_HELD, key, [win]), "C: layer held before the restart");
  await wasm.use(null);
  await wasm.use(bytes);
  check(wasm.inUse(), "C: geom.wasm started afresh");
  check(!isHeld(TOUCH_HELD, key, [win]), "C: a fresh module does not hold the layer");
  check(!isHeld(PICK_HELD, pickKey, [Float64Array.of(1, 2, 3, 4)]), "C: a fresh module does not hold the pick bounds");
  check(sameAnswer(touchMask(c.boxes, r, key), touchMaskTs(c.boxes, r)), "C: touch after the restart matches TypeScript");
  check(sameAnswer(pickMask(c.pickBoxes, c.flags, 1, 2, 3, 4, pickKey), pickMaskTs(c.pickBoxes, c.flags, 1, 2, 3, 4)), "C: pick after the restart matches TypeScript");
  dropHeldLayer(key);
  dropHeldLayer(pickKey);
  check(wasm.held() === 0, `C: restart and drops leave nothing held (${wasm.held()})`);
}

// ---- D: keys never held ----
{
  const d = makeLayer(3003, 250);
  const r = { x0: -1000, y0: -1000, x1: 1000, y1: 1000 };
  const never = 987654321;
  check(!isHeld(TOUCH_HELD, never, [Float64Array.of(r.x0, r.y0, r.x1, r.y1)]), "D: a key never held answers not held");
  check(wasm.strict(DROP, [never]) === 0, "D: dropping a key never held frees nothing");
  check(sameAnswer(touchMask(d.boxes, r, never), touchMaskTs(d.boxes, r)), "D: a key never held still answers as TypeScript");
  dropHeldLayer(never);
  check(wasm.held() === 0, `D: nothing held after the unknown key (${wasm.held()})`);
}

// ---- E: 1,000 layers held and dropped; wasm.held() goes up by 1,000 and back ----
{
  const base = wasm.held();
  const keys: number[] = [];
  const r = { x0: -400, y0: -400, x1: 400, y1: 400 };
  for (let i = 0; i < 1000; i++) {
    const layer = makeLayer(5000 + i, 3 + (i % 7));
    const key = newHeldKey();
    keys.push(key);
    const got = touchMask(layer.boxes, r, key);
    if (i % 50 === 0) check(sameAnswer(got, touchMaskTs(layer.boxes, r)), `E: layer ${i} matches TypeScript`);
  }
  check(wasm.held() === base + 1000, `E: 1,000 layers held (${wasm.held()}, base ${base})`);
  for (const key of keys) dropHeldLayer(key);
  check(wasm.held() === base, `E: 1,000 layers dropped, held back to ${wasm.held()} (base ${base})`);
  console.log(`E: 1,000 layers held (${base + 1000} in the module) and dropped (${wasm.held()} left)`);
}

// ---- F: odd pick flags (NaN, -0, fractions, past int32, negative) take the full ToInt32 in the module ----
{
  const odd = Float64Array.of(NaN, -0, 1.5, 4294967297, 2147483648, -1, 3, 1, 2, 9, 17, 1e300, -Infinity, Infinity, 0, 2 ** 31 - 1, -(2 ** 31));
  const n = odd.length;
  const rnd = prng(9009);
  const pickBoxes = new Float64Array(8 * n);
  for (let i = 0; i < 8 * n; i++) pickBoxes[i] = coord(rnd);
  const key = newHeldKey();
  for (let q = 0; q < 20; q++) {
    const px = coord(rnd);
    const py = coord(rnd);
    const tol = Math.abs(coord(rnd));
    const got = pickMask(pickBoxes, odd, px, py, tol, tol + 3, key);
    check(sameAnswer(got, pickMaskTs(pickBoxes, odd, px, py, tol, tol + 3)), `F: odd flags click ${q}`);
    const copied = pickMask(pickBoxes, odd, px, py, tol, tol + 3);
    check(sameAnswer(copied, pickMaskTs(pickBoxes, odd, px, py, tol, tol + 3)), `F: odd flags by the copying op ${q}`);
  }
  dropHeldLayer(key);
  check(wasm.held() === 0, `F: odd flags dropped (${wasm.held()})`);
}

// ---- G: owners collected without a drop: the registry drops their copies (run with --expose-gc) ----
{
  const gcNow = (globalThis as { gc?: () => void }).gc;
  check(typeof gcNow === "function", "G: run with --expose-gc (node --expose-gc)");
  const base = wasm.held();
  const r = { x0: -400, y0: -400, x1: 400, y1: 400 };
  // each owner is made and held inside a function, so no reference to it outlives the call
  const holdOwner = (i: number): void => {
    const layer = makeLayer(6000 + i, 50 + (i % 9));
    const owner = { boxes: layer.boxes, key: newHeldKey() };
    watchHeldLayer(owner, owner.key);
    touchMask(owner.boxes, r, owner.key);
  };
  for (let i = 0; i < 200; i++) holdOwner(i);
  check(wasm.held() === base + 200, `G: 200 owners held (${wasm.held()}, base ${base})`);
  for (let t = 0; t < 100 && wasm.held() !== base; t++) {
    gcNow?.();
    await new Promise<void>((done) => setTimeout(done, 0));
  }
  check(wasm.held() === base, `G: the 200 collected owners dropped their copies (${wasm.held()}, base ${base})`);

  // an explicit drop unregisters the owner's safety net; a live owner keeps its copy through a collection
  const gone = { boxes: makeLayer(6100, 40).boxes, key: newHeldKey() };
  watchHeldLayer(gone, gone.key);
  touchMask(gone.boxes, r, gone.key);
  dropHeldLayer(gone.key);
  const live = { boxes: makeLayer(6101, 40).boxes, key: newHeldKey() };
  watchHeldLayer(live, live.key);
  touchMask(live.boxes, r, live.key);
  check(wasm.held() === base + 1, `G: one live owner held after an explicit drop (${wasm.held()}, base ${base})`);
  for (let t = 0; t < 20; t++) {
    gcNow?.();
    await new Promise<void>((done) => setTimeout(done, 0));
  }
  check(wasm.held() === base + 1, `G: the live owner keeps its copy through a collection (${wasm.held()})`);
  check(sameAnswer(touchMask(live.boxes, r, live.key), touchMaskTs(live.boxes, r)), "G: the live owner still answers as TypeScript");
  dropHeldLayer(live.key);
  check(wasm.held() === base, `G: all dropped (${wasm.held()}, base ${base})`);
}

// ---- timing: 100,000 objects, best of nine warm calls: by key, the copying op, TypeScript ----
function best(f: () => unknown): number {
  let b = Infinity;
  for (let i = 0; i < 9; i++) {
    const t0 = performance.now();
    f();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
}
{
  const big = makeLayer(7007, 100_000);
  const r = { x0: -500, y0: -500, x1: 500, y1: 500 };
  const key = newHeldKey();
  const pickKey = newHeldKey();
  touchMask(big.boxes, r, key);
  pickMask(big.pickBoxes, big.flags, 0, 0, 1, 2, pickKey);
  check(sameAnswer(touchMask(big.boxes, r, key), touchMaskTs(big.boxes, r)), "timing: 100,000 touch matches TypeScript");
  check(sameAnswer(pickMask(big.pickBoxes, big.flags, 0, 0, 1, 2, pickKey), pickMaskTs(big.pickBoxes, big.flags, 0, 0, 1, 2)), "timing: 100,000 pick matches TypeScript");
  const touchKeyed = best(() => touchMask(big.boxes, r, key));
  const touchCopy = best(() => touchMask(big.boxes, r));
  const touchTs = best(() => touchMaskTs(big.boxes, r));
  const pickKeyed = best(() => pickMask(big.pickBoxes, big.flags, 0, 0, 1, 2, pickKey));
  const pickCopy = best(() => pickMask(big.pickBoxes, big.flags, 0, 0, 1, 2));
  const pickTs = best(() => pickMaskTs(big.pickBoxes, big.flags, 0, 0, 1, 2));
  console.log(`touch 100,000 objects: by key ${touchKeyed.toFixed(3)} ms, copying op ${touchCopy.toFixed(3)} ms, TypeScript ${touchTs.toFixed(3)} ms`);
  console.log(`pick 100,000 objects: by key ${pickKeyed.toFixed(3)} ms, copying op ${pickCopy.toFixed(3)} ms, TypeScript ${pickTs.toFixed(3)} ms`);
  dropHeldLayer(key);
  dropHeldLayer(pickKey);
}

check(cases >= 1000, "at least 1,000 checks");
console.log(`${cases} checks, ${failures} failures`);
console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
process.exit(failures === 0 ? 0 : 1);
