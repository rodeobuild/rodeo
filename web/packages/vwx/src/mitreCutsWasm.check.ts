// Checks mitreCuts.ts's routed mitreCuts (op 846, vwx/rust/src/edit_geom.rs) against mitreCutsTs, to the bit, in node:
//
//   cd web && perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/vwx/src/mitreCutsWasm.check.ts </dev/null
//
// Parts: (1) 20,000 seeded made-up corners: two wall lines and their ends, faces lo and hi of both walls, with straight runs,
// turns of every size (past 150° too), parallel and collinear lines, zero-length lines, cuts that reach past a wall's
// middle, NaN and infinities, and -0; each result compared with mitreCutsTs by Object.is on every k and m; (2) timings,
// best of three, over 20,000 corners, TypeScript against the routed call.
// Prints counts and timings only.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { type MitreEnd, type MitreLine, type MitreSide, mitreCuts, mitreCutsTs } from "./mitreCuts.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

let seed = 0x3b1c7;
const rnd = (): number => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const SPECIAL = [0, -0, NaN, Infinity, -Infinity, 1e-12, 1e6, -1e6];
const num = (): number => (rnd() < 0.08 ? pick(SPECIAL) : (rnd() - 0.5) * 2000);

type Corner = [MitreSide, MitreLine, MitreEnd, MitreSide, MitreLine, MitreEnd];

/** A corner: two walls, mostly with real lines, some sharing a point, parallel or collinear. */
function corner(): Corner {
  const s1 = { x: num(), y: num() };
  const e1 = rnd() < 0.05 ? { ...s1 } : { x: num(), y: num() };
  let s2 = { x: num(), y: num() };
  let e2 = { x: num(), y: num() };
  const mode = rnd();
  if (mode < 0.15) {
    // share the corner point at one end of each
    s2 = e1;
  } else if (mode < 0.25) {
    // parallel to the first
    const dx = e1.x - s1.x;
    const dy = e1.y - s1.y;
    s2 = { x: num(), y: num() };
    e2 = { x: s2.x + dx * 0.7, y: s2.y + dy * 0.7 };
  } else if (mode < 0.3) {
    // collinear with the first
    s2 = { x: e1.x, y: e1.y };
    e2 = { x: e1.x + (e1.x - s1.x), y: e1.y + (e1.y - s1.y) };
  } else if (mode < 0.6) {
    // the second wall starts where the first one ends, going on along it or back across
    s2 = { x: e1.x, y: e1.y };
  }
  const w = rnd() * 4 + 0.5;
  const a = { lo: -w * (0.5 + rnd()), hi: w * (0.5 + rnd()) };
  const b = rnd() < 0.2 ? { lo: a.lo, hi: a.hi } : { lo: -w * (0.5 + rnd() * 2), hi: w * (0.5 + rnd() * 2) };
  return [a, { start: s1, end: e1 }, pick<MitreEnd>(["start", "end"]), b, { start: s2, end: e2 }, pick<MitreEnd>(["start", "end"])];
}

const same = (x: unknown, y: unknown): boolean => {
  const a = x as { k: number; m: number };
  const b = y as { k: number; m: number };
  return Object.is(a.k, b.k) && Object.is(a.m, b.m);
};

let compared = 0;
let diffs = 0;
let squares = 0;
for (let c = 0; c < 20000; c++) {
  const args = corner();
  const want = mitreCutsTs(...args);
  const got = mitreCuts(...args);
  compared++;
  if (!same(got[0], want[0]) || !same(got[1], want[1])) diffs++;
  if (want[0].k === 0 && want[0].m === 0) squares++;
}
console.log(`mitreCuts: ${compared} made-up corners compared (${squares} square), ${diffs} differences`);

// (2) timings, warm, best of three
const corners: Corner[] = [];
for (let c = 0; c < 20000; c++) corners.push(corner());
const best = (f: () => void): number => {
  let t = Infinity;
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    f();
    t = Math.min(t, performance.now() - t0);
  }
  return t;
};
const tsMs = best(() => {
  for (const args of corners) mitreCutsTs(...args);
});
const rustMs = best(() => {
  for (const args of corners) mitreCuts(...args);
});
console.log(`timing, 20,000 corners: TypeScript ${tsMs.toFixed(1)} ms, routed call ${rustMs.toFixed(1)} ms`);
if (diffs > 0) throw new Error(`mitreCuts differs in ${diffs} corner(s)`);
console.log("mitreCutsWasm: ok");
