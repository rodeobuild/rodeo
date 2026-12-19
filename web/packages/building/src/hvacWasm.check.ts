// Checks building.wasm (the Rust in ../rust, module 14: hvac.rs, ops 1401 to 1409) against hvacShapes.ts's TypeScript plan
// drawings (straightDuctTs, elbowTs, verticalDuctTs, flexDuctTs, transitionTs, splitterTs, damperTs, diffuserTs, outletTs):
// the same outlines, lines and circles to the bit, in the same order, on seeded made-up fittings in the ranges the tools
// offer (round and rectangular sections, lengths, bend angles and radii, flex paths of 2 to 6 clicks, splitters with leads and
// branch angles from 30 to 90 degrees, diffusers with necks no wider than their faces). The invalid set: an elbow angle that
// is NaN (the TypeScript draws an empty ring) or Infinity (the TypeScript throws), a string where a number goes, and a flex
// duct with a pitch of 0 or less (the TypeScript draws no hoops, as the bounded loop does). Invalid inputs the module hands
// over must give the TypeScript's answer (or its throw). Then checks the routed exports and times the TypeScript against the
// module for a typical fitting. Run from web/:
//   npx tsx packages/building/src/hvacWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  damper,
  damperTs,
  diffuser,
  diffuserTs,
  elbow,
  elbowTs,
  flexDuct,
  flexDuctTs,
  outlet,
  outletTs,
  splitter,
  splitterTs,
  straightDuct,
  straightDuctTs,
  transition,
  transitionTs,
  verticalDuct,
  verticalDuctTs,
  type DuctSection,
  type Elbow,
  type HvacDrawing,
  type Transition,
  type Splitter,
  type Diffuser,
  type Outlet,
} from "./hvacShapes.ts";

let failures = 0;
let valid = 0;
let nonEmpty = 0;
let handed = 0;
let refused = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../building.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `building.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const HANDED: symbol = Symbol("handed");
/** A strict call's answer, or HANDED when the module hands its input to the TypeScript. */
function strictOr(op: number, input: unknown[]): unknown {
  try {
    return wasm.strict(op, input);
  } catch (err) {
    if (err instanceof HandedToTypeScript) return HANDED;
    throw err;
  }
}

/** The TypeScript's answer, or undefined when it throws. */
function tsOr<T>(f: () => T): T | undefined {
  try {
    return f();
  } catch {
    return undefined;
  }
}

/** A drawing as building.wasm returns it, rebuilt the way hvacShapes.ts rebuilds it (outlines, lines, circles). */
function rebuild(raw: unknown): HvacDrawing {
  const f = raw as { outlines: number[]; outlinePts: number[]; lines: number[]; linePts: number[]; circles: number[] };
  const rings = (counts: ArrayLike<number>, flat: ArrayLike<number>): Pt[][] => {
    const out: Pt[][] = [];
    let at = 0;
    for (let r = 0; r < counts.length; r++) {
      const ring: Pt[] = [];
      for (let i = 0; i < counts[r]!; i++, at += 2) ring.push({ x: flat[at]!, y: flat[at + 1]! });
      out.push(ring);
    }
    return out;
  };
  const circles: { center: Pt; radius: number }[] = [];
  for (let i = 0; i < f.circles.length; i += 3) circles.push({ center: { x: f.circles[i]!, y: f.circles[i + 1]! }, radius: f.circles[i + 2]! });
  return { outlines: rings(f.outlines, f.outlinePts), lines: rings(f.lines, f.linePts), circles };
}

/** One drawing's check: the module against the TypeScript body, then the routed export. */
function checkOne(name: string, op: number, args: unknown[], tsFn: (...a: any[]) => HvacDrawing, routedFn: (...a: any[]) => HvacDrawing, isValid: boolean): void {
  const tsOut = tsOr(() => tsFn(...args));
  const raw = strictOr(op, args);
  const routed = tsOr(() => routedFn(...args));
  if (raw === HANDED) {
    handed++;
    check(same(routed, tsOut), `${name}: handed input gives the TypeScript's answer`);
    if (tsOut === undefined) refused++;
    return;
  }
  if (isValid) {
    valid++;
    if (tsOut && tsOut.outlines.length + tsOut.lines.length + tsOut.circles.length > 0) nonEmpty++;
  }
  if (tsOut === undefined) {
    refused++;
    check(routed === undefined, `${name}: a refused input is refused by the routed export too`);
    return;
  }
  check(same(rebuild(raw), tsOut), `${name}: module agrees with the TypeScript body`);
  check(same(routed, tsOut), `${name}: routed export agrees with the TypeScript body`);
}

const rand = prng(0x1414);
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
const between = (lo: number, hi: number): number => Math.round(lo + rand() * (hi - lo));

function randomSection(): DuctSection {
  const round = rand() < 0.4;
  return { shape: round ? "round" : "rect", width: pick([100, 150, 200, 250, 300, 400, 500, 600, 800, 1000, 1200]), height: pick([100, 150, 200, 300, 450, 600, 800]) };
}

const N = 1200;
for (let i = 0; i < N; i++) {
  const s = randomSection();
  checkOne("straightDuct", 1401, [pick([300, 600, 1500, 3000, 5000]), s], straightDuctTs, straightDuct, true);
}
for (let i = 0; i < N; i++) {
  const e: Elbow = { section: randomSection(), inner: pick([0, 50, 100, 200, 300]), angle: pick([15, 30, 45, 60, 90, 135, 180]), right: rand() < 0.5 };
  checkOne("elbow", 1402, [e], elbowTs, elbow, true);
}
for (let i = 0; i < N; i++) {
  checkOne("verticalDuct", 1403, [randomSection(), pick(["cross", "diagonal"] as const)], verticalDuctTs, verticalDuct, true);
}
for (let i = 0; i < N; i++) {
  const n = between(2, 6);
  const path: Pt[] = Array.from({ length: n }, () => ({ x: between(0, 3000), y: between(-1500, 1500) }));
  const pitch = i % 10 === 0 ? pick([0, -40]) : pick([25, 40, 60, 100, 150]);
  checkOne("flexDuct", 1404, [path, pick([100, 150, 200, 300]), pitch], flexDuctTs, flexDuct, pitch > 0);
}
for (let i = 0; i < N; i++) {
  const t: Transition = { from: randomSection(), to: randomSection(), length: pick([200, 400, 800, 1500]), align: pick(["centre", "left", "right"] as const) };
  checkOne("transition", 1405, [t], transitionTs, transition, true);
}
for (let i = 0; i < N; i++) {
  const sp: Splitter = {
    width: pick([300, 400, 600, 800, 1000]),
    height: pick([200, 300, 400]),
    lead: pick([0, 200, 500, 800]),
    left: pick([150, 200, 300, 400]),
    right: pick([150, 200, 300, 400]),
    branch: pick([300, 600, 900, 1500]),
    angle: pick([30, 45, 60, 90]),
  };
  checkOne("splitter", 1406, [sp], splitterTs, splitter, true);
}
for (let i = 0; i < N; i++) {
  checkOne("damper", 1407, [randomSection(), pick([200, 400, 800, 1500])], damperTs, damper, true);
}
for (let i = 0; i < N; i++) {
  const face = pick([200, 300, 400, 600, 800]);
  const neck = Math.min(pick([100, 150, 200, 300]), face);
  const u: Diffuser = { shape: rand() < 0.5 ? "round" : "rect", face, neck, height: pick([100, 150, 300]) };
  checkOne("diffuser", 1408, [u], diffuserTs, diffuser, true);
}
for (let i = 0; i < N; i++) {
  const o: Outlet = { width: pick([200, 300, 400, 600, 800]), height: pick([150, 200, 300]), depth: pick([100, 200, 300, 400]) };
  checkOne("outlet", 1409, [o], outletTs, outlet, true);
}

// the invalid set: an elbow angle that is NaN (an empty ring) or Infinity (a throw), and a string where a number goes
for (let i = 0; i < 120; i++) {
  const base: Elbow = { section: randomSection(), inner: 100, angle: 90, right: false };
  if (i % 3 === 0) checkOne("elbow NaN angle", 1402, [{ ...base, angle: NaN }], elbowTs, elbow, false);
  else if (i % 3 === 1) checkOne("elbow Infinity angle", 1402, [{ ...base, angle: Infinity }], elbowTs, elbow, false);
  else checkOne("straightDuct string length", 1401, ["900", randomSection()], straightDuctTs, straightDuct, false);
}

// the typical fittings: routed equals TypeScript, and timings
const typical: [string, () => unknown, () => unknown][] = [
  ["straightDuct", () => straightDuctTs(3000, { shape: "rect", width: 400, height: 250 }), () => straightDuct(3000, { shape: "rect", width: 400, height: 250 })],
  ["elbow", () => elbowTs({ section: { shape: "round", width: 200, height: 200 }, inner: 100, angle: 90, right: true }), () => elbow({ section: { shape: "round", width: 200, height: 200 }, inner: 100, angle: 90, right: true })],
  [
    "flexDuct",
    () => flexDuctTs([{ x: 0, y: 0 }, { x: 800, y: 300 }, { x: 1600, y: 300 }, { x: 2200, y: 0 }, { x: 3000, y: -200 }], 150, 40),
    () => flexDuct([{ x: 0, y: 0 }, { x: 800, y: 300 }, { x: 1600, y: 300 }, { x: 2200, y: 0 }, { x: 3000, y: -200 }], 150, 40),
  ],
];
for (const [name, tsf, routed] of typical) check(same(routed(), tsf()), `${name}: typical routed equals TypeScript`);

function time(label: string, f: () => unknown, n: number): void {
  for (let i = 0; i < 200; i++) f();
  let best = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    const t0 = performance.now();
    for (let i = 0; i < n; i++) f();
    best = Math.min(best, (performance.now() - t0) / n);
  }
  console.log(`time ${label}: ${(best * 1000).toFixed(1)} us`);
}
for (const [name, tsf, routed] of typical) {
  time(`${name}, TypeScript`, tsf, 5000);
  time(`${name}, module (routed)`, routed, 5000);
}

console.log(`hvac: ${valid} valid compared (${nonEmpty} non-empty), ${handed} handed (${refused} refused by both), ${failures} failures`);
console.log(failures === 0 ? `hvac drawings: all ${valid} valid and ${handed} handed inputs agree with the TypeScript` : `hvac drawings: ${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
