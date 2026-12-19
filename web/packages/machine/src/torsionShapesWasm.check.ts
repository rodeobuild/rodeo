// Checks machine.wasm (the Rust in ../rust, module 19: torsion_shapes.rs, ops 1901 and 1902) against torsionShapes.ts's
// TypeScript bodies (torsionFrontTs, torsionEndTs): the same values to the bit, on seeded made-up torsion springs: every
// display and beyond, each leg from the front (none, up or down, normal, forward or rearward), each end (none, every
// style, clockwise or not, bends and no bends, the legs left-handed), tiny, huge, zero and negative sizes, few and many
// coils. A call the module hands over (strict) is counted, not compared. A call the TypeScript throws on must be one the
// module hands over. Then times the TypeScript against the module for a typical torsion spring of each kind. Run from web/:
//   npx tsx packages/machine/src/torsionShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is. The coils inside torsionFrontTs
// are drawn by springShapes' routed springDrawing, which has its own check (springShapesWasm.check.ts).

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  torsionEnd,
  torsionEndTs,
  torsionFront,
  torsionFrontTs,
  type EndLeg,
  type EndStyle,
  type FrontLeg,
  type LegDirection,
  type LegOrientation,
  type TorsionEnd,
  type TorsionEndDrawing,
  type TorsionFront,
  type TorsionFrontDrawing,
} from "./torsionShapes.ts";
import type { SpringDisplay } from "./springShapes.ts";

let failures = 0;
const tally = new Map<string, { cases: number; nonEmpty: number; handed: number; threw: number }>();
function row(name: string) {
  let r = tally.get(name);
  if (!r) {
    r = { cases: 0, nonEmpty: 0, handed: 0, threw: 0 };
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

function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}
function flag(r: () => number): boolean {
  return r() < 0.5;
}
/** A made-up scale: a typical millimetre figure, or tiny or huge (the ratios stay the same). */
function scaleOf(r: () => number): number {
  const k = r();
  if (k < 0.7) return 1;
  if (k < 0.8) return 1e-4;
  if (k < 0.9) return 1e4;
  return 0.25;
}
const DISPLAYS: SpringDisplay[] = ["front", "rear", "both", "section", "simple"];
const ZERO_WIRE_DISPLAYS: SpringDisplay[] = ["front", "rear", "simple"];

/** The arguments machine.wasm takes for a front leg, as torsionShapes.ts's routed export sends them. */
function frontLegArgs(leg: FrontLeg | null): unknown[] {
  return leg ? [leg.length, leg.direction, leg.orientation] : [null, "", ""];
}
/** The arguments machine.wasm takes for an end leg, as torsionShapes.ts's routed export sends them. */
function endLegArgs(leg: EndLeg | null): unknown[] {
  return leg ? [leg.length, leg.deflection, leg.style, leg.clockwise ? 1 : 0, leg.bendRadius, leg.bendLength] : [null, 0, "", 0, 0, 0];
}

function frontLegOf(r: () => number, outside: number): FrontLeg | null {
  if (r() < 0.2) return null;
  const direction: LegDirection = flag(r) ? "up" : "down";
  const orientation: LegOrientation = pick<LegOrientation>(r, ["normal", "forward", "rearward"]);
  return { length: outside * (0.3 + r() * 3) * (r() < 0.02 ? 0 : 1), direction, orientation };
}

function endLegOf(r: () => number, outside: number, wire: number): EndLeg | null {
  if (r() < 0.2) return null;
  const style: EndStyle = pick<EndStyle>(r, ["plain", "quarter", "half", "threequarter", "loop"]);
  return {
    length: (outside / 2) * (0.5 + r() * 2),
    deflection: r() < 0.2 ? Math.round(r() * 360) - 180 : r() * 360 - 180,
    style,
    clockwise: flag(r),
    bendRadius: r() < 0.1 ? 0 : wire * (0.5 + r() * 2),
    bendLength: r() < 0.3 ? 0 : r() * outside * 0.5,
  };
}

/** One builder case: the module strict (a hand-off is counted), the TypeScript body (a throw must be a hand-off), then the
 * routed export compared with the TypeScript body to the bit. */
function probe<T>(name: string, op: number, args: unknown[], ts: () => T, routed: () => T, nonEmpty: (v: T) => boolean, label: string): void {
  const r = row(name);
  r.cases++;
  let handed = false;
  try {
    wasm.strict(op, args);
  } catch (err) {
    if (err instanceof HandedToTypeScript) {
      handed = true;
      r.handed++;
    } else throw err;
  }
  let want: T;
  try {
    want = ts();
  } catch {
    r.threw++;
    check(handed, `${name} ${label}: the TypeScript throws, so the module must hand over`);
    return;
  }
  if (nonEmpty(want)) r.nonEmpty++;
  check(same(routed(), want), `${name} ${label}`);
}

const CASES = 900;

// 1901: torsionFront (t, display, beyond)
{
  const name = "torsionFront";
  const r = prng(1901);
  const frontNonEmpty = (d: TorsionFrontDrawing): boolean => d.behind.length + d.front.length + d.spring.lines.length + d.spring.solid.length + d.spring.cuts.length > 0;
  for (let i = 0; i < CASES; i++) {
    const s = scaleOf(r);
    const wireZero = r() < 0.03;
    const wire = wireZero ? 0 : (0.5 + r() * 3) * s;
    const outside = (4 + r() * 20) * s;
    const coils = pick(r, [1, 2, 3, 5, 8, 12, 20]);
    const t: TorsionFront = { outside, wire, coils, left: frontLegOf(r, outside), right: frontLegOf(r, outside), leftHand: flag(r) };
    const display = wireZero ? pick<SpringDisplay>(r, ZERO_WIRE_DISPLAYS) : pick<SpringDisplay>(r, DISPLAYS);
    const beyond = r() < 0.3 ? null : r() < 0.4 ? 0 : s * (1 + r() * 10);
    const args = [t.outside, t.wire, t.coils, ...frontLegArgs(t.left), ...frontLegArgs(t.right), t.leftHand ? 1 : 0, display, beyond];
    probe(name, 1901, args, () => torsionFrontTs(t, display, beyond), () => torsionFront(t, display, beyond), frontNonEmpty, `case ${i} (${display}, wire ${wire})`);
  }
  const rr = row(name);
  console.log(`${name}: ${rr.cases} cases, ${rr.nonEmpty} non-empty, ${rr.handed} handed, ${rr.threw} TypeScript throws`);
}

// 1902: torsionEnd (t, beyond)
{
  const name = "torsionEnd";
  const r = prng(1902);
  const endNonEmpty = (d: TorsionEndDrawing): boolean => d.legs.length + d.lines.length > 0;
  for (let i = 0; i < CASES; i++) {
    const s = scaleOf(r);
    const wire = (0.5 + r() * 3) * s;
    const outside = (4 + r() * 20) * s;
    const t: TorsionEnd = { outside, wire, end1: endLegOf(r, outside, wire), end2: endLegOf(r, outside, wire), leftHand: flag(r) };
    const beyond = r() < 0.3 ? null : r() < 0.4 ? 0 : s * (1 + r() * 10);
    const args = [t.outside, t.wire, ...endLegArgs(t.end1), ...endLegArgs(t.end2), t.leftHand ? 1 : 0, beyond];
    probe(name, 1902, args, () => torsionEndTs(t, beyond), () => torsionEnd(t, beyond), endNonEmpty, `case ${i}`);
  }
  const rr = row(name);
  console.log(`${name}: ${rr.cases} cases, ${rr.nonEmpty} non-empty, ${rr.handed} handed, ${rr.threw} TypeScript throws`);
}

// Timing: a typical torsion spring of each kind, the TypeScript body against the module (per call, best of three). The
// TypeScript body of a front spring draws its coils with springDrawing (module 18), so its time includes that call.
function time(label: string, ts: () => unknown, mod: () => unknown, n: number): void {
  const best = (f: () => unknown): number => {
    let bestMs = Infinity;
    for (let rep = 0; rep < 3; rep++) {
      const t0 = performance.now();
      for (let i = 0; i < n; i++) f();
      bestMs = Math.min(bestMs, (performance.now() - t0) / n);
    }
    return bestMs;
  };
  const tsMs = best(ts);
  const modMs = best(mod);
  console.log(`time ${label}: TS ${(tsMs * 1000).toFixed(2)} us, module ${(modMs * 1000).toFixed(2)} us per call`);
}
{
  const front: TorsionFront = {
    outside: 20,
    wire: 2,
    coils: 6,
    left: { length: 14, direction: "down", orientation: "normal" },
    right: { length: 14, direction: "up", orientation: "rearward" },
    leftHand: false,
  };
  time("torsionFront (6 coils, both, two legs)", () => torsionFrontTs(front, "both", 0), () => torsionFront(front, "both", 0), 200);
  const end: TorsionEnd = {
    outside: 20,
    wire: 2,
    end1: { length: 14, deflection: 30, style: "half", clockwise: false, bendRadius: 2, bendLength: 3 },
    end2: { length: 14, deflection: 20, style: "plain", clockwise: true, bendRadius: 0, bendLength: 0 },
    leftHand: false,
  };
  time("torsionEnd (half bend, plain)", () => torsionEndTs(end, 0), () => torsionEnd(end, 0), 2000);
}

console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
