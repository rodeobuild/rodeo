// Checks machine.wasm (the Rust in ../rust, module 5: bevel_shapes.rs, ops 501 to 503) against bevelShapes.ts's TypeScript
// bodies (the *Ts functions): the same values to the bit, on seeded made-up straight bevel pairs: shaft angles across and
// past the legal range, both members, both sides of the pinion, the keyways, recesses, fillets, hub projections, beyonds;
// tiny, huge, zero, negative and non-finite sizes. A call the module hands over (strict) is counted, not compared. Then
// times the TypeScript against the module for a typical pair. Run from web/:
//   npx tsx packages/machine/src/bevelShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  bevelFront,
  bevelFrontTs,
  bevelSide,
  bevelSideTs,
  bevelTurnings,
  bevelTurningsTs,
  type BevelMember,
  type BevelPair,
  type BevelWhich,
} from "./bevelShapes.ts";
import type { HoleDrawing } from "./machineShapes.ts";

let failures = 0;
const tally = new Map<string, { cases: number; nonEmpty: number; handed: number }>();
function row(name: string) {
  let r = tally.get(name);
  if (!r) {
    r = { cases: 0, nonEmpty: 0, handed: 0 };
    tally.set(name, r);
  }
  return r;
}
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../machine.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `machine.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** Two values the same to the bit (NaN and -0 included), arrays and objects with the same keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Whether a drawing has anything in it. */
function drawingFull(d: HoleDrawing | null): boolean {
  return d !== null && (d.outlines.length + d.lines.length + d.circles.length + d.arcs.length > 0);
}

/** Whether machine.wasm hands this call over to the TypeScript (the call is made strictly, so the hand-off throws). */
function handedOver(op: number, args: unknown[]): boolean {
  try {
    wasm.strict(op, args);
    return false;
  } catch (err) {
    if (err instanceof HandedToTypeScript) return true;
    throw err;
  }
}

/** A seeded made-up size: zero, negative, tiny, huge, a typical millimetre figure, or not a number. */
function size(r: () => number): number {
  const k = r();
  if (k < 0.03) return 0;
  if (k < 0.06) return -(r() * 40);
  if (k < 0.08) return 1e-7 * (1 + r());
  if (k < 0.1) return 1e5 * (1 + r());
  if (k < 0.11) return NaN;
  return Math.round(r() * 8000) / 100 + 0.5;
}
function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}
function flag(r: () => number): boolean {
  return r() < 0.5;
}
function teethOf(r: () => number): number {
  const k = r();
  if (k < 0.05) return 0;
  if (k < 0.08) return 4;
  if (k < 0.1) return 2.5;
  return 5 + Math.floor(r() * 40);
}

/** A member: made-up sizes, or a sensible one half the time (so the drawings are full). */
function memberOf(r: () => number, typical: boolean): BevelMember {
  if (typical && r() < 0.8) {
    return {
      teeth: 12 + Math.floor(r() * 30),
      mounting: 20 + r() * 40,
      hubDiameter: 10 + r() * 40,
      hubProjection: 3 + r() * 10,
      bore: 4 + r() * 12,
      key: r() < 0.5 ? null : { width: 2 + r() * 3, depth: 1 + r() * 2 },
      recess: r() < 0.5 ? 0 : 1 + r() * 4,
      fillet: r() < 0.5 ? 0 : 1 + r() * 3,
    };
  }
  return {
    teeth: teethOf(r),
    mounting: size(r),
    hubDiameter: size(r),
    hubProjection: size(r),
    bore: size(r),
    key: r() < 0.5 ? null : { width: size(r), depth: size(r) },
    recess: r() < 0.5 ? 0 : size(r),
    fillet: r() < 0.5 ? 0 : size(r),
  };
}

function pairOf(r: () => number): BevelPair {
  const typical = r() < 0.5;
  const shaftAngle = typical ? pick(r, [Math.PI / 2, Math.PI / 3, 1.2, 2.2]) : pick(r, [0, Math.PI, 0.5, -0.5, 4]) + (r() < 0.5 ? 0 : (r() - 0.5) * 0.4);
  return {
    module: typical ? 1 + r() * 5 : size(r),
    shaftAngle,
    faceWidth: typical ? 4 + r() * 20 : size(r),
    gear: memberOf(r, typical),
    pinion: memberOf(r, typical),
  };
}

/** The pair's arguments as machine.wasm reads them (the routed exports build the same). */
function memberArgs(m: BevelMember): unknown[] {
  return [m.teeth, m.mounting, m.hubDiameter, m.hubProjection, m.bore, m.key ? [m.key.width, m.key.depth] : null, m.recess, m.fillet];
}
function pairArgs(p: BevelPair): unknown[] {
  return [p.module, p.shaftAngle, p.faceWidth, memberArgs(p.gear), memberArgs(p.pinion)];
}
const whichOf = (w: BevelWhich): number => (w === "gear" ? 0 : 1);

/** Which members a case draws: one, the other, both (in either order), or none. */
function whichOfCase(r: () => number): BevelWhich[] {
  const k = r();
  if (k < 0.25) return ["gear"];
  if (k < 0.5) return ["pinion"];
  if (k < 0.75) return ["gear", "pinion"];
  if (k < 0.85) return ["pinion", "gear"];
  return [];
}
function nullableSize(r: () => number, pNull: number): number | null {
  return r() < pNull ? null : size(r);
}

const CASES = 900;

// 501: bevelFront
{
  const rng = prng(501);
  const r1 = row("bevelFront");
  for (let i = 0; i < CASES; i++) {
    const p = pairOf(rng);
    const which = pick(rng, ["gear", "pinion"] as const);
    const beyond = nullableSize(rng, 0.4);
    r1.cases++;
    if (handedOver(501, [...pairArgs(p), whichOf(which), beyond])) r1.handed++;
    const want = bevelFrontTs(p, which, beyond);
    check(same(bevelFront(p, which, beyond), want), `bevelFront case ${i}`);
    if (drawingFull(want)) r1.nonEmpty++;
  }
}

// 502: bevelSide
{
  const rng = prng(502);
  const r2 = row("bevelSide");
  for (let i = 0; i < CASES; i++) {
    const p = pairOf(rng);
    const which = whichOfCase(rng);
    const pinionLeft = flag(rng);
    const beyond = nullableSize(rng, 0.4);
    r2.cases++;
    if (handedOver(502, [...pairArgs(p), which.map(whichOf), pinionLeft ? 1 : 0, beyond])) r2.handed++;
    const want = bevelSideTs(p, which, pinionLeft, beyond);
    check(same(bevelSide(p, which, pinionLeft, beyond), want), `bevelSide case ${i}`);
    if (drawingFull(want)) r2.nonEmpty++;
  }
}

// 503: bevelTurnings
{
  const rng = prng(503);
  const r3 = row("bevelTurnings");
  for (let i = 0; i < CASES; i++) {
    const p = pairOf(rng);
    const which = whichOfCase(rng);
    const pinionLeft = flag(rng);
    r3.cases++;
    if (handedOver(503, [...pairArgs(p), which.map(whichOf), pinionLeft ? 1 : 0])) r3.handed++;
    const want = bevelTurningsTs(p, which, pinionLeft);
    const got = bevelTurnings(p, which, pinionLeft);
    check(same(got, want), `bevelTurnings case ${i}`);
    if (want.length > 0) r3.nonEmpty++;
  }
}

for (const [name, r] of tally) {
  console.log(`${name}: ${r.cases} cases, ${r.nonEmpty} non-empty, ${r.handed} handed`);
}

// Timing: a typical pair, the TypeScript body against the routed export (module in use).
function time(label: string, n: number, ts: () => unknown, mod: () => unknown): void {
  for (let i = 0; i < 50; i++) {
    ts();
    mod();
  }
  let t0 = performance.now();
  for (let i = 0; i < n; i++) ts();
  const tsMs = (performance.now() - t0) / n;
  t0 = performance.now();
  for (let i = 0; i < n; i++) mod();
  const modMs = (performance.now() - t0) / n;
  console.log(`time ${label}: TS ${(tsMs * 1000).toFixed(2)} us, module ${(modMs * 1000).toFixed(2)} us per call`);
}
{
  const member = (teeth: number, key: BevelMember["key"]): BevelMember => ({
    teeth, mounting: 40, hubDiameter: 30, hubProjection: 6, bore: 14, key, recess: 2, fillet: 2,
  });
  const pair: BevelPair = {
    module: 3, shaftAngle: Math.PI / 2, faceWidth: 12, gear: member(40, { width: 5, depth: 2.3 }), pinion: member(20, null),
  };
  time("bevelFront (gear, 40 teeth)", 2000, () => bevelFrontTs(pair, "gear", 5), () => bevelFront(pair, "gear", 5));
  time("bevelSide (both members)", 1000, () => bevelSideTs(pair, ["gear", "pinion"], false, 5), () => bevelSide(pair, ["gear", "pinion"], false, 5));
  time("bevelTurnings (both members)", 1000, () => bevelTurningsTs(pair, ["gear", "pinion"], false), () => bevelTurnings(pair, ["gear", "pinion"], false));
}

console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
if (failures > 0) process.exit(1);
