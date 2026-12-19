// Checks machine.wasm (the Rust in ../rust, module 6: bearing_shapes.rs, ops 601 to 602 so far: the lock nuts) against
// bearingShapes.ts's TypeScript bodies (the *Ts functions): the same values to the bit, on seeded lock nuts: the catalogue's
// KM 0 to KM 20 and made-up ones, with and without the tab washer, the beyonds; tiny, huge, zero, negative and non-finite
// sizes. A call the module hands over (strict) is counted, not compared. Then times the TypeScript against the module for a
// typical nut. Run from web/:
//   npx tsx packages/machine/src/bearingShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  LOCK_NUTS,
  lockNutFront,
  lockNutFrontTs,
  lockNutSide,
  lockNutSideTs,
  type LockNutSize,
  bearingSide,
  bearingSideTs,
  bearingFront,
  bearingFrontTs,
  radialArgs,
  taperedSide,
  taperedSideTs,
  taperedFront,
  taperedFrontTs,
  taperedArgs,
  type TaperedBearing,
  thrustSide,
  thrustSideTs,
  thrustFront,
  thrustFrontTs,
  thrustArgs,
  type ThrustBearing,
  type BallBearing,
  type RollerBearing,
  type NeedleBearing,
} from "./bearingShapes.ts";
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
function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}

/** A lock nut: a catalogue one half the time, made up otherwise. */
function nutOf(r: () => number): LockNutSize {
  if (r() < 0.5) return pick(r, LOCK_NUTS);
  return { id: "made", thread: size(r), pitch: size(r), outside: size(r), face: size(r), width: size(r), slot: size(r), slotDepth: size(r), washer: size(r) };
}

function nutArgs(n: LockNutSize): number[] {
  return [n.thread, n.pitch, n.outside, n.face, n.width, n.slot, n.slotDepth, n.washer];
}

const CASES = 900;

// 601: lockNutFront
{
  const rng = prng(601);
  const r1 = row("lockNutFront");
  for (let i = 0; i < CASES; i++) {
    const n = nutOf(rng);
    const washer = rng() < 0.5;
    const beyond = nullableSize(rng, 0.4);
    r1.cases++;
    if (handedOver(601, [...nutArgs(n), washer ? 1 : 0, beyond])) r1.handed++;
    const want = lockNutFrontTs(n, washer, beyond);
    check(same(lockNutFront(n, washer, beyond), want), `lockNutFront case ${i}`);
    if (drawingFull(want)) r1.nonEmpty++;
  }
}

// 601 with a slot of nothing, a hair or NaN and the washer on: the tabs stop at 360 on both sides (they used to grow
// without end)
{
  const r1 = row("lockNutFront");
  for (const slot of [0, -0, 1e-9, -1, NaN]) {
    for (const beyond of [null, 3]) {
      const n = { ...LOCK_NUTS[5]!, slot };
      r1.cases++;
      if (handedOver(601, [...nutArgs(n), 1, beyond])) r1.handed++;
      const want = lockNutFrontTs(n, true, beyond);
      check(same(lockNutFront(n, true, beyond), want), `lockNutFront slot ${slot} washer on, beyond ${beyond}`);
      check(want.arcs.length <= 361, `lockNutFront slot ${slot}: at most 360 tabs (${want.arcs.length - 1} arcs of tabs)`);
      if (drawingFull(want)) r1.nonEmpty++;
    }
  }
}

// 602: lockNutSide
{
  const rng = prng(602);
  const r2 = row("lockNutSide");
  for (let i = 0; i < CASES; i++) {
    const n = nutOf(rng);
    const beyond = nullableSize(rng, 0.4);
    r2.cases++;
    if (handedOver(602, [...nutArgs(n), beyond])) r2.handed++;
    const want = lockNutSideTs(n, beyond);
    check(same(lockNutSide(n, beyond), want), `lockNutSide case ${i}`);
    if (drawingFull(want)) r2.nonEmpty++;
  }
}

// ---- radial bearings: 603 bearingSide, 604 bearingFront ----

type Radial = BallBearing | RollerBearing | NeedleBearing;
const BALL_TYPES = ["single-radial", "single-angular", "double-radial", "double-angular"] as const;
const ROLLER_TYPES = ["single-separable", "single", "single-self", "double", "double-self"] as const;
const NEEDLE_TYPES = ["machined", "drawn"] as const;

/** A seeded radial bearing: a made-up one half the time (sized as a bearing), else any sizes; every kind and type. */
function radialOf(r: () => number): Radial {
  const sized = r() < 0.5;
  const inside = sized ? 5 + r() * 200 : size(r);
  const outside = sized ? inside + 2 + r() * 100 : size(r);
  const width = sized ? 3 + r() * 60 : size(r);
  const detail = r() < 0.5;
  const k = r();
  if (k < 0.34) return { kind: "ball", type: pick(r, BALL_TYPES), inside, outside, width, detail };
  if (k < 0.67) return { kind: "roller", type: pick(r, ROLLER_TYPES), inside, outside, width, detail };
  // rows: mostly 0 to 4, and a few that are not whole, not positive or not numbers
  const rows = r() < 0.85 ? Math.floor(r() * 5) : pick(r, [2.5, -1, NaN, 0, 1.9]);
  return { kind: "needle", type: pick(r, NEEDLE_TYPES), inside, outside, width, detail, rows, innerRing: r() < 0.5 };
}

const RADIAL_CASES = 900;
const RADIAL_GRID: [number, number, number][] = [
  [10, 22, 6],
  [0, 0, 0],
  [1e-7, 2e-7, 1e-7],
  [1e5, 1.2e5, 1e4],
  [20, -30, 5],
  [30, 20, -5],
  [NaN, 20, 5],
];

// 603 and 604: every kind and type, detail or not, the inner ring or not, beyond or not, on the made-up series and a grid of
// tiny, huge, zero, negative and not-a-number sizes
{
  const rng = prng(603);
  const r3 = row("bearingSide");
  const r4 = row("bearingFront");
  const cases: { b: Radial; beyond: number | null; tag: string }[] = [];
  for (let i = 0; i < RADIAL_CASES; i++) cases.push({ b: radialOf(rng), beyond: nullableSize(rng, 0.4), tag: `case ${i}` });
  for (const ty of BALL_TYPES) {
    for (const detail of [true, false]) {
      for (const [inside, outside, width] of RADIAL_GRID) {
        for (const beyond of [null, 3]) cases.push({ b: { kind: "ball", type: ty, inside, outside, width, detail }, beyond, tag: `grid ball ${ty}` });
      }
    }
  }
  for (const ty of ROLLER_TYPES) {
    for (const detail of [true, false]) {
      for (const [inside, outside, width] of RADIAL_GRID) {
        for (const beyond of [null, 3]) cases.push({ b: { kind: "roller", type: ty, inside, outside, width, detail }, beyond, tag: `grid roller ${ty}` });
      }
    }
  }
  for (const ty of NEEDLE_TYPES) {
    for (const detail of [true, false]) {
      for (const [inside, outside, width] of RADIAL_GRID) {
        for (const beyond of [null, 3]) {
          for (const rows of [0, 1, 2, 4, 2.5, -1]) {
            for (const innerRing of [true, false]) {
              cases.push({ b: { kind: "needle", type: ty, inside, outside, width, detail, rows, innerRing }, beyond, tag: `grid needle ${ty} rows ${rows}` });
            }
          }
        }
      }
    }
  }
  for (const { b, beyond, tag } of cases) {
    r3.cases++;
    r4.cases++;
    if (handedOver(603, [...radialArgs(b), beyond])) r3.handed++;
    if (handedOver(604, [...radialArgs(b), beyond])) r4.handed++;
    const want3 = bearingSideTs(b, beyond);
    check(same(bearingSide(b, beyond), want3), `bearingSide ${tag}`);
    if (drawingFull(want3)) r3.nonEmpty++;
    const want4 = bearingFrontTs(b, beyond);
    check(same(bearingFront(b, beyond), want4), `bearingFront ${tag}`);
    if (drawingFull(want4)) r4.nonEmpty++;
  }
}

// ---- tapered roller bearings: 605 taperedSide, 606 taperedFront ----

/** A seeded tapered bearing: a made-up one half the time (sized as one), else any sizes; single or double, detail, retainers. */
function taperedOf(r: () => number): TaperedBearing {
  const sized = r() < 0.5;
  const inside = sized ? 20 + r() * 150 : size(r);
  const outside = sized ? inside + 10 + r() * 150 : size(r);
  return {
    type: r() < 0.5 ? "single" : "double",
    inside,
    outside,
    innerWidth: sized ? 8 + r() * 40 : size(r),
    outerWidth: sized ? 6 + r() * 30 : size(r),
    space: sized ? r() * 6 : size(r),
    projection: sized ? r() * 6 : size(r),
    retainers: r() < 0.5,
    detail: r() < 0.6,
  };
}

const TAPERED_GRID: [number, number, number, number, number, number][] = [
  [40, 80, 18, 16, 2, 3],
  [0, 0, 0, 0, 0, 0],
  [1e-7, 2e-7, 1e-7, 1e-7, 1e-7, 1e-7],
  [1e5, 1.2e5, 1e4, 1e4, 10, 10],
  [20, 30, -8, 6, -1, 2],
  [30, 20, 5, 5, 2, 2],
  [NaN, 80, 18, 16, 2, 3],
];

// 605 and 606: both types, detail or not, retainers or not, beyond or not, on the made-up series and the grid
{
  const rng = prng(605);
  const r5 = row("taperedSide");
  const r6 = row("taperedFront");
  const cases: { t: TaperedBearing; beyond: number | null; tag: string }[] = [];
  for (let i = 0; i < CASES; i++) cases.push({ t: taperedOf(rng), beyond: nullableSize(rng, 0.4), tag: `case ${i}` });
  for (const type of ["single", "double"] as const) {
    for (const detail of [true, false]) {
      for (const retainers of [true, false]) {
        for (const [inside, outside, innerWidth, outerWidth, space, projection] of TAPERED_GRID) {
          for (const beyond of [null, 3]) {
            cases.push({ t: { type, inside, outside, innerWidth, outerWidth, space, projection, retainers, detail }, beyond, tag: `grid ${type}` });
          }
        }
      }
    }
  }
  for (const { t, beyond, tag } of cases) {
    r5.cases++;
    r6.cases++;
    if (handedOver(605, [...taperedArgs(t), beyond])) r5.handed++;
    if (handedOver(606, [...taperedArgs(t), beyond])) r6.handed++;
    const want5 = taperedSideTs(t, beyond);
    check(same(taperedSide(t, beyond), want5), `taperedSide ${tag}`);
    if (drawingFull(want5)) r5.nonEmpty++;
    const want6 = taperedFrontTs(t, beyond);
    check(same(taperedFront(t, beyond), want6), `taperedFront ${tag}`);
    if (drawingFull(want6)) r6.nonEmpty++;
  }
}

// ---- thrust bearings: 607 thrustSide, 608 thrustFront ----

const THRUST_TYPES = ["single-ball", "double-ball", "roller"] as const;
const RACEWAYS = ["grooved", "flat"] as const;

/** A seeded thrust bearing: a made-up one half the time (sized as one), else any sizes; every type and raceway. */
function thrustOf(r: () => number): ThrustBearing {
  const sized = r() < 0.5;
  const inside = sized ? 15 + r() * 150 : size(r);
  const outside = sized ? inside + 10 + r() * 120 : size(r);
  return {
    type: pick(r, THRUST_TYPES),
    raceway: pick(r, RACEWAYS),
    inside,
    outside,
    thickness: sized ? 4 + r() * 40 : size(r),
    retainers: r() < 0.5,
    detail: r() < 0.6,
  };
}

const THRUST_GRID: [number, number, number][] = [
  [40, 80, 18],
  [0, 0, 0],
  [1e-7, 2e-7, 1e-7],
  [1e5, 1.2e5, 1e4],
  [20, -30, 5],
  [30, 20, -5],
  [NaN, 80, 18],
];

// 607 and 608: every type and raceway, detail or not, retainers or not, beyond or not, on the made-up series and the grid
{
  const rng = prng(607);
  const r7 = row("thrustSide");
  const r8 = row("thrustFront");
  const cases: { t: ThrustBearing; beyond: number | null; tag: string }[] = [];
  for (let i = 0; i < CASES; i++) cases.push({ t: thrustOf(rng), beyond: nullableSize(rng, 0.4), tag: `case ${i}` });
  for (const type of THRUST_TYPES) {
    for (const raceway of RACEWAYS) {
      for (const detail of [true, false]) {
        for (const retainers of [true, false]) {
          for (const [inside, outside, thickness] of THRUST_GRID) {
            for (const beyond of [null, 3]) {
              cases.push({ t: { type, raceway, inside, outside, thickness, retainers, detail }, beyond, tag: `grid ${type} ${raceway}` });
            }
          }
        }
      }
    }
  }
  for (const { t, beyond, tag } of cases) {
    r7.cases++;
    r8.cases++;
    if (handedOver(607, [...thrustArgs(t), beyond])) r7.handed++;
    if (handedOver(608, [...thrustArgs(t), beyond])) r8.handed++;
    const want7 = thrustSideTs(t, beyond);
    check(same(thrustSide(t, beyond), want7), `thrustSide ${tag}`);
    if (drawingFull(want7)) r7.nonEmpty++;
    const want8 = thrustFrontTs(t, beyond);
    check(same(thrustFront(t, beyond), want8), `thrustFront ${tag}`);
    if (drawingFull(want8)) r8.nonEmpty++;
  }
}

// Timing: a typical nut, the TypeScript body against the routed export (module in use).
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
  const km10 = LOCK_NUTS.find((n) => n.id === "KM10") ?? LOCK_NUTS[0]!;
  time("lockNutFront (KM 10, washer)", 4000, () => lockNutFrontTs(km10, true, 5), () => lockNutFront(km10, true, 5));
  time("lockNutSide (KM 10)", 4000, () => lockNutSideTs(km10, 5), () => lockNutSide(km10, 5));
  const roller: RollerBearing = { kind: "roller", type: "single", inside: 40, outside: 80, width: 18, detail: true };
  const ball: BallBearing = { kind: "ball", type: "single-angular", inside: 40, outside: 80, width: 18, detail: true };
  time("bearingSide (roller, detail)", 2000, () => bearingSideTs(roller, 5), () => bearingSide(roller, 5));
  time("bearingFront (roller, detail)", 2000, () => bearingFrontTs(roller, 5), () => bearingFront(roller, 5));
  time("bearingFront (ball angular, detail)", 2000, () => bearingFrontTs(ball, 5), () => bearingFront(ball, 5));
  const tapered: TaperedBearing = { type: "double", inside: 40, outside: 80, innerWidth: 18, outerWidth: 16, space: 2, projection: 3, retainers: true, detail: true };
  time("taperedSide (double, detail)", 2000, () => taperedSideTs(tapered, 5), () => taperedSide(tapered, 5));
  time("taperedFront (double, detail)", 2000, () => taperedFrontTs(tapered, 5), () => taperedFront(tapered, 5));
  const thrust: ThrustBearing = { type: "double-ball", raceway: "grooved", inside: 40, outside: 80, thickness: 20, retainers: true, detail: true };
  time("thrustSide (double ball, detail)", 2000, () => thrustSideTs(thrust, 5), () => thrustSide(thrust, 5));
  time("thrustFront (double ball, detail)", 2000, () => thrustFrontTs(thrust, 5), () => thrustFront(thrust, 5));
}

for (const [name, r] of tally) {
  console.log(`${name}: ${r.cases} cases, ${r.nonEmpty} non-empty, ${r.handed} handed`);
}

console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
if (failures > 0) process.exit(1);
