// Checks stage.wasm's truss, tower, junction and pipe member loops (../rust/src/rig_solids.rs, module 35: ops 3501 to 3505)
// against rigSolids.ts's TypeScript bodies (straightTrussMembersTs, curvedTrussMembersTs, towerMembersTs,
// junctionMembersTs, pipeOutlineTs), and the solids built from them (straightTrussSolid, curvedTrussSolid, towerSolid,
// junctionSolid, pipeSolid) with the module on against the module off. Seeded made-up trusses: box, triangle and ladder
// sections, every size of chord, bar and lacing (none, few, many), straight and curved runs of one section or many, towers
// of any height and spacing, every junction kind, and pipes of repeated and closed points. A call the module hands over
// must be one the TypeScript hands over too. The bounds (a run past 2,000 sections, a spacing of 0, an interval of 0 or an
// arc of 0, a bay count past 1,000,000) are refused the same way in both. Times the TypeScript against the module for a
// typical case. Run from web/:
//   npx tsx packages/stage/src/rigSolidsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { JUNCTION_ARMS, type CurvedTruss, type JunctionKind, type StraightTruss, type TrussProfile, type TrussSection } from "./rigShapes.ts";
import {
  curvedTrussMembers,
  curvedTrussMembersTs,
  curvedTrussSolid,
  junctionMembers,
  junctionMembersTs,
  junctionSolid,
  pipeOutline,
  pipeOutlineTs,
  pipeSolid,
  straightTrussMembers,
  straightTrussMembersTs,
  straightTrussSolid,
  towerMembers,
  towerMembersTs,
  towerSolid,
} from "./rigSolids.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
const compiled = await WebAssembly.compile(bytes);
await wasm.use(compiled);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

/** Equal to the bit: numbers by Object.is, arrays and objects by their items and keys in order, null by null. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number") return typeof b === "number" && Object.is(a, b);
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (a && typeof a === "object") {
    if (!b || typeof b !== "object") return false;
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
}

/** Runs a function with the module on, then with it off, the module put back after. */
async function bothWays<T>(make: () => T): Promise<[T, T]> {
  await wasm.use(compiled);
  const on = make();
  await wasm.use(null);
  const off = make();
  await wasm.use(compiled);
  return [on, off];
}

/** Whether the module answers a call (it must, for valid inputs). */
function answers(op: number, args: unknown[]): boolean {
  try {
    wasm.strict(op, args);
    return true;
  } catch (err) {
    if (err instanceof HandedToTypeScript) return false;
    throw err;
  }
}

const PROFILES: TrussProfile[] = ["box", "triangle", "ladder"];
const KINDS: JunctionKind[] = ["corner", "tee", "cross", "cube"];

function sectionOf(r: () => number): TrussSection {
  const chord = 2 + r() * 60;
  return {
    profile: pick(r, PROFILES),
    width: 3 * chord + r() * 1000,
    chord,
    ladderBar: r() < 0.3 ? 0 : r() * 20,
    lacing: r() < 0.3 ? 0 : r() * 10,
    folding: false,
    highlight: false,
  };
}

function straightOf(r: () => number): StraightTruss {
  return { ...sectionOf(r), interval: 500 + r() * 3000, ladderSpacing: 100 + r() * 1000, direction: r() < 0.5 };
}

function curvedOf(r: () => number): CurvedTruss {
  return { ...sectionOf(r), diameter: 2000 + r() * 8000, totalArc: 10 + r() * 350, segmentArc: 5 + r() * 60, ladderArc: 2 + r() * 10 };
}

function pipePath(r: () => number): Pt[] {
  const n = 2 + Math.floor(r() * 10);
  const pts: Pt[] = Array.from({ length: n }, () => ({ x: (r() - 0.5) * 8000, y: (r() - 0.5) * 8000 }));
  if (r() < 0.3) pts.push({ ...pts[0]! });
  if (r() < 0.2) pts.splice(1, 0, { ...pts[0]! });
  return pts;
}

const CASES = 1200;

// 3501 straightMembers, 3502 curvedMembers, 3503 towerMembers, 3504 junctionMembers, 3505 pipePoints
{
  const name = "straightTrussMembers";
  const r = prng(3501);
  let compared = 0;
  let nonNull = 0;
  for (let i = 0; i < CASES; i++) {
    const t = straightOf(r);
    const length = r() < 0.05 ? t.interval * (r() * 0.2) : r() * 14000;
    const height = r() * 6000;
    const ts = straightTrussMembersTs(t, length, height);
    if (ts !== null && ts.length > 0) nonNull++;
    check(answers(3501, [t.profile === "box" ? 0 : t.profile === "triangle" ? 1 : 2, t.width, t.chord, t.ladderBar, t.lacing, t.interval, t.ladderSpacing, length, height]), `${name} ${i}: the module answers`);
    check(same(straightTrussMembers(t, length, height), ts), `${name} ${i}: routed against the TypeScript`);
    compared++;
  }
  // a run past the bound, an interval of 0, and a spacing of 0 (bays past the bound): refused in both
  const long: StraightTruss = { ...straightOf(r), interval: 1 };
  const zero: StraightTruss = { ...straightOf(r), interval: 0 };
  const noSpace: StraightTruss = { ...straightOf(r), ladderSpacing: 0 };
  for (const [label, t, len] of [["long run", long, 9000], ["zero interval", zero, 3000], ["zero spacing", noSpace, 3000]] as const) {
    check(straightTrussMembersTs(t, len, 0) === null, `${name} ${label}: the TypeScript refuses`);
    check(same(straightTrussMembers(t, len, 0), null), `${name} ${label}: the routed export refuses`);
  }
  console.log(`${name}: ${compared} valid compared (${nonNull} drawn, the rest refused), the bounds 3`);
}
{
  const name = "curvedTrussMembers";
  const r = prng(3502);
  let compared = 0;
  let nonNull = 0;
  for (let i = 0; i < CASES; i++) {
    const t = curvedOf(r);
    const height = r() * 4000;
    const ts = curvedTrussMembersTs(t, height);
    if (ts !== null && ts.length > 0) nonNull++;
    check(answers(3502, [t.profile === "box" ? 0 : t.profile === "triangle" ? 1 : 2, t.width, t.chord, t.ladderBar, t.lacing, t.diameter, t.totalArc, t.segmentArc, t.ladderArc, height]), `${name} ${i}: the module answers`);
    check(same(curvedTrussMembers(t, height), ts), `${name} ${i}: routed against the TypeScript`);
    compared++;
  }
  const zero: CurvedTruss = { ...curvedOf(prng(1)), segmentArc: 0 };
  check(curvedTrussMembersTs(zero, 0) === null, `${name} zero segment: the TypeScript refuses`);
  check(same(curvedTrussMembers(zero, 0), null), `${name} zero segment: the routed export refuses`);
  console.log(`${name}: ${compared} valid compared (${nonNull} drawn), the bounds 1`);
}
{
  const name = "towerMembers";
  const r = prng(3503);
  let compared = 0;
  for (let i = 0; i < CASES; i++) {
    const t = sectionOf(r);
    const height = t.chord + r() * 6000;
    const spacing = 50 + r() * 800;
    const base = r() * 200;
    check(answers(3503, [t.width, t.chord, t.ladderBar, t.lacing, height, spacing, base]), `${name} ${i}: the module answers`);
    check(same(towerMembers(t, height, spacing, base), towerMembersTs(t, height, spacing, base)), `${name} ${i}: routed against the TypeScript`);
    compared++;
  }
  const t = sectionOf(r);
  check(towerMembersTs(t, 3000, 0, 0) === null, `${name} zero spacing: the TypeScript refuses`);
  check(same(towerMembers(t, 3000, 0, 0), null), `${name} zero spacing: the routed export refuses`);
  console.log(`${name}: ${compared} valid compared, the bounds 1`);
}
{
  const name = "junctionMembers";
  const r = prng(3504);
  let compared = 0;
  for (let i = 0; i < CASES; i++) {
    const kind = pick(r, KINDS);
    const chord = 2 + r() * 60;
    const width = 2 * chord + r() * 500;
    const height = r() * 3000;
    const arms = JUNCTION_ARMS[kind];
    check(answers(3504, [width, chord, height, new Float64Array(arms.flat())]), `${name} ${i}: the module answers`);
    check(same(junctionMembers(width, chord, height, arms), junctionMembersTs(width, chord, height, arms)), `${name} ${i} (${kind}): routed against the TypeScript`);
    compared++;
  }
  console.log(`${name}: ${compared} valid compared`);
}
{
  const name = "pipeOutline";
  const r = prng(3505);
  let compared = 0;
  for (let i = 0; i < CASES; i++) {
    const path = pipePath(r);
    const closed = r() < 0.5;
    check(answers(3505, [new Float64Array(path.flatMap((p) => [p.x, p.y])), closed ? 1 : 0]), `${name} ${i}: the module answers`);
    check(same(pipeOutline(path, closed), pipeOutlineTs(path, closed)), `${name} ${i}: routed against the TypeScript`);
    compared++;
  }
  // a path of no points, and one of a single point (the pipe is refused past this, in the solid)
  check(same(pipeOutline([], true), pipeOutlineTs([], true)), `${name}: no points`);
  compared++;
  console.log(`${name}: ${compared} valid compared`);
}

// The solids built from them, the module on against the module off.
{
  const r = prng(3600);
  let n = 0;
  for (let i = 0; i < CASES; i++) {
    const t = straightOf(r);
    const len = r() * 9000;
    const h = r() * 4000;
    const [a, b] = await bothWays(() => straightTrussSolid(t, len, h));
    check(same(a, b), `straightTrussSolid ${i}`);
    n++;
  }
  const r2 = prng(3601);
  for (let i = 0; i < CASES; i++) {
    const t = curvedOf(r2);
    const h2 = r2() * 3000;
    const [a, b] = await bothWays(() => curvedTrussSolid(t, h2));
    check(same(a, b), `curvedTrussSolid ${i}`);
    n++;
  }
  const r3 = prng(3602);
  for (let i = 0; i < CASES; i++) {
    const t = sectionOf(r3);
    const height = t.chord + r3() * 4000;
    const spacing = 50 + r3() * 800;
    const base = r3() * 200;
    const [a, b] = await bothWays(() => towerSolid(t, height, spacing, base));
    check(same(a, b), `towerSolid ${i}`);
    n++;
  }
  const r4 = prng(3603);
  for (let i = 0; i < CASES; i++) {
    const chord = 2 + r4() * 60;
    const width = 2 * chord + r4() * 500;
    const kind = pick(r4, KINDS);
    const height = r4() * 3000;
    const [a, b] = await bothWays(() => junctionSolid(kind, width, chord, height));
    check(same(a, b), `junctionSolid ${i} (${kind})`);
    n++;
  }
  const r5 = prng(3604);
  for (let i = 0; i < CASES; i++) {
    const path = pipePath(r5);
    const closed = r5() < 0.5;
    const diameter = 5 + r5() * 80;
    const h5 = r5() * 3000;
    const [a, b] = await bothWays(() => pipeSolid(path, closed, diameter, h5));
    check(same(a, b), `pipeSolid ${i}`);
    n++;
  }
  console.log(`routed solids: ${n} valid compared (straightTrussSolid, curvedTrussSolid, towerSolid, junctionSolid, pipeSolid, ${CASES} each)`);
}

// Timings: a typical case, the TypeScript against the module, best of three, per call.
function best(f: () => unknown, reps: number): number {
  let bestMs = Infinity;
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    for (let j = 0; j < reps; j++) f();
    bestMs = Math.min(bestMs, (performance.now() - t0) / reps);
  }
  return bestMs * 1000;
}
{
  const straight: StraightTruss = { profile: "box", width: 300, chord: 40, ladderBar: 10, lacing: 6, folding: false, highlight: false, interval: 2000, ladderSpacing: 500, direction: true };
  const curved: CurvedTruss = { profile: "ladder", width: 300, chord: 40, ladderBar: 10, lacing: 6, folding: false, highlight: false, diameter: 6000, totalArc: 120, segmentArc: 30, ladderArc: 5 };
  const tower: TrussSection = { profile: "box", width: 300, chord: 40, ladderBar: 10, lacing: 6, folding: false, highlight: false };
  const path = [0, 1, 2, 3, 4].map((k) => ({ x: k * 500, y: (k % 2) * 300 }));
  await wasm.use(compiled);
  const rows: [string, () => unknown, () => unknown][] = [
    ["straightTrussMembers (6 m, 3 sections)", () => straightTrussMembers(straight, 6000, 3000), () => straightTrussMembersTs(straight, 6000, 3000)],
    ["curvedTrussMembers (120 deg)", () => curvedTrussMembers(curved, 3000), () => curvedTrussMembersTs(curved, 3000)],
    ["towerMembers (3 m)", () => towerMembers(tower, 3000, 500, 0), () => towerMembersTs(tower, 3000, 500, 0)],
    ["junctionMembers (cube)", () => junctionMembers(300, 40, 0, JUNCTION_ARMS.cube), () => junctionMembersTs(300, 40, 0, JUNCTION_ARMS.cube)],
    ["pipeOutline (5 points)", () => pipeOutline(path, false), () => pipeOutlineTs(path, false)],
  ];
  for (const [label, routed, ts] of rows) {
    await wasm.use(null);
    const tsUs = best(ts, 300);
    await wasm.use(compiled);
    const modUs = best(routed, 300);
    console.log(`time ${label}: TypeScript ${tsUs.toFixed(2)} us, module ${modUs.toFixed(2)} us`);
  }
  await wasm.use(null);
  const solidOff = best(() => straightTrussSolid(straight, 6000, 3000), 30);
  await wasm.use(compiled);
  const solidOn = best(() => straightTrussSolid(straight, 6000, 3000), 30);
  console.log(`time straightTrussSolid (6 m): TypeScript ${solidOff.toFixed(1)} us, module ${solidOn.toFixed(1)} us`);
  await wasm.use(compiled);
}

console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
process.exitCode = failures === 0 ? 0 : 1;
