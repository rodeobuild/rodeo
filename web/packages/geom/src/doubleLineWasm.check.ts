// Checks geom.wasm (rust/src/double_line.rs, module 37, ops 3701 and 3702) against the TypeScript bodies of the double line's
// maths (doubleLine.ts: foldsBackTs, ringOrderTs), and both against main's frozen copy (doubleLineMain.ref.ts: foldsBack and
// ring at HEAD). Seeded made-up paths: open and closed, none to twelve points, with corners that fold straight back on the
// segment before them (exact and nearly so), repeated points, collinear runs, a few NaN coordinates. Ring pairs: two outlines
// around one centre, either winding, one larger or smaller or the same size, sometimes a degenerate outline with no area. Each
// answer must be the same: the same Boolean, the same outer outline and hole direction, and the same ring points in order (or the
// same error from joinHoles, which stays TypeScript). The routed calls run strictly. Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/geom/src/doubleLineWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { foldsBack, foldsBackTs, ringOf, ringOrder, ringOrderTs } from "./doubleLine.ts";
import * as main from "./doubleLineMain.ref.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "geom.wasm starts");
console.log(`geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
const moduleCalls = new Map<number, number>();
callWasm.call = (op: number, input: unknown): unknown => {
  if ((op === 3701 || op === 3702) && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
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
const rnd = prng(20261225);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));

const sameNum = (a: number, b: number): boolean => Object.is(a, b);
const samePts = (a: readonly Pt[], b: readonly Pt[]): boolean =>
  a.length === b.length && a.every((p, i) => sameNum(p.x, b[i].x) && sameNum(p.y, b[i].y));

/** A path: a random walk, sometimes folding straight back, sometimes with a repeat or a NaN. */
function pathCase(): Pt[] {
  const n = int(0, 12);
  const pts: Pt[] = [];
  let x = rnd() * 200 - 100;
  let y = rnd() * 200 - 100;
  for (let i = 0; i < n; i++) {
    if (pts.length >= 2 && rnd() < 0.2) {
      // fold back: the next point lies on the segment before this one
      const prev = pts[pts.length - 2];
      const last = pts[pts.length - 1];
      pts.push({ x: last.x + (last.x - prev.x) * (rnd() < 0.5 ? -1 : -1 - 1e-9), y: last.y + (last.y - prev.y) * -1 });
      continue;
    }
    x += rnd() * 40 - 20;
    y += rnd() * 40 - 20;
    const p = rnd() < 0.02 ? { x: NaN, y } : rnd() < 0.05 ? { ...(pts[pts.length - 1] ?? { x, y }) } : { x, y };
    pts.push(p);
  }
  return pts;
}

/** A closed outline round a centre, star-shaped, either winding; sometimes degenerate. */
function outlineCase(cx: number, cy: number, scale: number): Pt[] {
  const n = int(3, 10);
  const pts: Pt[] = [];
  const ccw = rnd() < 0.5;
  for (let i = 0; i < n; i++) {
    const t = ((ccw ? 1 : -1) * (2 * Math.PI * i)) / n;
    const r = scale * (0.5 + rnd());
    pts.push({ x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) });
  }
  if (rnd() < 0.05) return pts.map(() => ({ x: cx, y: cy }));
  return pts;
}

let pathCases = 0;
let folds = 0;
for (let i = 0; i < 4000; i++) {
  const pts = pathCase();
  const closed = rnd() < 0.5;
  const routed = foldsBack(pts, closed);
  check(routed === foldsBackTs(pts, closed), `path ${i}: foldsBack differs from TypeScript`);
  check(routed === main.foldsBack(pts, closed), `path ${i}: foldsBack differs from main`);
  if (routed) folds++;
  pathCases++;
}
check(moduleCalls.get(3701) === pathCases, `the module answered every path (${moduleCalls.get(3701)} of ${pathCases})`);
console.log(`foldsBack: ${pathCases} paths, ${folds} that fold back`);

// ring: the outline of two nested outlines (or of two that are not nested), joined as a hole
function outcome(fn: () => Pt[]): { ok: true; value: Pt[] } | { ok: false; message: string } {
  try {
    return { ok: true, value: fn() };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}
let rings = 0;
let ringsMade = 0;
for (let i = 0; i < 1500; i++) {
  const cx = rnd() * 200 - 100;
  const cy = rnd() * 200 - 100;
  const a = outlineCase(cx, cy, 20 + rnd() * 80);
  const b = outlineCase(cx, cy, rnd() < 0.5 ? 5 + rnd() * 10 : 20 + rnd() * 80);
  const order = ringOrder(a, b);
  check(JSON.stringify(order) === JSON.stringify(ringOrderTs(a, b)), `ring ${i}: ringOrder differs from TypeScript`);
  const got = outcome(() => ringOf(a, b));
  const want = outcome(() => main.ring(a, b));
  if (want.ok) {
    check(got.ok && samePts(got.value, want.value), `ring ${i}: ring differs from main`);
    ringsMade++;
  } else {
    check(!got.ok && got.message === want.message, `ring ${i}: ring should throw ${JSON.stringify(want.message)}`);
  }
  rings++;
}
check((moduleCalls.get(3702) ?? 0) >= rings, `the module answered every ring order (${moduleCalls.get(3702)} of ${rings})`);
console.log(`ring: ${rings} pairs, ${ringsMade} rings made, the rest the same error as main; ${moduleCalls.get(3702)} order calls`);

// Timing: a 200-point open path, and a pair of ten-thousand-point outlines' order (the order only needs their areas).
const path: Pt[] = [];
for (let i = 0; i < 200; i++) path.push({ x: i * 3, y: Math.sin(i) * 40 });
const big: Pt[] = [];
for (let i = 0; i < 10000; i++) big.push({ x: Math.cos(i / 1000) * 300, y: Math.sin(i / 1000) * 300 });
function time(fn: () => unknown, reps: number): number {
  let best = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) fn();
    best = Math.min(best, (performance.now() - t0) / reps);
  }
  return best;
}
const foldTs = time(() => foldsBackTs(path, false), 2000);
const foldWasm = time(() => foldsBack(path, false), 2000);
const orderTs = time(() => ringOrderTs(big, big), 200);
const orderWasm = time(() => ringOrder(big, big), 200);
console.log(`foldsBack, 200 points: TypeScript ${(foldTs * 1000).toFixed(1)} us, module ${(foldWasm * 1000).toFixed(1)} us (best of 3, warm)`);
console.log(`ringOrder, 10,000 points each: TypeScript ${(orderTs * 1000).toFixed(1)} us, module ${(orderWasm * 1000).toFixed(1)} us (best of 3, warm)`);

console.log(failures === 0 ? "double line checks: all passed" : `double line checks: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
