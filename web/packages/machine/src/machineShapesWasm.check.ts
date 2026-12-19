// Checks machine.wasm (the Rust in ../rust, module 0: machine_shapes.rs, ops 1 to 7) against machineShapes.ts's TypeScript
// bodies (the *Ts functions): the same values to the bit, on seeded made-up parts: every option of every builder, tiny,
// huge, zero and negative sizes, the pattern and thread styles, the through and blind holes, the nullable mouths and
// beyonds. A call the module hands over (strict) is counted, not compared. Then times the TypeScript against the module
// for a typical part of each kind. Run from web/:
//   npx tsx packages/machine/src/machineShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  drilledHole,
  drilledHoleTs,
  holePattern,
  holePatternTs,
  holeReach,
  holeReachTs,
  keyway,
  keywayTs,
  screwThread,
  screwThreadTs,
  slotOutline,
  slotOutlineTs,
  tappedHole,
  tappedHoleTs,
  type DrilledHole,
  type HoleDrawing,
  type HolePattern,
  type ScrewThread,
  type TappedHole,
} from "./machineShapes.ts";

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

/** Whether a drawing has anything in it. */
function drawingFull(d: HoleDrawing | null): boolean {
  return d !== null && (d.outlines.length + d.lines.length + d.circles.length + d.arcs.length > 0);
}

/** A seeded made-up size: zero, negative, tiny, huge, or a typical millimetre figure. */
function size(r: () => number): number {
  const k = r();
  if (k < 0.07) return 0;
  if (k < 0.14) return -(r() * 60);
  if (k < 0.2) return 1e-7 * (1 + r());
  if (k < 0.24) return 1e5 * (1 + r());
  return Math.round(r() * 8000) / 100;
}
/** An angle in degrees: a drill point, a countersink, or one past the legal range. */
function angle(r: () => number): number {
  const picks = [60, 90, 118, 120, 0, 180, 45, 175];
  return r() < 0.6 ? picks[Math.floor(r() * picks.length)]! : Math.round(r() * 22000) / 100 - 20;
}
function flag(r: () => number): boolean {
  return r() < 0.5;
}
function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}
function nullable(r: () => number, pNull: number): number | null {
  return r() < pNull ? null : size(r);
}
function point(r: () => number): Pt {
  return r() < 0.1 ? { x: 0, y: 0 } : { x: size(r) - 20, y: size(r) - 20 };
}
function intCount(r: () => number, max: number): number {
  const k = r();
  if (k < 0.06) return 0;
  if (k < 0.1) return -1;
  return 1 + Math.floor(r() * max);
}

const CASES = 900;

// 1: drilledHole
{
  const name = "drilledHole";
  const r = prng(101);
  for (let i = 0; i < CASES; i++) {
    const h: DrilledHole = {
      diameter: size(r),
      depth: size(r),
      blind: flag(r),
      pointAngle: angle(r),
      // "bogus" is no style at all: the TypeScript reads it as a mouth it does not know, and so does the module
      style: pick(r, ["plain", "counterbored", "countersunk", "plain", "counterbored", "countersunk", "bogus"]) as DrilledHole["style"],
      mouthDiameter: size(r),
      counterboreDepth: size(r),
      countersinkAngle: angle(r),
    };
    const view = pick(r, ["top", "side"] as const);
    const args = [h.diameter, h.depth, h.blind ? 1 : 0, h.pointAngle, h.style, h.mouthDiameter, h.counterboreDepth, h.countersinkAngle, view];
    const row1 = row(name);
    row1.cases++;
    let got: unknown;
    try {
      got = wasm.strict(1, args);
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        row1.handed++;
        continue;
      }
      throw err;
    }
    void got;
    const want = drilledHoleTs(h, view);
    const routed = drilledHole(h, view);
    check(same(routed, want), `${name} case ${i}`);
    if (drawingFull(want)) row1.nonEmpty++;
  }
}

// 2: tappedHole
{
  const name = "tappedHole";
  const r = prng(202);
  for (let i = 0; i < CASES; i++) {
    const h: TappedHole = {
      diameter: size(r),
      tapDrill: size(r),
      threadDepth: size(r),
      drillDepth: size(r),
      blind: flag(r),
      pointAngle: angle(r),
    };
    const view = pick(r, ["top", "side"] as const);
    const row2 = row(name);
    row2.cases++;
    try {
      wasm.strict(2, [h.diameter, h.tapDrill, h.threadDepth, h.drillDepth, h.blind ? 1 : 0, h.pointAngle, view]);
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        row2.handed++;
        continue;
      }
      throw err;
    }
    const want = tappedHoleTs(h, view);
    check(same(tappedHole(h, view), want), `${name} case ${i}`);
    if (drawingFull(want)) row2.nonEmpty++;
  }
}

// 3: holeReach
{
  const name = "holeReach";
  const r = prng(303);
  for (let i = 0; i < CASES; i++) {
    const radius = size(r);
    const depth = size(r);
    const blind = flag(r);
    const pa = angle(r);
    const row3 = row(name);
    row3.cases++;
    try {
      wasm.strict(3, [radius, depth, blind ? 1 : 0, pa]);
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        row3.handed++;
        continue;
      }
      throw err;
    }
    const want = holeReachTs(radius, depth, blind, pa);
    check(Object.is(holeReach(radius, depth, blind, pa), want), `${name} case ${i}`);
    row3.nonEmpty++;
  }
}

// 4: slotOutline
{
  const name = "slotOutline";
  const r = prng(404);
  for (let i = 0; i < CASES; i++) {
    const a = point(r);
    const b = r() < 0.08 ? { ...a } : point(r);
    const width = size(r);
    const row4 = row(name);
    row4.cases++;
    try {
      wasm.strict(4, [[a.x, a.y], [b.x, b.y], width]);
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        row4.handed++;
        continue;
      }
      throw err;
    }
    const want = slotOutlineTs(a, b, width);
    check(same(slotOutline(a, b, width), want), `${name} case ${i}`);
    if (want !== null) row4.nonEmpty++;
  }
}

// 5: holePattern
{
  const name = "holePattern";
  const r = prng(505);
  for (let i = 0; i < CASES; i++) {
    const p: HolePattern = {
      kind: pick(r, ["rectangular", "circle"] as const),
      rows: intCount(r, 22),
      columns: intCount(r, 22),
      rowSpacing: size(r),
      columnSpacing: size(r),
      count: intCount(r, 450),
      circleDiameter: size(r),
      hole: pick(r, ["round", "tapped", "slotted"] as const),
      diameter: size(r),
      tapDrill: size(r),
      slotWidth: size(r),
      slotLength: size(r),
      mouth: nullable(r, 0.4),
    };
    const beyond = nullable(r, 0.3);
    const row5 = row(name);
    row5.cases++;
    try {
      wasm.strict(5, [p.kind, p.rows, p.columns, p.rowSpacing, p.columnSpacing, p.count, p.circleDiameter, p.hole, p.diameter, p.tapDrill, p.slotWidth, p.slotLength, p.mouth, beyond]);
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        row5.handed++;
        continue;
      }
      if (err instanceof Error && /null|not finite|points? is/.test(err.message)) {
        row5.threw++;
        continue;
      }
      throw err;
    }
    let want: HoleDrawing | null;
    try {
      want = holePatternTs(p, beyond);
    } catch {
      row5.threw++;
      continue;
    }
    check(same(holePattern(p, beyond), want), `${name} case ${i}`);
    if (drawingFull(want)) row5.nonEmpty++;
  }
}

// 6: screwThread
{
  const name = "screwThread";
  const r = prng(606);
  for (let i = 0; i < CASES; i++) {
    const length = size(r);
    const t: ScrewThread = {
      diameter: size(r),
      length,
      threadLength: r() < 0.7 ? length * r() : size(r),
      pitch: r() < 0.1 ? 0 : size(r) / 4,
      // "none" is no style: the outline alone, as the TypeScript draws it
      style: pick(r, ["simplified", "schematic", "detailed", "none"]) as ScrewThread["style"],
      shankAtPitch: flag(r),
      chamfered: flag(r),
    };
    const beyond = nullable(r, 0.4);
    const row6 = row(name);
    row6.cases++;
    try {
      wasm.strict(6, [t.diameter, t.length, t.threadLength, t.pitch, t.style, t.shankAtPitch ? 1 : 0, t.chamfered ? 1 : 0, beyond]);
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        row6.handed++;
        continue;
      }
      throw err;
    }
    const want = screwThreadTs(t, beyond);
    check(same(screwThread(t, beyond), want), `${name} case ${i}`);
    if (drawingFull(want)) row6.nonEmpty++;
  }
}

// 7: keyway
{
  const name = "keyway";
  const r = prng(707);
  for (let i = 0; i < CASES; i++) {
    const diameter = size(r);
    const width = size(r);
    const depth = size(r);
    const hub = flag(r);
    const beyond = nullable(r, 0.4);
    const row7 = row(name);
    row7.cases++;
    try {
      wasm.strict(7, [diameter, width, depth, hub ? 1 : 0, beyond]);
    } catch (err) {
      if (err instanceof HandedToTypeScript) {
        row7.handed++;
        continue;
      }
      throw err;
    }
    const want = keywayTs(diameter, width, depth, hub, beyond);
    check(same(keyway(diameter, width, depth, hub, beyond), want), `${name} case ${i}`);
    if (drawingFull(want)) row7.nonEmpty++;
  }
}

for (const [name, r] of tally) {
  console.log(`${name}: ${r.cases} cases, ${r.nonEmpty} non-empty, ${r.handed} handed, ${r.threw} threw in both`);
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
  const hole: DrilledHole = { diameter: 8.5, depth: 20, blind: true, pointAngle: 118, style: "countersunk", mouthDiameter: 16, counterboreDepth: 0, countersinkAngle: 90 };
  time("drilledHole (countersunk blind)", 4000, () => drilledHoleTs(hole, "side"), () => drilledHole(hole, "side"));
  const pattern: HolePattern = {
    kind: "rectangular", rows: 4, columns: 4, rowSpacing: 50, columnSpacing: 40, count: 0, circleDiameter: 0,
    hole: "round", diameter: 9, tapDrill: 0, slotWidth: 0, slotLength: 0, mouth: null,
  };
  time("holePattern (4 x 4 round)", 2000, () => holePatternTs(pattern, 10), () => holePattern(pattern, 10));
  const thread: ScrewThread = { diameter: 10, length: 40, threadLength: 30, pitch: 1.5, style: "detailed", shankAtPitch: true, chamfered: true };
  time("screwThread (M10 detailed)", 2000, () => screwThreadTs(thread, 5), () => screwThread(thread, 5));
  time("keyway (25 mm shaft)", 4000, () => keywayTs(25, 8, 4, false, 6), () => keyway(25, 8, 4, false, 6));
  time("slotOutline (30 mm slot)", 4000, () => slotOutlineTs({ x: 0, y: 0 }, { x: 30, y: 0 }, 8), () => slotOutline({ x: 0, y: 0 }, { x: 30, y: 0 }, 8));
}

console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
if (failures > 0) process.exit(1);
