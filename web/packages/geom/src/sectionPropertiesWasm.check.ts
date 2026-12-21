// Checks geom.wasm (rust/src/engineering.rs, module 27, ops 2702 and 2703) against the TypeScript bodies of the editor's
// engineering properties maths (sectionProperties.ts: polygonSectionTs, ellipseSectionTs, sectionOf), and all of them against
// main's frozen copy (engineeringPropertiesMain.ref.ts). Seeded made-up input: polygons of three to fourteen corners, clockwise
// and anticlockwise, regular ones, collinear and repeated corners, far-off and tiny coordinates, NaN and Infinity; ellipses
// and circles from zero to large radii, negative and NaN; closed rects, polygons and arcs through sectionOf. Each case is
// answered the same way. The routed exports run strictly, so a trap or a hand-off throws; every case with three or more
// corners must reach the module. Then times the TypeScript against the module on a made-up polygon. Run from web/:
//   npx tsx packages/geom/src/sectionPropertiesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt, Shape } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { ellipseSection, ellipseSectionTs, polygonSection, polygonSectionTs, sectionOf } from "./sectionProperties.ts";
import * as main from "./engineeringPropertiesMain.ref.ts";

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
  if ((op === 2702 || op === 2703) && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};
// polygonSection (2702) answers on the fast lane (wasm.fastInto, 2026-12-21): counted; a polygon with no area is the fast lane's
// -1, handed to the TypeScript body, so this one is not strict
const intoWasm = wasm as unknown as { fastInto: (op: number, input: unknown, out: Float64Array, strict?: boolean) => number };
const realFastInto = intoWasm.fastInto;
intoWasm.fastInto = (op: number, input: unknown, out: Float64Array, strict?: boolean): number => {
  if (op === 2702 && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return realFastInto.call(wasm, op, input, out, false);
  }
  return realFastInto.call(wasm, op, input, out, strict);
};
const calls = (op: number): number => moduleCalls.get(op) ?? 0;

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
const rnd = prng(20261222);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];

/** Object.is for numbers and strings, element by element for arrays, key by key (in order) for objects. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
  if (typeof a === "string" || typeof b === "string") return a === b;
  if (a === null || b === null) return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => same(x, b[i]));
  }
  if (typeof a === "object" && typeof b === "object" && a && b) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
    return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
}

const SPECIAL = [0, -0, 1, -1, 0.5, 2, 3, 1e-9, 1e6, NaN, Infinity];
function num(scale: number): number {
  const roll = rnd();
  if (roll < 0.04) return pick(SPECIAL);
  if (roll < 0.1) return int(0, 6);
  return (rnd() * 2 - 1) * scale;
}

/** A polygon of n corners: regular, rough, or with repeated and collinear corners. */
function polygon(n: number): Pt[] {
  const kind = rnd();
  const pts: Pt[] = [];
  const r = 1 + rnd() * 500;
  const ox = num(1e4);
  const oy = num(1e4);
  for (let i = 0; i < n; i++) {
    if (kind < 0.3) {
      const t = (2 * Math.PI * i) / n + (rnd() < 0.5 ? 0 : rnd() * 0.01);
      pts.push({ x: ox + r * Math.cos(t), y: oy + r * Math.sin(t) });
    } else if (kind < 0.4 && i > 0) {
      pts.push({ ...pts[i - 1] });
    } else if (kind < 0.5) {
      pts.push({ x: ox + i * 3, y: oy + i * 3 });
    } else {
      pts.push({ x: ox + num(r), y: oy + num(r) });
    }
  }
  if (rnd() < 0.5) pts.reverse();
  return pts;
}

// ---- polygons: 3,000 cases, from none to fourteen corners, each answered three ways -------------------------------------
let polyCompared = 0;
let polyAreas = 0;
for (let k = 0; k < 3000; k++) {
  const n = rnd() < 0.05 ? int(0, 2) : int(3, 14);
  const pts = polygon(n);
  const before = calls(2702);
  const got = polygonSection(pts);
  if (n >= 3) check(calls(2702) === before + 1, `polygonSection case ${k} reached the module`);
  else check(calls(2702) === before, `polygonSection case ${k} with fewer than three corners stays in TypeScript`);
  const want = polygonSectionTs(pts);
  const mainWant = main.polygonSection(pts);
  check(same(got, want), `polygonSection case ${k} (${n} corners) matches the TypeScript`);
  check(same(want, mainWant), `polygonSection case ${k} (${n} corners) matches main's copy`);
  if (got !== null) polyAreas++;
  polyCompared++;
}
console.log(`polygons: ${polyCompared} cases (${polyAreas} with an area)`);
check(polyCompared >= 3000, "polygons have at least 3,000 compared cases");

// ---- ellipses: 2,000 cases, circles included -------------------------------------------------------------------------
let ellCompared = 0;
for (let k = 0; k < 2000; k++) {
  const center: Pt = { x: num(1e4), y: num(1e4) };
  const rx = rnd() < 0.2 ? 0 : rnd() < 0.2 ? num(10) : rnd() * 500;
  const ry = rnd() < 0.3 ? rx : rnd() < 0.1 ? num(10) : rnd() * 500;
  const before = calls(2703);
  const got = ellipseSection(center, rx, ry);
  check(calls(2703) === before + 1, `ellipseSection case ${k} reached the module`);
  check(same(got, ellipseSectionTs(center, rx, ry)), `ellipseSection case ${k} (${rx}, ${ry}) matches the TypeScript`);
  check(same(got, main.ellipseSection(center, rx, ry)), `ellipseSection case ${k} (${rx}, ${ry}) matches main's copy`);
  ellCompared++;
}
console.log(`ellipses: ${ellCompared} cases`);
check(ellCompared >= 2000, "ellipses have at least 2,000 compared cases");

// ---- sectionOf: 1,000 shapes of each of the three kinds that have a section -------------------------------------------
let shapesCompared = 0;
for (let k = 0; k < 1000; k++) {
  const pick3 = int(0, 2);
  let shape: Shape;
  if (pick3 === 0) shape = { kind: "rect", points: polygon(4) } as unknown as Shape;
  else if (pick3 === 1) shape = { kind: "polygon", closed: rnd() < 0.8, points: polygon(int(3, 9)) } as unknown as Shape;
  else
    shape = {
      kind: "arc",
      center: { x: num(1e3), y: num(1e3) },
      rx: rnd() * 100,
      ry: rnd() < 0.5 ? undefined : rnd() * 100,
      sweepAngle: pick([360, -360, 180, 90, undefined]),
    } as unknown as Shape;
  const got = sectionOf(shape);
  const want = main.sectionOf(shape);
  check(same(got, want), `sectionOf shape ${k} (${shape.kind}) matches main's copy`);
  shapesCompared++;
}
console.log(`shapes: ${shapesCompared} cases through sectionOf`);
check(shapesCompared >= 1000, "shapes have at least 1,000 compared cases");

// ---- timing: a ten-corner polygon, 20,000 calls each, best of three ---------------------------------------------------
function time(fn: () => unknown): number {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < 20000; i++) fn();
    best = Math.min(best, (performance.now() - t0) / 20000);
  }
  return best;
}
const sq: Pt[] = [
  { x: 0, y: 0 },
  { x: 300, y: 0 },
  { x: 300, y: 120 },
  { x: 180, y: 120 },
  { x: 180, y: 400 },
  { x: 0, y: 400 },
  { x: -20, y: 200 },
  { x: 60, y: 60 },
  { x: 80, y: 30 },
  { x: 10, y: 5 },
];
const tt = time(() => polygonSectionTs(sq));
const mt = time(() => polygonSection(sq));
console.log(`polygonSection (10 corners): TypeScript ${(tt * 1e6).toFixed(1)} ns, module ${(mt * 1e6).toFixed(1)} ns`);
console.log(`checks: ${failures === 0 ? "all pass" : `${failures} failure(s)`}`);
if (failures > 0) process.exit(1);
