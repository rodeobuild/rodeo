// Checks machine.wasm (the Rust in ../rust/src/worm_shapes.rs, module 8: op 801 wormDrawing) against wormShapes.ts's TypeScript
// body (wormDrawingTs): the same values to the bit, on seeded made-up worms and a grid of profiles, views, hubs (standing out
// or set in), bores with and without keyways, beyonds, and tiny, huge, zero, negative and not-a-number sizes. A call the module
// hands over (strict) is counted, not compared. A detailed worm's front view with a pitch that is not above 0, or more than
// 2000 turns, is refused by both bodies: the TypeScript throws, and the module must refuse too. Then times the TypeScript
// against the module for a typical worm. Run from web/:
//   npx tsx packages/machine/src/wormShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { wormDrawing, wormDrawingTs, MAX_WORM_TURNS, type Worm, type WormView } from "./wormShapes.ts";
import type { HoleDrawing } from "./machineShapes.ts";

let failures = 0;
const tally = new Map<string, { cases: number; nonEmpty: number; handed: number; refused: number }>();
function row(name: string) {
  let r = tally.get(name);
  if (!r) {
    r = { cases: 0, nonEmpty: 0, handed: 0, refused: 0 };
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
  return d !== null && d.outlines.length + d.lines.length + d.circles.length + d.arcs.length > 0;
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

/** Whether a call throws. */
function threw(f: () => unknown): boolean {
  try {
    f();
    return false;
  } catch {
    return true;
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

const VIEWS: readonly WormView[] = ["front", "right", "left", "sideSection", "frontSection"];
const PROFILES = ["detailed", "schematic"] as const;

/** A seeded worm: sized like a real one half the time, else any sizes; a hub and a bore sometimes, sometimes not. */
function wormOf(r: () => number): Worm {
  const sized = r() < 0.5;
  const axialPitch = sized ? 1 + r() * 12 : size(r);
  const pitchDiameter = sized ? 20 + r() * 60 : size(r);
  const hub = r() < 0.5 ? null : { diameter: sized ? 10 + r() * 30 : size(r), left: sized ? r() * 10 - 3 : size(r), right: sized ? r() * 10 - 3 : size(r) };
  const bore = r() < 0.5 ? null : { diameter: sized ? 4 + r() * 12 : size(r), key: r() < 0.5 ? null : { width: sized ? 1 + r() * 4 : size(r), depth: sized ? 0.5 + r() * 2 : size(r) } };
  return {
    pitchDiameter,
    axialPitch,
    pressureAngle: sized ? 14.5 + r() * 10 : size(r),
    starts: 1 + Math.floor(r() * 4),
    faceWidth: sized ? 5 + r() * 60 : size(r),
    profile: pick(r, PROFILES),
    hub,
    bore,
  };
}

const CASES = 900;

// 801: wormDrawing. The seeded worms, then a grid of profiles, views, hubs, bores, beyonds, starts, and sizes that are tiny,
// huge, zero, negative or not a number
{
  const rng = prng(801);
  const r1 = row("wormDrawing");
  const cases: { w: Worm; view: WormView; beyond: number | null; tag: string }[] = [];
  for (let i = 0; i < CASES; i++) cases.push({ w: wormOf(rng), view: pick(rng, VIEWS), beyond: rng() < 0.4 ? null : size(rng), tag: `case ${i}` });
  const hubs = [null, { diameter: 20, left: 5, right: 0 }, { diameter: 20, left: -3, right: 4 }];
  const bores = [null, { diameter: 10, key: null }, { diameter: 10, key: { width: 3, depth: 1.5 } }];
  for (const profile of PROFILES) {
    for (const view of VIEWS) {
      for (const hub of hubs) {
        for (const bore of bores) {
          for (const beyond of [null, 3]) {
            for (const [starts, axialPitch, faceWidth] of [
              [1, 5, 20],
              [3, 2, 20],
              [2, 4, 0],
              [4, 6, -5],
              [1, 1e-7, 20],
              [1, 1e5, 20],
              [2, 5, NaN],
            ] as const) {
              cases.push({ w: { pitchDiameter: 40, axialPitch, pressureAngle: 20, starts, faceWidth, profile, hub, bore }, view, beyond, tag: `grid ${profile} ${view} starts ${starts} pitch ${axialPitch}` });
            }
          }
        }
      }
    }
  }
  for (const { w, view, beyond, tag } of cases) {
    r1.cases++;
    const turnRefusal = (view === "front" || view === "frontSection") && w.profile !== "schematic";
    if (handedOver(801, [w.pitchDiameter, w.axialPitch, w.pressureAngle, w.starts, w.faceWidth, w.profile, w.hub ? 1 : 0, w.hub?.diameter ?? 0, w.hub?.left ?? 0, w.hub?.right ?? 0, w.bore ? 1 : 0, w.bore?.diameter ?? 0, w.bore?.key ? 1 : 0, w.bore?.key?.width ?? 0, w.bore?.key?.depth ?? 0, view, beyond])) r1.handed++;
    let want: HoleDrawing | null = null;
    try {
      want = wormDrawingTs(w, view, beyond);
    } catch {
      // the TypeScript refuses it (a detailed front view past its turn bound, or a pitch not above 0): the module must too
      r1.refused++;
      check(turnRefusal && !(w.axialPitch > 0 && w.faceWidth / w.axialPitch <= MAX_WORM_TURNS), `wormDrawing ${tag}: refused only past the turn bound`);
      check(threw(() => wormDrawing(w, view, beyond)), `wormDrawing ${tag}: the module refuses too`);
      continue;
    }
    check(same(wormDrawing(w, view, beyond), want), `wormDrawing ${tag}`);
    if (drawingFull(want)) r1.nonEmpty++;
  }
}

// 801 at the bound: a detailed front view with a pitch that isn't above 0, or more turns than the bound, throws in both bodies;
// the same view a schematic worm, or the side views, are drawn
{
  const r1 = row("wormDrawing");
  const base: Worm = { pitchDiameter: 40, axialPitch: 5, pressureAngle: 20, starts: 2, faceWidth: 20, profile: "detailed", hub: null, bore: null };
  for (const axialPitch of [0, -1, 1e-7, 20 / (MAX_WORM_TURNS + 1)]) {
    for (const view of ["front", "frontSection"] as const) {
      const w = { ...base, axialPitch };
      r1.cases++;
      r1.refused++;
      check(threw(() => wormDrawingTs(w, view, 3)), `wormDrawingTs refuses pitch ${axialPitch} (${view})`);
      check(threw(() => wormDrawing(w, view, 3)), `wormDrawing refuses pitch ${axialPitch} (${view})`);
    }
    // the side views have no turns to step through, so they are drawn at any pitch the TypeScript can take
    for (const view of ["right", "left", "sideSection"] as const) {
      const w = { ...base, axialPitch: axialPitch > 0 ? axialPitch : 5 };
      r1.cases++;
      check(same(wormDrawing(w, view, 3), wormDrawingTs(w, view, 3)), `wormDrawing side ${view} at pitch ${axialPitch}`);
    }
  }
  // the bound itself is drawn: 2000 turns is the most
  const edge = { ...base, axialPitch: 0.01, faceWidth: 20 };
  check(20 / 0.01 <= MAX_WORM_TURNS, "the bound case is exactly 2000 turns");
  r1.cases++;
  check(same(wormDrawing(edge, "front", null), wormDrawingTs(edge, "front", null)), "wormDrawing at exactly the turn bound");
  r1.nonEmpty++;
}

for (const [name, r] of tally) {
  console.log(`${name}: ${r.cases} cases, ${r.nonEmpty} non-empty, ${r.handed} handed, ${r.refused} refused by both`);
}

// Timing: a typical worm, the TypeScript body against the routed export (module in use).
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
  const worm: Worm = { pitchDiameter: 40, axialPitch: 6, pressureAngle: 20, starts: 2, faceWidth: 60, profile: "detailed", hub: { diameter: 30, left: 8, right: 8 }, bore: { diameter: 12, key: { width: 4, depth: 2 } } };
  time("wormDrawing (detailed, front, beyond)", 800, () => wormDrawingTs(worm, "front", 5), () => wormDrawing(worm, "front", 5));
  time("wormDrawing (detailed, sideSection)", 2000, () => wormDrawingTs(worm, "sideSection", 5), () => wormDrawing(worm, "sideSection", 5));
}

console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
if (failures > 0) process.exit(1);
