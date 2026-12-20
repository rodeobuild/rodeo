// Checks machine.wasm (the Rust in ../rust, module 2: pulley_shapes.rs, ops 201 to 203) against pulleyShapes.ts's TypeScript
// bodies (the *Ts functions): the same values to the bit, on seeded made-up pulleys: one to ten grooves, square, rounded and
// round-belt grooves, solid and spoked webs, the hubs, recesses and bores, the root circle and the beyonds, tiny, huge,
// zero, negative and non-finite sizes. A call the module hands over (strict) is counted, not compared. Then times the
// TypeScript against the module for a typical part of each kind. Run from web/:
//   npx tsx packages/machine/src/pulleyShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wheelArgs, type Wheel } from "./gearShapes.ts";
import { wasm } from "./wasm.ts";
import { pulleyFront, pulleyFrontTs, pulleySide, pulleySideTs, spokeOpenings, spokeOpeningsTs, type Groove, type Pulley } from "./pulleyShapes.ts";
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
function flag(r: () => number): boolean {
  return r() < 0.5;
}
/** A count: zero, minus one, a fraction, or a whole number up to max. */
function count(r: () => number, max: number): number {
  const k = r();
  if (k < 0.05) return 0;
  if (k < 0.08) return -1;
  if (k < 0.1) return 2.5;
  return 1 + Math.floor(r() * max);
}

/** A groove: a V (its angle, width and depth), its corners rounded (or none), a round belt's small angle among them. */
function grooveOf(r: () => number): Groove {
  const angle = pick(r, [34, 38, 40, 60, 90, 119, 120, 0, -5]);
  const radius = r() < 0.3 ? 0 : r() < 0.85 ? Math.round(r() * 200) / 100 : size(r);
  return { depth: size(r), width: size(r), angle, radius };
}

/** A wheel's parts: each part there or absent (null), its sizes made up. */
function wheelOf(r: () => number): Wheel {
  const recess = r() < 0.4 ? null : { web: size(r), diameter: size(r) };
  const hub = r() < 0.5 ? null : { diameter: size(r), left: size(r), right: size(r) };
  const bore = r() < 0.3 ? null : { diameter: size(r), key: r() < 0.5 ? null : { width: size(r), depth: size(r) } };
  const holes = r() < 0.5 ? null : { count: count(r, 8), centreDistance: size(r), diameter: size(r) };
  return { faceWidth: size(r), recess, hub, bore, holes };
}

function pulleyOf(r: () => number): Pulley {
  const spokes = r() < 0.5 ? null : { count: count(r, 40), share: pick(r, [0, 0.5, 0.6, 1, 1.2, -0.3, 1e-6]) };
  const grooves = r() < 0.06 ? 0 : r() < 0.08 ? 11 : r() < 0.12 ? 2.5 : 1 + Math.floor(r() * 10);
  return {
    ...wheelOf(r),
    outside: size(r),
    groove: grooveOf(r),
    grooves,
    first: size(r),
    between: size(r),
    spokes,
  };
}

/** The pulley's arguments as machine.wasm reads them (the routed exports build the same). */
function pulleyArgs(p: Pulley): unknown[] {
  return [p.outside, [p.groove.depth, p.groove.width, p.groove.angle, p.groove.radius], p.grooves, p.first, p.between, p.spokes ? [p.spokes.count, p.spokes.share] : null, wheelArgs(p)];
}

const CASES = 900;

// 201: pulleyFront
{
  const rng = prng(201);
  const r1 = row("pulleyFront");
  for (let i = 0; i < CASES; i++) {
    const p = pulleyOf(rng);
    const beyond = nullableSize(rng, 0.4);
    const root = flag(rng);
    r1.cases++;
    if (handedOver(201, [...pulleyArgs(p), beyond, root ? 1 : 0])) r1.handed++;
    const want = pulleyFrontTs(p, beyond, root);
    check(same(pulleyFront(p, beyond, root), want), `pulleyFront case ${i}`);
    if (drawingFull(want)) r1.nonEmpty++;
  }
}

// 202: pulleySide
{
  const rng = prng(202);
  const r2 = row("pulleySide");
  for (let i = 0; i < CASES; i++) {
    const p = pulleyOf(rng);
    const beyond = nullableSize(rng, 0.4);
    r2.cases++;
    if (handedOver(202, [...pulleyArgs(p), beyond])) r2.handed++;
    const want = pulleySideTs(p, beyond);
    check(same(pulleySide(p, beyond), want), `pulleySide case ${i}`);
    if (drawingFull(want)) r2.nonEmpty++;
  }
}

// 203: spokeOpenings (the openings of a spoked web; the ones wormShapes draws use the same call)
{
  const rng = prng(203);
  const r3 = row("spokeOpenings");
  for (let i = 0; i < CASES; i++) {
    const made = pulleyOf(rng);
    // half the cases are a spoked web with its hub and recess, so the openings are drawn; the rest are as made
    const p: Pulley =
      i % 2 === 0
        ? { ...made, spokes: { count: 2 + Math.floor(rng() * 30), share: pick(rng, [0.3, 0.6, 1, 1.2]) }, hub: { diameter: 5 + rng() * 60, left: 0, right: 0 }, recess: { web: 6, diameter: 80 + rng() * 60 } }
        : made;
    const args = [p.spokes ? [p.spokes.count, p.spokes.share] : null, p.hub ? [p.hub.diameter, p.hub.left, p.hub.right] : null, p.recess ? [p.recess.web, p.recess.diameter] : null];
    r3.cases++;
    if (handedOver(203, args)) r3.handed++;
    const want = spokeOpeningsTs(p);
    check(same(spokeOpenings(p), want), `spokeOpenings case ${i}`);
    if (want.length > 0) r3.nonEmpty++;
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
  const belt: Pulley = {
    outside: 120, groove: { depth: 8, width: 10, angle: 38, radius: 0.5 }, grooves: 3, first: 14, between: 16,
    spokes: { count: 6, share: 0.6 }, faceWidth: 48, recess: { web: 8, diameter: 96 }, hub: { diameter: 40, left: 4, right: 4 },
    bore: { diameter: 25, key: { width: 8, depth: 3.3 } }, holes: null,
  };
  time("pulleyFront (3 grooves, spokes)", 2000, () => pulleyFrontTs(belt, 5, true), () => pulleyFront(belt, 5, true));
  time("pulleySide (3 grooves, spokes)", 2000, () => pulleySideTs(belt, 5), () => pulleySide(belt, 5));
  time("spokeOpenings (6 spokes)", 4000, () => spokeOpeningsTs(belt), () => spokeOpenings(belt));
}

console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
if (failures > 0) process.exit(1);
