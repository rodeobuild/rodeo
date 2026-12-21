// Checks simplifiedRewrite (op 1304, vwx/rust/src/simplify_record.rs) against simplifiedRewriteTs (simplify.ts), to the bit:
// made-up polygon (5), polyline (21) and 3D polygon (25) records of 0 to 60 vertices with random bytes around them, kept
// vertex lists of every size (none, all, sorted subsets, repeats in order), and vertex coordinates of NaN, -0 and Infinity.
// Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/simplifiedRewriteWasm.check.ts </dev/null
// (REWRITE_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HandedToTypeScript } from "@rodeo.build/format";
import { rng } from "./vwxMarionette.fixtures.ts";
import { simplifiedRewriteTs } from "./simplify.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.REWRITE_ROUNDS ?? 20000);

const rnd = rng(1304);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const COORDS = [0, 1, -1, 2.5, 100, -37.25, 1e-9, -0, NaN, Infinity, -Infinity];
const same = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
};

let failures = 0;
let handedOver = 0;
let withKeep = 0;
const shown: string[] = [];
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};

// [type, at, stride, countAt, three]
const SHAPES: [number, number, number, number, boolean][] = [
  [5, 0x90, 16, 0x8e, false],
  [21, 0x90, 36, 0x8e, false],
  [25, 0xd2, 24, 0xd0, true],
];

const ROUNDS_DONE = { n: 0 };
for (let round = 0; round < ROUNDS; round++) {
  ROUNDS_DONE.n++;
  const [, at, stride, countAt, three] = pick(SHAPES);
  const n = pick([0, 1, 2, 3, 4, 7, 12, 30, 60]);
  const len = at + stride * n + Math.floor(rnd() * 8);
  const d = new Uint8Array(len);
  for (let i = 0; i < len; i++) d[i] = Math.floor(rnd() * 256);
  const dv = new DataView(d.buffer);
  dv.setUint16(countAt, n, true);
  for (let i = 0; i < n; i++) {
    const off = at + stride * i;
    const dims = three ? 3 : 2;
    for (let k = 0; k < dims; k++) {
      const base = three ? off + 8 * k : off + 8 * (1 - k);
      dv.setFloat64(base, rnd() < 0.85 ? rnd() * 400 - 200 : pick(COORDS), true);
    }
  }
  // kept: none, all, or a sorted subset (sometimes with a repeat)
  const mode = rnd();
  let keep: number[];
  if (n === 0 || mode < 0.1) keep = [];
  else if (mode < 0.25) keep = Array.from({ length: n }, (_, i) => i);
  else {
    keep = [];
    for (let i = 0; i < n; i++) if (rnd() < 0.5) keep.push(i);
    if (keep.length && rnd() < 0.1) keep.push(keep[0]);
  }
  if (keep.length) withKeep++;
  const want = simplifiedRewriteTs(d, three, at, stride, countAt, keep);
  let got: typeof want;
  try {
    got = wasm.strict(1304, [d, three ? 1 : 0, at, stride, countAt, Float64Array.from(keep)]) as typeof want;
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedOver++;
      continue;
    }
    throw e;
  }
  if (!same(got.data, want.data)) fail(`record bytes differ (type ${three ? 25 : "2D"}, n ${n}, kept ${keep.length})`);
  if (!same(got.bounds, want.bounds)) fail(`bounds differ (type ${three ? 25 : "2D"}, n ${n}, kept ${keep.length})`);
}

console.log(`simplifiedRewrite: ${ROUNDS_DONE.n} records compared (${withKeep} with kept vertices), handed over ${handedOver}, ${failures} differences`);
for (const s of shown) console.log("  " + s);
if (failures) process.exit(1);
