// Checks building.wasm (the Rust in ../rust, module 9: railing.rs, op 901) against railingShapes.ts's TypeScript body
// (railingTs): the same values to the bit, on seeded made-up railings: open and closed paths of none, one, two, many
// points, repeated points and rectangles; every post profile, arrangement, corner choice, infill and bar profile; posts
// shown or hidden; top rails with and without ends at the posts; zero, negative and large sizes, spacings and counts; and
// the TypeScript's own refusals. Then checks the routed export (railing) and times the TypeScript against the module for a
// typical railing. Run from web/:
//   npx tsx packages/building/src/railingWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { railing, railingTs, type CornerPosts, type PostArrangement, type RailInfill, type Railing, type RailProfile } from "./railingShapes.ts";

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

function randomPath(rand: () => number): Pt[] {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const kind = rand();
  if (kind < 0.06) return [];
  if (kind < 0.12) return [{ x: 0, y: 0 }];
  if (kind < 0.2) {
    const a = { x: pick([0, 300, -40]), y: pick([0, 150]) };
    return [a, { ...a }];
  }
  if (kind < 0.42) {
    // a straight run, sometimes long
    const a = { x: pick([0, 10, -300, 1500.5]), y: pick([0, -40, 7.25]) };
    return [a, { x: a.x + pick([5, 1200, -90, 9000, 0.5]), y: a.y + pick([0, 800, -33.3]) }];
  }
  if (kind < 0.8) {
    // a polyline of three to six points, sometimes with a corner that turns back
    const n = 3 + Math.floor(rand() * 4);
    const pts: Pt[] = [];
    for (let i = 0; i < n; i++) pts.push({ x: pick([0, 600, 1200, -700, 2100.5, 35]) + pick([0, 0, 50, -90]), y: pick([0, 400, -800, 150, 3600]) + pick([0, 0, 25]) });
    return pts;
  }
  // a rectangle (sometimes a square, sometimes a narrow one) as a closed run
  const w = pick([600, 1200, 3000, 80, 4800]);
  const h = pick([400, 1200, 2400, 80]);
  return [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ];
}

const PROFILES: RailProfile[] = ["round", "rect", "octagon"];
const CORNERS: CornerPosts[] = ["none", "one", "two"];
const ARRANGEMENTS: PostArrangement[] = ["approximate", "fixed", "number"];
const INFILLS: RailInfill[] = ["none", "vertical", "horizontal", "panel"];
const BARS: ("round" | "rect")[] = ["round", "rect"];

/** Mostly the sensible choices (so most railings draw), now and then a zero, negative or large one. */
function randomRail(rand: () => number): Railing {
  const bool = (p: number): boolean => rand() < p;
  const pickMostly = <T>(good: readonly T[], odd: readonly T[]): T => {
    const from = rand() < 0.85 ? good : odd;
    return from[Math.floor(rand() * from.length)]!;
  };
  const pickAny = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const rail: Railing = {
    offset: pickMostly([0, 0, 300, -250, 1000, 5], [-1200, 100000]),
    topRail: bool(0.7),
    railWidth: pickMostly([40, 100, 60, 250], [0, -5]),
    railEndsAtPost: bool(0.4),
    posts: bool(0.85),
    showPosts: bool(0.8),
    postProfile: pickAny(PROFILES),
    postWidth: pickMostly([50, 120, 38], [0, -10]),
    postDepth: pickMostly([50, 120, 75], [0]),
    startPost: bool(0.6),
    startDistance: pickMostly([0, 100, 250], [5000, -40]),
    endPost: bool(0.6),
    endDistance: pickMostly([0, 100, 250, 60], [5000]),
    cornerPosts: pickAny(CORNERS),
    cornerDistance: pickMostly([60, 120], [0, -3, 400]),
    arrangement: pickAny(ARRANGEMENTS),
    spacing: pickMostly([200, 1000, 37.5, 900], [0, -4]),
    count: pickMostly([1, 2, 3, 5, 40, 7.4], [0, 1200, -3]),
    infill: pickAny(INFILLS),
    barProfile: pickAny(BARS),
    barSize: pickMostly([20, 12], [0, -1]),
    barSpacing: pickMostly([100, 300, 45], [0]),
    panelThickness: pickMostly([30, 15], [0, 400]),
  };
  // now and then a field the TypeScript reads as missing or as a name it does not draw: the module hands these over
  if (rand() < 0.02) (rail as unknown as Record<string, unknown>).postProfile = "square";
  if (rand() < 0.01) (rail as unknown as Record<string, unknown>).spacing = undefined;
  return rail;
}

/** Whether a railing's plan draws anything at all. */
function drawsSomething(plan: unknown): boolean {
  if (typeof plan !== "object" || plan === null) return false;
  const p = plan as Record<string, { outlines: unknown[]; lines: unknown[]; circles: unknown[] }>;
  return ["infill", "rail", "posts"].some((k) => p[k]!.outlines.length + p[k]!.lines.length + p[k]!.circles.length > 0);
}

const rand = prng(90009);
const N = 3000;
for (let c = 0; c < N; c++) {
  const path = randomPath(rand);
  const closed = rand() < 0.4;
  const rail = randomRail(rand);
  const tsOut = tsOr(() => railingTs(path, closed, rail));
  if (tsOut === undefined) {
    check(false, `case ${c}: the TypeScript throws`);
    continue;
  }
  const modOut = strictOr(901, [flat(path), closed, rail]);
  if (modOut === HANDED) {
    handed++;
    // handed cases still answer through the routed export, which falls back to the TypeScript
    check(same(railing(path, closed, rail), tsOut), `case ${c}: routed export (handed) agrees`);
    cases++;
    continue;
  }
  const routed = railing(path, closed, rail);
  check(same(routed, tsOut), `case ${c}: routed export agrees with the TypeScript`);
  if (typeof tsOut === "string") refused++;
  else if (drawsSomething(tsOut)) nonEmpty++;
  cases++;
}
console.log(`railing: ${cases} cases, ${nonEmpty} non-empty, ${refused} refused, ${handed} handed`);

// the routed export must have answered from the module (not fallen back) on a typical railing
const closedRect: Pt[] = [
  { x: 0, y: 0 },
  { x: 6000, y: 0 },
  { x: 6000, y: 4000 },
  { x: 0, y: 4000 },
];
const typical: Railing = {
  offset: 0,
  topRail: true,
  railWidth: 50,
  railEndsAtPost: false,
  posts: true,
  showPosts: true,
  postProfile: "round",
  postWidth: 60,
  postDepth: 60,
  startPost: true,
  startDistance: 0,
  endPost: true,
  endDistance: 0,
  cornerPosts: "one",
  cornerDistance: 0,
  arrangement: "approximate",
  spacing: 1200,
  count: 4,
  infill: "vertical",
  barProfile: "round",
  barSize: 16,
  barSpacing: 120,
  panelThickness: 30,
};
const strictTypical = strictOr(901, [flat(closedRect), true, typical]);
check(strictTypical !== HANDED, "a typical closed railing is answered by the module, not handed");
check(same(railing(closedRect, true, typical), railingTs(closedRect, true, typical)), "typical closed railing agrees");
const openTypical = { ...typical, cornerPosts: "none" as CornerPosts, infill: "panel" as RailInfill, topRail: true };
check(same(railing(closedRect.slice(0, 3), false, openTypical), railingTs(closedRect.slice(0, 3), false, openTypical)), "typical open railing agrees");

// timing: the TypeScript and the module on the typical closed railing, best of three
function time(f: () => unknown, runs: number): number {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < runs; i++) f();
    best = Math.min(best, (performance.now() - t0) / runs);
  }
  return best;
}
const tsMs = time(() => railingTs(closedRect, true, typical), 2000);
const modMs = time(() => railing(closedRect, true, typical), 2000);
console.log(`timing, closed 6 m by 4 m railing with 1.2 m posts and vertical round bars: TS ${(tsMs * 1000).toFixed(1)} us, module ${(modMs * 1000).toFixed(1)} us`);

if (failures > 0) {
  console.log(`railing: ${failures} failures`);
  process.exit(1);
}
console.log("railing: all railings agree with the TypeScript");
