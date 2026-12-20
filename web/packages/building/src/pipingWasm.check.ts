// Checks building.wasm (the Rust in ../rust, module 18: piping.rs, op 1801 pipingFigures and op 1802 tagPlace) against
// pipingShapes.ts's TypeScript bodies (pipingFiguresTs, tagPlaceTs): the same figures and the same tag place to the bit, or
// the same null, on seeded made-up runs: open and closed paths of 0 to 7 clicks (some repeated), bends and elbows, section
// lengths, run counts and radii of several sizes, and a turns value neither bends nor elbows. A field that is not a number
// is handed over. Then checks the routed exports and times the TypeScript against the module for a typical run. Run from web/:
//   npx tsx packages/building/src/pipingWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { pipingFigures, pipingFiguresTs, tagPlace, tagPlaceTs, type PipingRun, type PipingTurns } from "./pipingShapes.ts";

let failures = 0;
let figValid = 0;
let figPlans = 0;
let figHanded = 0;
let tagValid = 0;
let tagPlans = 0;
let tagNull = 0;
let tagHanded = 0;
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

const rand = prng(0x9e1f);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;

/** The flat list the module takes (a Float64Array, as the wrapper sends it). */
const flatOf = (ps: readonly Pt[]): Float64Array => Float64Array.from(ps.flatMap((q) => [q.x, q.y]));

function randomPath(): Pt[] {
  const n = Math.floor(rand() * 8);
  const pts: Pt[] = [];
  let p: Pt = { x: between(-3000, 3000), y: between(-3000, 3000) };
  for (let i = 0; i < n; i++) {
    if (i > 0 && rand() < 0.1) {
      pts.push({ ...pts[i - 1]! });
      continue;
    }
    p = { x: p.x + between(-2500, 2500), y: p.y + between(-2500, 2500) };
    pts.push(p);
  }
  if (rand() < 0.2 && pts.length > 1) pts.push({ ...pts[0]! });
  return pts;
}

function randomRun(): { sectionLength: number; runs: number; radius: number; turns: string } {
  return {
    sectionLength: pick([3000, 6000, 1200, 0.5]),
    runs: pick([1, 2, 3, 5, 0.5]),
    radius: pick([0, 150, 600, 1500, 4000]),
    turns: pick(["bends", "elbows", "straight"]),
  };
}

function checkFigures(path: readonly Pt[], closed: boolean, run: PipingRun | { sectionLength: number; runs: number; radius: number; turns: string }, isValid: boolean): void {
  const r = run as PipingRun;
  const tsOut = tsOr(() => pipingFiguresTs(path, closed, r));
  const raw = strictOr(1801, [flatOf(path), closed, r.sectionLength, r.runs, r.radius, r.turns]);
  const routed = tsOr(() => pipingFigures(path, closed, r));
  if (raw === HANDED) {
    figHanded++;
    check(same(routed, tsOut), `figures: handed input gives the TypeScript's answer`);
    return;
  }
  if (isValid) figValid++;
  check(tsOut !== undefined, `figures: the TypeScript answers`);
  if (tsOut === undefined) return;
  figPlans++;
  check(same(raw, tsOut), `figures: module agrees with pipingFiguresTs`);
  check(same(routed, tsOut), `figures: routed pipingFigures agrees with pipingFiguresTs`);
}

function checkTag(path: readonly Pt[], closed: boolean): void {
  const tsOut = tsOr(() => tagPlaceTs(path, closed));
  const raw = strictOr(1802, [flatOf(path), closed]);
  const routed = tsOr(() => tagPlace(path, closed));
  if (raw === HANDED) {
    tagHanded++;
    check(same(routed, tsOut), `tag: handed input gives the TypeScript's answer`);
    return;
  }
  tagValid++;
  check(tsOut !== undefined, `tag: the TypeScript answers`);
  if (tsOut === undefined) return;
  if (tsOut === null) {
    tagNull++;
    check(raw === null, `tag: the module gives null where the TypeScript does`);
  } else {
    tagPlans++;
    check(same(Array.from(raw as ArrayLike<number>), [tsOut.at.x, tsOut.at.y, tsOut.angle]), `tag: module agrees with tagPlaceTs`);
  }
  check(same(routed, tsOut), `tag: routed tagPlace agrees with tagPlaceTs`);
}

for (let i = 0; i < 2400; i++) {
  const path = randomPath();
  checkFigures(path, rand() < 0.3, randomRun(), true);
}
for (let i = 0; i < 1200; i++) {
  const path = randomPath();
  checkTag(path, rand() < 0.3);
}
// handed: a field that is not a number goes to the TypeScript, which gives its answer
for (let i = 0; i < 30; i++) {
  const path = randomPath();
  const run = randomRun();
  checkFigures(path, false, { ...run, sectionLength: "3000" as unknown as number }, false);
  checkTag(path, "yes" as unknown as boolean);
}

// a typical run: routed equals TypeScript, and timings
const typicalPath: Pt[] = [
  { x: 0, y: 0 },
  { x: 4200, y: 0 },
  { x: 4200, y: 3000 },
  { x: 9000, y: 3000 },
];
const typicalRun: PipingRun = { size: 25, material: "steel", remarks: "", showTag: true, showRemarks: false, sectionLength: 3000, runs: 2, turns: "bends" as PipingTurns, radius: 600 };
check(same(pipingFigures(typicalPath, false, typicalRun), pipingFiguresTs(typicalPath, false, typicalRun)), "typical run: routed equals TypeScript");
check(same(tagPlace(typicalPath, false), tagPlaceTs(typicalPath, false)), "typical tag: routed equals TypeScript");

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
time("piping figures (bends, 4 clicks), TypeScript", () => pipingFiguresTs(typicalPath, false, typicalRun), 3000);
time("piping figures (bends, 4 clicks), module (routed)", () => pipingFigures(typicalPath, false, typicalRun), 3000);
time("tag place (4 clicks), TypeScript", () => tagPlaceTs(typicalPath, false), 5000);
time("tag place (4 clicks), module (routed)", () => tagPlace(typicalPath, false), 5000);

console.log(`piping figures: ${figValid} valid compared (${figPlans} plans), ${figHanded} handed, ${failures} failures so far`);
console.log(`piping tag: ${tagValid} compared (${tagPlans} places, ${tagNull} null), ${tagHanded} handed`);
console.log(failures === 0 ? `piping: all ${figValid + tagValid} valid and ${figHanded + tagHanded} handed inputs agree with the TypeScript` : `piping: ${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
