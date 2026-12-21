// Checks geom.wasm (rust/src/join_holes.rs, module 72, op 7200) against the TypeScript body of joinHoles (joinHoles.ts:
// joinHolesTs), to the bit, on seeded made-up outlines with 0 to 20 holes: nested holes (one inside another's box), holes
// touching the outline at its corners and along its edges, collinear edges, zero-area and degenerate holes (fewer than three
// corners, repeated corners, a line of corners), outlines of one, two and three corners, both windings, repeated corners,
// NaN and -0 coordinates, and holes far outside. Each routed call runs strictly, so a trap or a hand-off fails rather than
// falling back, and every outline with points must reach the module. The answers must match point for point (same length,
// same x and y by Object.is). Then times the TypeScript against the module (best of three, warm) on a 200-corner outline
// with 20 holes of 30 corners, and on a Clip Surface sized one (4 corners, 1 hole of 4). Run from web/:
//   node --expose-gc --import tsx packages/geom/src/joinHolesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { joinHoles, joinHolesTs } from "./joinHoles.ts";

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

// route op 7200 through wasm.strict, so a fallback cannot pass for the module
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 7200 && wasm.inUse()) {
    moduleCalls++;
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};
// joinHoles answers on the fast lane now (wasm.fastInto, 2026-12-21): counted and run strictly the same way
const intoWasm = wasm as unknown as { fastInto: (op: number, input: unknown, out: Float64Array, strict?: boolean) => number };
const realFastInto = intoWasm.fastInto;
intoWasm.fastInto = (op: number, input: unknown, out: Float64Array, strict?: boolean): number => {
  if (op === 7200 && wasm.inUse()) {
    moduleCalls++;
    return realFastInto.call(wasm, op, input, out, true);
  }
  return realFastInto.call(wasm, op, input, out, strict);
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
type Gen = () => number;

/** Same numbers to the bit (NaN and -0 included). */
const sameNum = (a: number, b: number): boolean => Object.is(a, b);

function samePts(a: readonly Pt[], b: readonly Pt[]): boolean {
  return a.length === b.length && a.every((p, i) => sameNum(p.x, b[i].x) && sameNum(p.y, b[i].y));
}

/** A simple star of n corners around (cx, cy), radii in [r0, r1], angles sorted (counter-clockwise). */
function star(rng: Gen, n: number, cx: number, cy: number, r0: number, r1: number): Pt[] {
  const angles: number[] = [];
  for (let i = 0; i < n; i++) angles.push(rng() * Math.PI * 2);
  angles.sort((a, b) => a - b);
  return angles.map((a) => {
    const r = r0 + (r1 - r0) * rng();
    return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r };
  });
}

function rect(x0: number, y0: number, x1: number, y1: number): Pt[] {
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

function pick<T>(rng: Gen, xs: readonly T[]): T {
  return xs[Math.floor(rng() * xs.length)];
}

/** An outline of one of the kinds the editor makes or an import does, at a scale and a shift. */
function outline(rng: Gen, scale: number, sx: number, sy: number): Pt[] {
  const kind = Math.floor(rng() * 8);
  let pts: Pt[];
  if (kind === 0) pts = rect(sx, sy, sx + scale, sy + scale * (0.5 + rng()));
  else if (kind === 1) pts = star(rng, 3 + Math.floor(rng() * 28), sx, sy, scale * 0.6, scale);
  else if (kind === 2) {
    // a rectangle with a corner on the middle of each edge: collinear corners
    const r = rect(sx, sy, sx + scale, sy + scale);
    pts = [r[0], { x: sx + scale / 2, y: sy }, r[1], { x: sx + scale, y: sy + scale / 2 }, r[2], { x: sx + scale / 2, y: sy + scale }, r[3], { x: sx, y: sy + scale / 2 }];
  } else if (kind === 3) {
    // repeated corners
    const s = star(rng, 4 + Math.floor(rng() * 6), sx, sy, scale * 0.5, scale);
    pts = [...s, s[0], s[1], s[1]];
  } else if (kind === 4) pts = [{ x: sx, y: sy }];
  else if (kind === 5) pts = [{ x: sx, y: sy }, { x: sx + scale, y: sy + scale }];
  else if (kind === 6) pts = star(rng, 3 + Math.floor(rng() * 6), sx, sy, scale * 0.6, scale).reverse();
  else {
    // a triangle, with -0 and a NaN corner now and then
    pts = [
      { x: sx + scale, y: sy },
      { x: -0 + sx, y: sy + scale },
      { x: sx - scale * rng(), y: sy - 0 },
    ];
    if (rng() < 0.1) pts[1] = { x: Number.NaN, y: sy + scale };
  }
  return pts;
}

/** A hole of one of the kinds: inside the outline, touching it, nested in another, degenerate or far outside. */
function hole(rng: Gen, outer: readonly Pt[]): Pt[] {
  const xs = outer.map((p) => p.x);
  const ys = outer.map((p) => p.y);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  const span = Math.max(x1 - x0, y1 - y0, 1e-9);
  const cx = x0 + (x1 - x0) * rng();
  const cy = y0 + (y1 - y0) * rng();
  const kind = Math.floor(rng() * 11);
  const r = span * (0.02 + 0.15 * rng());
  if (kind <= 3) return star(rng, 3 + Math.floor(rng() * 12), cx, cy, r * 0.5, r);
  if (kind === 4) {
    // a corner of the hole on a corner of the outline (touching)
    const c = pick(rng, outer);
    return [c, { x: c.x + r, y: c.y }, { x: c.x + r, y: c.y + r }, { x: c.x, y: c.y + r }];
  }
  if (kind === 5) {
    // along the outline's edge: a hole sharing an edge
    const a = pick(rng, outer);
    const b = pick(rng, outer);
    return [a, b, { x: (a.x + b.x) / 2 + r * 0.1, y: (a.y + b.y) / 2 + r * 0.1 }];
  }
  if (kind === 6) {
    // collinear corners: a line of zero area (kept, three or more corners)
    const n = 3 + Math.floor(rng() * 4);
    return Array.from({ length: n }, (_, i) => ({ x: cx + i * r * 0.3, y: cy + i * r * 0.3 }));
  }
  if (kind === 7) {
    // degenerate: fewer than three corners (dropped)
    const n = Math.floor(rng() * 3);
    return Array.from({ length: n }, (_, i) => ({ x: cx + i, y: cy }));
  }
  if (kind === 8) {
    // repeated corners
    const s = star(rng, 3 + Math.floor(rng() * 5), cx, cy, r * 0.5, r);
    return [...s, s[0], s[0], ...s.slice(0, 2)];
  }
  if (kind === 9) {
    // far outside
    return star(rng, 4, x1 + span * 5, y1 + span * 5, r * 0.5, r);
  }
  // a hole with a NaN corner, now and then; otherwise a square
  const s = rect(cx - r, cy - r, cx + r, cy + r);
  if (rng() < 0.3) s[2] = { x: Number.NaN, y: s[2].y };
  return s;
}

/** The outline and its holes for case i (seeded). */
function makeCase(i: number): { outer: Pt[]; holes: Pt[][] } {
  const rng = prng(0x5eed0000 + i * 7919);
  const scale = [1, 10, 1000, 0.001, 1e6][Math.floor(rng() * 5)];
  const outer = outline(rng, scale, (rng() - 0.5) * scale, (rng() - 0.5) * scale);
  const count = rng() < 0.15 ? 0 : Math.floor(rng() * 21);
  const holes: Pt[][] = [];
  for (let h = 0; h < count; h++) holes.push(hole(rng, outer));
  return { outer, holes };
}

// ---- the cases --------------------------------------------------------------------------

const CASES = 1500;
let pointsCompared = 0;
let withHoles = 0;
let routed = 0;
let differences = 0;
let outlinesEmpty = 0;

for (let i = 0; i < CASES; i++) {
  const { outer, holes } = makeCase(i);
  if (outer.length === 0) {
    // no corners: the TypeScript answer holds undefined, which the module cannot take, so it is TypeScript here
    outlinesEmpty++;
    joinHoles(outer, holes);
    continue;
  }
  const before = moduleCalls;
  const got = joinHoles(outer, holes);
  if (moduleCalls !== before + 1) check(false, `case ${i}: the module was not called`);
  routed += moduleCalls - before;
  const want = joinHolesTs(outer, holes);
  pointsCompared += want.length;
  if (holes.some((h) => h.length >= 3)) withHoles++;
  if (!samePts(got, want)) {
    differences++;
    check(false, `case ${i}: ${outer.length} corners, ${holes.length} holes differ`);
  }
}

check(routed === CASES - outlinesEmpty, "every outline with corners reached the module");
check(differences === 0, "no differences");
console.log(
  `${CASES} cases (${outlinesEmpty} with no outline corners, TypeScript only), ${routed} routed to the module, ` +
    `${withHoles} with holes of three corners or more, ${pointsCompared.toLocaleString("en")} points compared, ${differences} differences`,
);

// ---- timing ------------------------------------------------------------------------------

function best(run: () => void, reps: number): number {
  let b = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let k = 0; k < reps; k++) run();
    b = Math.min(b, (performance.now() - t0) / reps);
  }
  return b;
}

const trng = prng(42);
const bigOuter = star(trng, 200, 0, 0, 800, 1000);
const bigHoles = Array.from({ length: 20 }, (_, i) => star(trng, 30, -600 + (i % 5) * 300, -400 + Math.floor(i / 5) * 250, 20, 60));
const smallOuter = rect(0, 0, 100, 60);
const smallHoles = [rect(30, 20, 60, 40)];

const bigTs = best(() => joinHolesTs(bigOuter, bigHoles), 20);
const bigMod = best(() => joinHoles(bigOuter, bigHoles), 20);
const smallTs = best(() => joinHolesTs(smallOuter, smallHoles), 20000);
const smallMod = best(() => joinHoles(smallOuter, smallHoles), 20000);
check(samePts(joinHoles(bigOuter, bigHoles), joinHolesTs(bigOuter, bigHoles)), "the timed big case agrees");
check(samePts(joinHoles(smallOuter, smallHoles), joinHolesTs(smallOuter, smallHoles)), "the timed small case agrees");
console.log(`timing, warm, best of 3: 200 corners with 20 holes of 30, TypeScript ${bigTs.toFixed(3)} ms, module ${bigMod.toFixed(3)} ms`);
console.log(`timing, warm, best of 3: 4 corners with 1 hole of 4, TypeScript ${(smallTs * 1000).toFixed(2)} µs, module ${(smallMod * 1000).toFixed(2)} µs`);

if (failures) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("joinHoles: module and TypeScript agree");
