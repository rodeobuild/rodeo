// Checks building.wasm (the Rust in ../rust, module 10: joist.rs, op 1001) against joistShapes.ts's TypeScript body
// (joistFramingTs): the same values to the bit, on seeded made-up floors: rectangles, L and T shapes, random polygons,
// clockwise and counter-clockwise rings, repeated points and degenerate outlines; openings none, one, two, and some that
// touch the outline's edge; joist directions along an edge, across it, diagonal and zero; the perimeter alone, the joists
// alone, both; every end and corner choice, and an end or corner the TypeScript reads as the default; zero, negative and
// tiny sizes and spacings (a spacing that gives too many lines is refused in both bodies); and the TypeScript's own
// refusals. Then checks the routed export (joistFraming) and times the TypeScript against the module for a typical floor.
// Run from web/:
//   npx tsx packages/building/src/joistWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { joistFraming, joistFramingTs, type EndCondition, type CornerCondition, type JoistSpec, type MemberSize } from "./joistShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let refused = 0;
let handed = 0;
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

/** The TypeScript's answer, or undefined when it throws (the case is then left out: the TypeScript has no answer). */
function tsOr<T>(f: () => T): T | undefined {
  try {
    return f();
  } catch {
    return undefined;
  }
}

/** The points as one flat Float64Array of (x, y) pairs, as the module takes them. */
function flat(path: readonly Pt[]): Float64Array {
  const out = new Float64Array(path.length * 2);
  for (let i = 0; i < path.length; i++) {
    out[2 * i] = path[i]!.x;
    out[2 * i + 1] = path[i]!.y;
  }
  return out;
}

/** The same call's arguments as the module gets them, so a strict call sees what the routed export sends. */
function wireOf(outline: readonly Pt[], openings: readonly (readonly Pt[])[], a: Pt, b: Pt, spec: JoistSpec): unknown[] {
  const counts = new Float64Array(openings.length);
  openings.forEach((h, i) => (counts[i] = h.length));
  return [flat(outline), flat(openings.flat()), counts, Float64Array.of(a.x, a.y, b.x, b.y), spec];
}

function rectangle(x0: number, y0: number, w: number, h: number): Pt[] {
  return [
    { x: x0, y: y0 },
    { x: x0 + w, y: y0 },
    { x: x0 + w, y: y0 + h },
    { x: x0, y: y0 + h },
  ];
}

function randomOutline(rand: () => number): Pt[] {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const kind = rand();
  let ring: Pt[];
  if (kind < 0.05) return [];
  if (kind < 0.1) return [{ x: 0, y: 0 }, { x: 500, y: 0 }];
  if (kind < 0.35) ring = rectangle(0, 0, pick([9000, 4800, 2400, 600, 12000]), pick([6000, 3600, 1200, 400]));
  else if (kind < 0.5) {
    // an L: a rectangle with a corner taken out
    const w = pick([9000, 6000]);
    const h = pick([7200, 4800]);
    ring = [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: h / 2 },
      { x: w / 2, y: h / 2 },
      { x: w / 2, y: h },
      { x: 0, y: h },
    ];
  } else if (kind < 0.6) {
    // a T
    ring = [
      { x: 0, y: 0 },
      { x: 9000, y: 0 },
      { x: 9000, y: 2400 },
      { x: 6000, y: 2400 },
      { x: 6000, y: 6000 },
      { x: 3000, y: 6000 },
      { x: 3000, y: 2400 },
      { x: 0, y: 2400 },
    ];
  } else if (kind < 0.8) {
    // a random convex-ish polygon of five to eight points round a centre
    const n = 5 + Math.floor(rand() * 4);
    ring = [];
    for (let i = 0; i < n; i++) {
      const t = (2 * Math.PI * i) / n;
      const r = 2000 + rand() * 3000;
      ring.push({ x: Math.round(5000 + r * Math.cos(t)), y: Math.round(4000 + r * Math.sin(t)) });
    }
  } else {
    ring = rectangle(0, 0, 6000, 4000);
  }
  if (rand() < 0.3) ring.reverse();
  if (rand() < 0.15) ring.push({ ...ring[0]! });
  if (rand() < 0.1) ring.splice(1, 0, { ...ring[0]! });
  return ring;
}

function randomOpening(rand: () => number, outline: readonly Pt[]): Pt[] {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const xs = outline.map((p) => p.x);
  const ys = outline.map((p) => p.y);
  const x0 = xs.length ? Math.min(...xs) : 0;
  const y0 = ys.length ? Math.min(...ys) : 0;
  const w = xs.length ? Math.max(...xs) - x0 : 6000;
  const h = ys.length ? Math.max(...ys) - y0 : 4000;
  const touch = rand() < 0.15;
  const ox = touch ? x0 : x0 + w * pick([0.2, 0.35, 0.5]);
  const oy = y0 + h * pick([0.25, 0.4, 0.6]);
  const ow = w * pick([0.1, 0.2, 0.3]);
  const oh = h * pick([0.1, 0.2, 0.25]);
  const r = rectangle(ox, oy, ow, oh);
  if (rand() < 0.2) r.reverse();
  return r;
}

const END_CHOICES: EndCondition[] = ["inside", "centre", "outside"];
const CORNER_CHOICES: CornerCondition[] = ["lapped", "mitred"];

function randomSpec(rand: () => number): JoistSpec {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const pickMostly = <T>(good: readonly T[], odd: readonly T[]): T => {
    const from = rand() < 0.85 ? good : odd;
    return from[Math.floor(rand() * from.length)]!;
  };
  const size = (): MemberSize => ({ width: pickMostly([50, 38, 100], [0, -5, 400]), height: pickMostly([200, 235, 150], [0, -1]), top: pickMostly([0, 20, 200], [-50]) });
  const joists = rand() < 0.75 ? { ...size(), spacing: pickMostly([400, 600, 300, 450], [0, 40, 25, 1e-4, 1000000]) } : null;
  const perimeter = rand() < 0.6 ? size() : null;
  const spec: JoistSpec = { joists, perimeter, end: pick(END_CHOICES), corner: pick(CORNER_CHOICES) };
  if (rand() < 0.03) (spec as unknown as Record<string, unknown>).end = "sideways";
  if (rand() < 0.03) (spec as unknown as Record<string, unknown>).corner = "butt";
  return spec;
}

function randomDirection(rand: () => number): [Pt, Pt] {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const k = rand();
  if (k < 0.1) return [{ x: 0, y: 0 }, { x: 0, y: 0 }];
  if (k < 0.5) return [{ x: 0, y: 0 }, { x: pick([1, 0, 1, 1]) * 1000, y: 0 }];
  if (k < 0.7) return [{ x: 0, y: 0 }, { x: 0, y: pick([1000, 3000]) }];
  return [{ x: pick([0, 150]), y: pick([0, 90]) }, { x: pick([1500, 700]), y: pick([1200, 150]) }];
}

const rand = prng(10101);
const N = 3000;
for (let c = 0; c < N; c++) {
  const outline = randomOutline(rand);
  const openings: Pt[][] = [];
  const nOpen = rand() < 0.5 ? 0 : rand() < 0.7 ? 1 : 2;
  for (let i = 0; i < nOpen; i++) openings.push(randomOpening(rand, outline));
  if (rand() < 0.05) openings.push([{ x: 0, y: 0 }, { x: 1, y: 0 }]);
  const [a, b] = randomDirection(rand);
  const spec = randomSpec(rand);
  const tsOut = tsOr(() => joistFramingTs(outline, openings, a, b, spec));
  if (tsOut === undefined) {
    check(false, `case ${c}: the TypeScript throws`);
    continue;
  }
  const modOut = strictOr(1001, wireOf(outline, openings, a, b, spec));
  if (modOut === HANDED) {
    handed++;
    check(same(joistFraming(outline, openings, a, b, spec), tsOut), `case ${c}: routed export (handed) agrees`);
    cases++;
    continue;
  }
  check(same(joistFraming(outline, openings, a, b, spec), tsOut), `case ${c}: routed export agrees with the TypeScript`);
  if (typeof tsOut === "string") refused++;
  else if (tsOut.length > 0) nonEmpty++;
  cases++;
}
console.log(`joist framing: ${cases} cases, ${nonEmpty} non-empty, ${refused} refused, ${handed} handed`);

// a typical floor: 9 m by 6 m with a 1.2 m by 0.8 m opening, perimeter and joists 400 apart, lapped corners
const floor = rectangle(0, 0, 9000, 6000);
const opening = rectangle(3000, 2000, 1200, 800);
const typical: JoistSpec = {
  joists: { width: 38, height: 235, top: 0, spacing: 400 },
  perimeter: { width: 38, height: 235, top: 0 },
  end: "inside",
  corner: "lapped",
};
const dirA = { x: 0, y: 0 };
const dirB = { x: 1000, y: 0 };
check(strictOr(1001, wireOf(floor, [opening], dirA, dirB, typical)) !== HANDED, "a typical floor is answered by the module, not handed");
check(same(joistFraming(floor, [opening], dirA, dirB, typical), joistFramingTs(floor, [opening], dirA, dirB, typical)), "typical floor agrees");
const tooMany: JoistSpec = { ...typical, joists: { width: 38, height: 235, top: 0, spacing: 0.5 } };
check(same(joistFraming(floor, [], dirA, dirB, tooMany), joistFramingTs(floor, [], dirA, dirB, tooMany)), "a spacing of 0.5 mm agrees (refused in both)");
check(typeof joistFraming(floor, [], dirA, dirB, tooMany) === "string", "a spacing of 0.5 mm is refused");

function time(f: () => unknown, runs: number): number {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < runs; i++) f();
    best = Math.min(best, (performance.now() - t0) / runs);
  }
  return best;
}
const tsMs = time(() => joistFramingTs(floor, [opening], dirA, dirB, typical), 300);
const modMs = time(() => joistFraming(floor, [opening], dirA, dirB, typical), 300);
console.log(`timing, 9 m by 6 m floor with one opening, joists 400 apart and perimeter: TS ${(tsMs * 1000).toFixed(1)} us, module ${(modMs * 1000).toFixed(1)} us`);

if (failures > 0) {
  console.log(`joist framing: ${failures} failures`);
  process.exit(1);
}
console.log("joist framing: all floors agree with the TypeScript");
