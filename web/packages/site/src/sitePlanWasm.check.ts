// Checks site.wasm's siteShapes plan builders (the Rust in ../rust/src/site_plan.rs, module 18, ops 1801 to 1804: parkingRow,
// columnPlan, pilasterPlan, straightStair) against the TypeScript they replace (siteShapes.ts's `...Ts` bodies), the same
// values to the bit: made-up segments, columns, pilasters and stairs, mostly valid, with zero, negative and NaN sizes,
// every shape, side and alignment, and the bounds (too many stalls, a going that makes too many treads). A steel
// structural pilaster is handed back by the module (stage's steelOutline is built in TypeScript), so those cases must
// hand back exactly once and then match the TypeScript. Every other routed call goes through wasm.strict, so a hand-off
// or trap is a failure, not a silent TypeScript answer. Then times the TypeScript against the module on a typical
// object. Run from web/:
//   npx tsx packages/site/src/sitePlanWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import * as S from "./siteShapes.ts";

let failures = 0;
let handed = 0;
let steelHanded = 0;
let steelCases = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../site.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `site.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// Routed calls go through wasm.strict, so each answer is the module's own (a hand-off throws). A steel pilaster is the one
// case that must hand back: for it the call is the original (non-strict) one, which returns NO_WASM.
const original = wasm.call;
let strict = true;
(wasm as { call: unknown }).call = (op: number, input: unknown, options?: unknown) => {
  if (strict) {
    try {
      return wasm.strict(op, input, options as never);
    } catch (e) {
      handed++;
      throw e;
    }
  }
  const out = original(op, input as never, options as never);
  if (out === NO_WASM) steelHanded++;
  return out;
};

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

function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}

/** A made-up size: mostly ordinary, sometimes zero, negative, tiny or NaN. */
function size(r: () => number, lo: number, hi: number): number {
  const q = r();
  if (q < 0.03) return 0;
  if (q < 0.05) return -(lo + r() * hi);
  if (q < 0.06) return Number.NaN;
  if (q < 0.08) return lo * 0.01;
  return lo + r() * (hi - lo);
}

/** A made-up point, mostly in plan's usual range. */
function point(r: () => number): Pt {
  return { x: (r() - 0.5) * 30000, y: (r() - 0.5) * 30000 };
}

type Stats = { compared: number; nonEmpty: number };
const stats = new Map<string, Stats>();

function run(name: string, routed: () => unknown, ts: () => unknown): void {
  const s = stats.get(name) ?? { compared: 0, nonEmpty: 0 };
  stats.set(name, s);
  const a = routed();
  const b = ts();
  s.compared++;
  if (a !== null && a !== undefined) s.nonEmpty++;
  check(same(a, b), `${name} (case ${s.compared})`);
  if (!same(a, b) && failures < 20) console.log(`  routed ${JSON.stringify(a)?.slice(0, 300)}\n  ts     ${JSON.stringify(b)?.slice(0, 300)}`);
}

const N = 1300;
const r = prng(20261220);

for (let i = 0; i < N; i++) {
  const a = point(r);
  const len = size(r, 800, 15000);
  const ang = (r() - 0.5) * 2 * Math.PI;
  const b = { x: a.x + len * Math.cos(ang), y: a.y + len * Math.sin(ang) };
  const width = size(r, 2000, 1000);
  const depth = size(r, 3000, 3000);
  const degrees = pick(r, [90, 60, 45, 0, 20 + r() * 100, Number.NaN]);
  run(
    "parkingRow",
    () => S.parkingRow(a, b, width, depth, degrees),
    () => S.parkingRowTs(a, b, width, depth, degrees),
  );
}

for (let i = 0; i < N; i++) {
  const round = r() < 0.4;
  const width = size(r, 200, 1500);
  const depth = size(r, 200, 1500);
  run(
    "columnPlan",
    () => S.columnPlan(round, width, depth),
    () => S.columnPlanTs(round, width, depth),
  );
}

const uses: S.PilasterUse[] = ["arch", "struct", "both"];
const structs: S.PilasterStruct[] = ["concrete", "wood", "steel"];
for (let i = 0; i < N; i++) {
  const p: S.Pilaster = {
    use: pick(r, uses),
    shaftOval: r() < 0.4,
    shaftWidth: size(r, 200, 600),
    shaftDepth: size(r, 200, 600),
    shaftRadius: size(r, 0, 200),
    base: r() < 0.5 ? null : { width: size(r, 250, 500), depth: size(r, 50, 200) },
    capital: r() < 0.5 ? null : { width: size(r, 250, 500), depth: size(r, 50, 200) },
    structType: pick(r, structs),
    structOval: r() < 0.4,
    structWidth: size(r, 150, 400),
    structDepth: size(r, 150, 400),
    structOffset: { x: (r() - 0.5) * 100, y: (r() - 0.5) * 100 },
    structRotation: (r() - 0.5) * 2 * Math.PI,
    clearance: size(r, 0, 40),
    centerMark: size(r, 0, 80),
  };
  const shaftFits = p.shaftWidth > 0 && p.shaftDepth > 0;
  const expectHandBack = p.structType === "steel" && p.use !== "arch" && p.structWidth > 0 && p.structDepth > 0 && (p.use === "struct" || shaftFits);
  if (expectHandBack) {
    // stage's steelOutline is built in TypeScript: the module hands this pilaster back, exactly once, and the TypeScript answers
    steelCases++;
    strict = false;
    const before = steelHanded;
    const routed = S.pilasterPlan(p);
    strict = true;
    check(steelHanded === before + 1, `steel pilaster hands back once (case ${steelCases})`);
    const ts = S.pilasterPlanTs(p);
    stats.set("pilasterPlan", { compared: (stats.get("pilasterPlan")?.compared ?? 0) + 1, nonEmpty: (stats.get("pilasterPlan")?.nonEmpty ?? 0) + (routed ? 1 : 0) });
    check(same(routed, ts), `pilasterPlan steel (case ${steelCases})`);
  } else {
    run(
      "pilasterPlan",
      () => S.pilasterPlan(p),
      () => S.pilasterPlanTs(p),
    );
  }
}

for (let i = 0; i < N; i++) {
  const a = point(r);
  const len = size(r, 2000, 9000);
  const ang = (r() - 0.5) * 2 * Math.PI;
  const b = { x: a.x + len * Math.cos(ang), y: a.y + len * Math.sin(ang) };
  const width = size(r, 800, 800);
  const going = size(r, 150, 200);
  const textHeight = size(r, 60, 150);
  run(
    "straightStair",
    () => S.straightStair(a, b, width, going, textHeight),
    () => S.straightStairTs(a, b, width, going, textHeight),
  );
}

// the bounds: a parking row of too many stalls, and a going so tiny that the treads run on, are refused in both bodies
run(
  "bound stalls",
  () => S.parkingRow({ x: 0, y: 0 }, { x: 900000, y: 0 }, 2400, 5000, 90),
  () => S.parkingRowTs({ x: 0, y: 0 }, { x: 900000, y: 0 }, 2400, 5000, 90),
);
run(
  "bound treads",
  () => S.straightStair({ x: 0, y: 0 }, { x: 9000, y: 0 }, 1000, 1e-9, 100),
  () => S.straightStairTs({ x: 0, y: 0 }, { x: 9000, y: 0 }, 1000, 1e-9, 100),
);

for (const [name, s] of stats) {
  console.log(`${name}: ${s.compared} compared, ${s.nonEmpty} non-empty`);
  if (!name.startsWith("bound")) {
    check(s.compared >= 1000, `${name} compares at least 1000 cases`);
    check(s.nonEmpty >= 500, `${name} has at least 500 non-empty answers`);
  }
}
check(handed === 0, `no input handed back to the TypeScript (${handed})`);
check(steelHanded === steelCases, `every steel pilaster was handed back (${steelHanded} of ${steelCases})`);

// timings: a typical object, the TypeScript against the module
function time(label: string, ts: () => unknown, routed: () => unknown, reps = 3000): void {
  let t0 = performance.now();
  for (let i = 0; i < reps; i++) ts();
  const tTs = (performance.now() - t0) / reps;
  t0 = performance.now();
  for (let i = 0; i < reps; i++) routed();
  const tWasm = (performance.now() - t0) / reps;
  console.log(`time ${label}: TypeScript ${tTs.toFixed(4)} ms, module ${tWasm.toFixed(4)} ms`);
}
const A = { x: 0, y: 0 };
const B = { x: 6000, y: 0 };
time("parkingRow 6 m curb, 2.4 m bays, 90 deg", () => S.parkingRowTs(A, B, 2400, 5000, 90), () => S.parkingRow(A, B, 2400, 5000, 90));
time("columnPlan rect 600 by 400", () => S.columnPlanTs(false, 600, 400), () => S.columnPlan(false, 600, 400));
time("pilasterPlan arch, concrete oval struct", () => S.pilasterPlanTs(pilasterSample()), () => S.pilasterPlan(pilasterSample()));
time("straightStair 4.2 m, 250 going", () => S.straightStairTs({ x: 0, y: 0 }, { x: 4200, y: 0 }, 1000, 250, 100), () => S.straightStair({ x: 0, y: 0 }, { x: 4200, y: 0 }, 1000, 250, 100));

function pilasterSample(): S.Pilaster {
  return {
    use: "both",
    shaftOval: false,
    shaftWidth: 400,
    shaftDepth: 400,
    shaftRadius: 40,
    base: { width: 500, depth: 120 },
    capital: { width: 480, depth: 100 },
    structType: "concrete",
    structOval: true,
    structWidth: 300,
    structDepth: 300,
    structOffset: { x: 0, y: 0 },
    structRotation: 0.2,
    clearance: 20,
    centerMark: 50,
  };
}

(wasm as { call: unknown }).call = original;
const total = [...stats.values()].reduce((t, s) => t + s.compared, 0);
console.log(`site plan checks: ${total} cases, ${handed} handed back, ${steelHanded} steel hand-backs (expected ${steelCases}), ${failures} failures`);
if (failures > 0) process.exit(1);
console.log("all passed");
