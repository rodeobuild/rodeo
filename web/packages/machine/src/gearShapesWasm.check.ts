// Checks machine.wasm (the Rust in ../rust, module 1: gear_shapes.rs, ops 101 to 105) against gearShapes.ts's TypeScript
// bodies (the *Ts functions): the same values to the bit, on seeded made-up gears, racks and wheels: every profile, view and
// flag, the nullable recess, hub, bore, keyway, holes, mouths, beyonds and pitch circles, tiny, huge, zero, negative and
// non-finite sizes. A call the module hands over (strict) is counted, not compared. Then times the TypeScript against the
// module for a typical part of each kind. Run from web/:
//   npx tsx packages/machine/src/gearShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  circlePoints,
  spurGearFront,
  spurGearFrontTs,
  spurGearSide,
  spurGearSideTs,
  spurRack,
  spurRackTs,
  wheelFront,
  wheelFrontTs,
  wheelSide,
  wheelSideTs,
  type GearProfile,
  type RackView,
  type SpurGear,
  type SpurRack,
  type Wheel,
} from "./gearShapes.ts";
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
function nullableSize(r: () => number, pNull: number): number | null {
  return r() < pNull ? null : size(r);
}
/** A pressure angle, in degrees: the usual ones, zero, or one past the range. */
function angle(r: () => number): number {
  const picks = [20, 25, 14.5, 0, 90, 45];
  return r() < 0.7 ? picks[Math.floor(r() * picks.length)]! : Math.round(r() * 18000) / 100 - 30;
}
function flag(r: () => number): boolean {
  return r() < 0.5;
}
function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}
/** A count: zero, minus one, a fraction, or a small whole number. */
function count(r: () => number, max: number): number {
  const k = r();
  if (k < 0.06) return 0;
  if (k < 0.1) return -1;
  if (k < 0.12) return 2.5;
  return 1 + Math.floor(r() * max);
}
/** A point of a made-up outline or edge. */
function point(r: () => number): Pt {
  return { x: size(r) - 20, y: size(r) - 20 };
}
function points(r: () => number, max: number): Pt[] {
  return Array.from({ length: Math.floor(r() * max) }, () => point(r));
}

/** A wheel's parts: each part there or absent (null), its sizes made up. */
function wheelOf(r: () => number): Wheel {
  const recess = r() < 0.4 ? null : { web: size(r), diameter: size(r) };
  const hub = r() < 0.5 ? null : { diameter: size(r), left: size(r), right: size(r) };
  const bore = r() < 0.3 ? null : { diameter: size(r), key: r() < 0.5 ? null : { width: size(r), depth: size(r) } };
  const holes = r() < 0.5 ? null : { count: count(r, 12), centreDistance: size(r), diameter: size(r) };
  return { faceWidth: size(r), recess, hub, bore, holes };
}
function gearOf(r: () => number): SpurGear {
  const teeth = (() => {
    const k = r();
    if (k < 0.04) return 0;
    if (k < 0.06) return -3;
    if (k < 0.08) return 1;
    if (k < 0.1) return 401;
    if (k < 0.12) return 2.5;
    return 6 + Math.floor(r() * 60);
  })();
  const profile = pick(r, ["involute", "simplified", "other"]) as unknown as GearProfile;
  return { ...wheelOf(r), pitchDiameter: size(r), teeth, pressureAngle: angle(r), profile };
}
function rackOf(r: () => number): SpurRack {
  const k = r();
  const teeth = k < 0.04 ? 0 : k < 0.06 ? 1 : k < 0.08 ? 2.5 : k < 0.1 ? 60 : 1 + Math.floor(r() * 24);
  return {
    module: size(r),
    pressureAngle: angle(r),
    teeth,
    thickness: size(r),
    faceWidth: size(r),
    allTeeth: flag(r),
    fillet: flag(r),
    pitchLine: flag(r),
  };
}

// The arguments as the module reads them (the routed exports build the same).
function wheelArg(g: Wheel): unknown[] {
  return [
    g.faceWidth,
    g.recess ? [g.recess.web, g.recess.diameter] : null,
    g.hub ? [g.hub.diameter, g.hub.left, g.hub.right] : null,
    g.bore ? [g.bore.diameter, g.bore.key ? 1 : 0, g.bore.key?.width ?? 0, g.bore.key?.depth ?? 0] : null,
    g.holes ? [g.holes.count, g.holes.centreDistance, g.holes.diameter] : null,
  ];
}
function flat(pts: readonly Pt[]): number[] {
  return pts.flatMap((p) => [p.x, p.y]);
}
function gearArgs(g: SpurGear, beyond: number | null): unknown[] {
  return [g.pitchDiameter, g.teeth, g.pressureAngle, g.profile, wheelArg(g), beyond];
}
function rackArgs(r: SpurRack, view: RackView, beyond: number): unknown[] {
  return [r.module, r.pressureAngle, r.teeth, r.thickness, r.faceWidth, r.allTeeth ? 1 : 0, r.fillet ? 1 : 0, r.pitchLine ? 1 : 0, view, beyond];
}

const CASES = 900;

// 101: spurGearFront
{
  const rng = prng(101);
  const r1 = row("spurGearFront");
  for (let i = 0; i < CASES; i++) {
    const g = gearOf(rng);
    const beyond = nullableSize(rng, 0.4);
    r1.cases++;
    if (handedOver(101, gearArgs(g, beyond))) r1.handed++;
    const want = spurGearFrontTs(g, beyond);
    check(same(spurGearFront(g, beyond), want), `spurGearFront case ${i}`);
    if (drawingFull(want)) r1.nonEmpty++;
  }
}

// 102: spurGearSide
{
  const rng = prng(102);
  const r2 = row("spurGearSide");
  for (let i = 0; i < CASES; i++) {
    const g = gearOf(rng);
    const beyond = nullableSize(rng, 0.4);
    r2.cases++;
    if (handedOver(102, gearArgs(g, beyond))) r2.handed++;
    const want = spurGearSideTs(g, beyond);
    check(same(spurGearSide(g, beyond), want), `spurGearSide case ${i}`);
    if (drawingFull(want)) r2.nonEmpty++;
  }
}

// 103: spurRack
{
  const rng = prng(103);
  const r3 = row("spurRack");
  for (let i = 0; i < CASES; i++) {
    const rack = rackOf(rng);
    const view = pick(rng, ["front", "top", "side", "other"] as const) as RackView;
    const beyond = size(rng);
    r3.cases++;
    if (handedOver(103, rackArgs(rack, view, beyond))) r3.handed++;
    const want = spurRackTs(rack, view, beyond);
    check(same(spurRack(rack, view, beyond), want), `spurRack case ${i}`);
    if (drawingFull(want)) r3.nonEmpty++;
  }
}

// 104: wheelFront
{
  const rng = prng(104);
  const r4 = row("wheelFront");
  for (let i = 0; i < CASES; i++) {
    const g = wheelOf(rng);
    const outline = points(rng, 40);
    const pitchDiameter = nullableSize(rng, 0.4);
    const outside = size(rng);
    const beyond = nullableSize(rng, 0.4);
    const pitch = flag(rng);
    const args = [wheelArg(g), flat(outline), pitchDiameter, outside, beyond, pitch ? 1 : 0];
    r4.cases++;
    if (handedOver(104, args)) r4.handed++;
    const want = wheelFrontTs(g, outline, pitchDiameter, outside, beyond, pitch);
    check(same(wheelFront(g, outline, pitchDiameter, outside, beyond, pitch), want), `wheelFront case ${i}`);
    if (drawingFull(want)) r4.nonEmpty++;
  }
}

// 105: wheelSide
{
  const rng = prng(105);
  const r5 = row("wheelSide");
  for (let i = 0; i < CASES; i++) {
    const g = wheelOf(rng);
    const rim = size(rng);
    const pitchDiameter = nullableSize(rng, 0.4);
    const beyond = nullableSize(rng, 0.4);
    const edge = points(rng, 12);
    const args = [wheelArg(g), rim, pitchDiameter, beyond, flat(edge)];
    r5.cases++;
    if (handedOver(105, args)) r5.handed++;
    const want = wheelSideTs(g, rim, pitchDiameter, beyond, edge);
    check(same(wheelSide(g, rim, pitchDiameter, beyond, edge), want), `wheelSide case ${i}`);
    if (drawingFull(want)) r5.nonEmpty++;
  }
}

for (const [name, r] of tally) {
  console.log(`${name}: ${r.cases} cases, ${r.nonEmpty} non-empty, ${r.handed} handed`);
}

// Timing: a typical part of each kind, the TypeScript body against the routed export (module in use).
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
  const gear: SpurGear = {
    pitchDiameter: 48, teeth: 24, pressureAngle: 20, profile: "involute", faceWidth: 12, recess: null,
    hub: { diameter: 20, left: 2, right: 2 }, bore: { diameter: 12, key: { width: 4, depth: 1.8 } }, holes: null,
  };
  time("spurGearFront (24 teeth, keyed hub)", 1000, () => spurGearFrontTs(gear, 5), () => spurGearFront(gear, 5));
  time("spurGearSide (24 teeth, keyed hub)", 2000, () => spurGearSideTs(gear, 5), () => spurGearSide(gear, 5));
  const rack: SpurRack = { module: 2, pressureAngle: 20, teeth: 10, thickness: 6, faceWidth: 12, allTeeth: false, fillet: true, pitchLine: true };
  time("spurRack (10 teeth, ends, filleted)", 2000, () => spurRackTs(rack, "front", 5), () => spurRack(rack, "front", 5));
  const wheel: Wheel = {
    faceWidth: 12, recess: { web: 4, diameter: 40 }, hub: { diameter: 20, left: 2, right: 2 },
    bore: { diameter: 12, key: { width: 4, depth: 1.8 } }, holes: { count: 6, centreDistance: 30, diameter: 6 },
  };
  const rim = circlePoints(24);
  time("wheelFront (6 holes, circle outline)", 2000, () => wheelFrontTs(wheel, rim, 48, 52, 5, false), () => wheelFront(wheel, rim, 48, 52, 5, false));
  time("wheelSide (recess, hub, keyed bore)", 4000, () => wheelSideTs(wheel, 52, 48, 5), () => wheelSide(wheel, 52, 48, 5));
}

console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
if (failures > 0) process.exit(1);
