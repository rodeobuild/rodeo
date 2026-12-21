// Checks geom.wasm (rust/src/custom_shape_math.rs, module 17, ops 1703 to 1707) against the TypeScript bodies of the Custom Shape
// Tool's geometry (customShapeMath.ts: boundsOfTs, dragBoxTs, fitPointsTs, placedBoxTs, parsePathTs), and all of them against
// main's frozen copy (customShapeMathMain.ref.ts). Seeded made-up cases: point sets from none to thirty, with repeated points,
// NaN, -0 and infinite values; drags of every direction, with and without Shift (aspect zero, negative, NaN, one, a fraction, a
// large number) and Option; boxes that are empty, flat or inverted; placed boxes from the top-left or the centre. Path strings: the
// commands M, L, C, Q and Z, with curves and closes that repeat the start point, numbers in every form the pattern reads, letters
// it refuses, and missing or stray numbers. A path the TypeScript throws on must hand over to it and throw the same message; a
// path it reads must be answered by the module, and every outline must match to the bit. Then times the TypeScript against the
// module. Run from web/:
//   npx tsx packages/geom/src/customShapeGeometryWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  boundsOf,
  boundsOfTs,
  dragBox,
  dragBoxTs,
  fitPoints,
  fitPointsTs,
  parsePath,
  parsePathTs,
  placedBox,
  placedBoxTs,
  type Box,
  type Subpath,
} from "./customShapeMath.ts";
import * as main from "./customShapeMathMain.ref.ts";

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

// Routed calls run strictly (a hand-off throws) only when strictNow is set: a path the TypeScript throws on hands over on purpose.
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let strictNow = true;
const moduleCalls = new Map<number, number>();
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 1703 && op <= 1707 && wasm.inUse()) {
    if (strictNow) {
      moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
      return wasm.strict(op, input);
    }
    return realCall(op, input);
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
const rnd = prng(20261223);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];

const SPECIAL = [0, -0, 1, -1, 0.5, 250, NaN, Infinity, -Infinity];
const num = (): number => (rnd() < 0.08 ? pick(SPECIAL) : rnd() * 800 - 400);
const pt = (): Pt => ({ x: num(), y: num() });

/** Numbers equal the way the engine compares them (Object.is: -0 and NaN). */
const sameNum = (a: number, b: number): boolean => Object.is(a, b);
function sameBox(a: Box, b: Box): boolean {
  return sameNum(a.x0, b.x0) && sameNum(a.y0, b.y0) && sameNum(a.x1, b.x1) && sameNum(a.y1, b.y1);
}
function samePts(a: readonly Pt[], b: readonly Pt[]): boolean {
  return a.length === b.length && a.every((p, i) => sameNum(p.x, b[i].x) && sameNum(p.y, b[i].y));
}
function sameSubs(a: readonly Subpath[], b: readonly Subpath[]): boolean {
  return a.length === b.length && a.every((s, i) => s.closed === b[i].closed && samePts(s.points, b[i].points));
}

// ---- boundsOf, dragBox, fitPoints, placedBox -------------------------------------------------

let boxCases = 0;
for (let i = 0; i < 3000; i++) {
  const pts: Pt[] = [];
  for (let k = int(0, 30); k > 0; k--) pts.push(pt());
  if (pts.length > 0 && rnd() < 0.2) pts.push({ ...pts[0] });
  const b = boundsOf(pts);
  check(sameBox(b, boundsOfTs(pts)), `case ${i}: boundsOf differs from TypeScript`);
  check(sameBox(b, main.boundsOf(pts)), `case ${i}: boundsOf differs from main`);

  const start = pt();
  const end = rnd() < 0.1 ? { ...start } : pt();
  const opts = {
    shift: rnd() < 0.5,
    alt: rnd() < 0.5,
    aspect: pick([0, -1, NaN, 1, 0.5, 2, 1e6, Infinity, rnd() * 3]),
  };
  const d = dragBox(start, end, opts);
  check(sameBox(d, dragBoxTs(start, end, opts)), `case ${i}: dragBox differs from TypeScript`);
  check(sameBox(d, main.dragBox(start, end, opts)), `case ${i}: dragBox differs from main`);

  const box: Box = rnd() < 0.2 ? { x0: 5, y0: 5, x1: 5, y1: 9 } : { x0: num(), y0: num(), x1: num(), y1: num() };
  const fitted = fitPoints(pts, box);
  check(samePts(fitted, fitPointsTs(pts, box)), `case ${i}: fitPoints differs from TypeScript`);
  check(samePts(fitted, main.fitPoints(pts, box)), `case ${i}: fitPoints differs from main`);

  const at = pt();
  const w = rnd() < 0.1 ? pick([0, -0, NaN]) : num();
  const h = rnd() < 0.1 ? pick([0, -0, NaN]) : num();
  const fromCentre = rnd() < 0.5;
  const placed = placedBox(at, w, h, fromCentre);
  check(sameBox(placed, placedBoxTs(at, w, h, fromCentre)), `case ${i}: placedBox differs from TypeScript`);
  check(sameBox(placed, main.placedBox(at, w, h, fromCentre)), `case ${i}: placedBox differs from main`);
  boxCases++;
}
console.log(`boundsOf, dragBox, fitPoints, placedBox: ${boxCases} cases, each answered by the module`);

// ---- parsePath ----------------------------------------------------------------------------------

const NUMBERS = ["0", "1", "12", "-3", "+4", "1.", ".5", "-.25", "2.5e3", "1E-2", "7e", "3.14159", "-0", "100.0"];
const LETTERS = ["M", "L", "C", "Q", "Z", "M", "L", "C", "Q", "Z", "m", "H", "A", "z"];
const SEPARATORS = [" ", ",", "", "  ", ", ", "\n"];
/** a path string made of pieces the pattern reads, and now and then one it does not */
function pathCase(): string {
  const parts: string[] = [];
  const n = int(0, 14);
  for (let k = 0; k < n; k++) {
    const r = rnd();
    if (r < 0.2) parts.push(pick(LETTERS));
    else if (r < 0.97) parts.push(pick(NUMBERS));
    else parts.push(pick(["#", "%", "(", ")", "é", "x"]));
    parts.push(pick(SEPARATORS));
  }
  if (rnd() < 0.5) {
    // a well-formed path, often
    const cmds = ["M", "L", "C", "Q", "Z"];
    let s = "M 0 0 ";
    for (let k = int(0, 6); k > 0; k--) {
      const c = pick(cmds);
      if (c === "Z") s += "Z ";
      else if (c === "M") s += `M ${int(-50, 50)} ${int(-50, 50)} `;
      else if (c === "L") s += `L ${int(-50, 50)} ${int(-50, 50)} `;
      else if (c === "C") s += `C ${int(-50, 50)} ${int(-50, 50)} ${int(-50, 50)} ${int(-50, 50)} ${int(-50, 50)} ${int(-50, 50)} `;
      else s += `Q ${int(-50, 50)} ${int(-50, 50)} ${int(-50, 50)} ${int(-50, 50)} `;
    }
    return s;
  }
  return parts.join("");
}

function outcome(fn: () => Subpath[]): { ok: true; value: Subpath[] } | { ok: false; message: string } {
  try {
    return { ok: true, value: fn() };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

let pathCases = 0;
let read = 0;
let thrown = 0;
for (let i = 0; i < 6000; i++) {
  const d = pathCase();
  const ts = outcome(() => parsePathTs(d));
  // a path the TypeScript throws on hands over: the routed call must throw the same message
  strictNow = ts.ok;
  const routed = outcome(() => parsePath(d));
  strictNow = true;
  const mainOut = outcome(() => main.parsePath(d));
  if (ts.ok) {
    read++;
    check(routed.ok && sameSubs(routed.value, ts.value), `case ${i}: parsePath differs from TypeScript for ${JSON.stringify(d)}`);
    check(mainOut.ok && sameSubs(mainOut.value, ts.value), `case ${i}: parsePath differs from main for ${JSON.stringify(d)}`);
  } else {
    thrown++;
    check(!routed.ok && routed.message === ts.message, `case ${i}: parsePath should throw ${JSON.stringify(ts.message)} for ${JSON.stringify(d)}`);
    check(!mainOut.ok && mainOut.message === ts.message, `case ${i}: main should throw ${JSON.stringify(ts.message)} for ${JSON.stringify(d)}`);
  }
  pathCases++;
}
const parseCalls = moduleCalls.get(1707) ?? 0;
check(parseCalls === read, `the module answered every path the TypeScript reads (${parseCalls} of ${read})`);
console.log(`parsePath: ${pathCases} paths, ${read} read (answered by the module), ${thrown} refused (handed over, the same error)`);

// ---- timing --------------------------------------------------------------------------------------

const big: Pt[] = [];
for (let i = 0; i < 2000; i++) big.push({ x: Math.sin(i) * 400, y: Math.cos(i * 0.7) * 300 });
// held outlines (ops 1708 to 1710): an outline asked again is kept in the module, and each later box comes from its copy
let heldBoxes = 0;
for (let i = 0; i < 300; i++) {
  const pts: Pt[] = [];
  for (let k = int(0, 40); k > 0; k--) pts.push(pt());
  for (let r = 0; r < 3; r++) {
    check(sameBox(boundsOf(pts), boundsOfTs(pts)), `held boundsOf case ${i} ask ${r}`);
    heldBoxes++;
  }
}
console.log(`held boundsOf: ${heldBoxes} asks of outlines asked again`);

const bigPath = "M 0 0 " + Array.from({ length: 200 }, (_, i) => `C ${i} 1 ${i + 2} 9 ${i + 3} ${i % 7}`).join(" ") + " Z";
function time(fn: () => unknown, reps: number): number {
  let best = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) fn();
    best = Math.min(best, (performance.now() - t0) / reps);
  }
  return best;
}
const boundsTs = time(() => boundsOfTs(big), 200);
const boundsWasm = time(() => boundsOf(big), 200);
const pathTs = time(() => parsePathTs(bigPath), 20);
const pathWasm = time(() => parsePath(bigPath), 20);
console.log(`boundsOf, 2,000 points: TypeScript ${(boundsTs * 1000).toFixed(1)} us, module ${(boundsWasm * 1000).toFixed(1)} us (best of 3, warm)`);
console.log(`parsePath, 200 curves: TypeScript ${pathTs.toFixed(2)} ms, module ${pathWasm.toFixed(2)} ms (best of 3, warm)`);

console.log(failures === 0 ? "custom shape geometry checks: all passed" : `custom shape geometry checks: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
