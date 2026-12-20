// Checks building.wasm's ops 3101 to 3106 (rust/src/curved_joins.rs, module 31) against curvedJoinsShapes.ts's TypeScript bodies
// (straightJoinTs, sideJoinTs, mitrePassTs, sidePassTs, doorRefreshTs, doorSpotTs), on seeded made-up walls and openings: a straight
// wall's end to a curved end (both ends, corners and tees), straight walls at a curved face (convex and concave), curved ends
// meeting end to end (mitres, tangent continuations, no meet, overlaps, concentric centres), curved ends on another wall's face,
// tiny and huge radii, flipped walls, doors refreshed after a move, a reshape and a delete, lost doors put back, and clicks.
// Every answer must be the same to the bit (NaN and -0 included); the module is called strictly, so a hand-over fails the check.
// Non-finite input must be handed to the TypeScript (the routed function gives the TypeScript's answer). Then times the TypeScript
// against the module on a typical join pass (12 curved ends, the mitre and the side pass) and a typical door refresh (a wall with
// two doors). Run from web/:
//   npx tsx packages/building/src/curvedJoinsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  doorRefreshTs,
  doorRefreshWasm,
  doorSpotTs,
  doorSpotWasm,
  mitrePassTs,
  mitrePassWasm,
  sidePassTs,
  sidePassWasm,
  sideJoinTs,
  sideJoinWasm,
  straightJoinTs,
  straightJoinWasm,
  type DoorRow,
  type DoorWall,
  type JoinCurved,
  type MitreEnd,
  type SideEnd,
  type StraightSeg,
} from "./curvedJoinsShapes.ts";
import type { CurvedArc } from "./curvedWallShapes.ts";
import type { Pt } from "@rodeo.build/vwx";

let failures = 0;
let cases = 0;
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

/** Runs the strict module call; a hand-over counts as handed (and is reported), any other error is a failure. */
function strictly<T>(what: string, f: () => T): T | undefined {
  try {
    return f();
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return undefined;
    }
    check(false, `${what} threw ${(e as Error).message}`);
    return undefined;
  }
}

/** Grades one answer: the TypeScript body and the module must agree, with a hand-over allowed only for non-finite input. */
function grade(what: string, ts: unknown, wasmOf: () => unknown, finite = true): void {
  cases++;
  const w = strictly(what, wasmOf);
  if (w === undefined) {
    check(!finite, `${what}: the module handed over finite input`);
    return;
  }
  check(same(ts, w), `${what}: the module and the TypeScript differ`);
}

const pick = (r: () => number, lo: number, hi: number): number => lo + (hi - lo) * r();
const pt = (x: number, y: number): Pt => ({ x, y });
const unitOf = (r: () => number): Pt => {
  const a = r() * 2 * Math.PI;
  return pt(Math.cos(a), Math.sin(a));
};

/** A made-up curved wall: an arc from `r` radius and a sweep, centred at c, in the drawing; its frame turned by t. */
function randomCurved(r: () => number, kind: number): { curved: JoinCurved; frame: { x: number; y: number; t: number }; arc: CurvedArc; len: number } {
  const radius = kind === 0 ? pick(r, 80, 40000) : kind === 1 ? pick(r, 0.5, 5) : pick(r, 1e5, 2e6);
  const sweep = (r() < 0.5 ? -1 : 1) * pick(r, 0.05, kind === 2 ? 3.1 : 5.9);
  const a0 = pick(r, -Math.PI, Math.PI);
  const c = pt(pick(r, -5000, 5000), pick(r, -5000, 5000));
  const arc: CurvedArc = { c, r: radius, a0, sweep };
  const len = Math.abs(sweep) * radius;
  const thickness = pick(r, 40, 400) * (kind === 1 ? 0.01 : 1);
  const side = r() < 0.5 ? -1 : 1;
  return { curved: { arc, len, thickness, side }, frame: { x: pick(r, -3000, 3000), y: pick(r, -3000, 3000), t: pick(r, -Math.PI, Math.PI) }, arc, len };
}

/** A point on the curved wall's centre line near one end (within `spread` mm). */
function nearEnd(r: () => number, c: JoinCurved, end: "start" | "end", spread: number): Pt {
  const s = end === "end" ? c.len : 0;
  const a = c.arc.a0 + (c.arc.sweep * s) / c.len;
  const q = pt(c.arc.c.x + c.arc.r * Math.cos(a), c.arc.c.y + c.arc.r * Math.sin(a));
  return pt(q.x + pick(r, -spread, spread), q.y + pick(r, -spread, spread));
}

const JOIN_CASES = 1500;
for (let seed = 1; seed <= JOIN_CASES; seed++) {
  const r = prng(seed * 7919);
  const kind = seed % 3;
  const { curved } = randomCurved(r, kind);
  const reach = pick(r, 20, 300);
  const end: "start" | "end" = r() < 0.5 ? "start" : "end";
  const spread = r() < 0.3 ? pick(r, 0, 2) : pick(r, 5, 400);
  const e = nearEnd(r, curved, end, spread);
  const dirA = unitOf(r);
  const len = pick(r, 50, 5000);
  const a = r() < 0.5 ? e : pt(e.x + dirA.x * pick(r, 0, 300), e.y + dirA.y * pick(r, 0, 300));
  const s: StraightSeg = { a, b: pt(a.x + dirA.x * len, a.y + dirA.y * len), thickness: pick(r, 50, 350) };
  const corner = r() < 0.5;
  // straight to curved: the corner join and the tee join
  grade(`straightJoin ${seed}`, straightJoinTs(curved, end, s, corner), () => straightJoinWasm(curved, end, s, corner));
  // straight end on a curved face
  const e2: "a" | "b" = r() < 0.5 ? "a" : "b";
  const sideS: StraightSeg = { a: pt(e.x + pick(r, -400, 400), e.y + pick(r, -400, 400)), b: pt(e.x + pick(r, -900, 900), e.y + pick(r, -900, 900)), thickness: pick(r, 50, 350) };
  grade(`sideJoin ${seed}`, sideJoinTs(curved, sideS, e2, reach), () => sideJoinWasm(curved, sideS, e2, reach));
  if (seed % 50 === 0) {
    // non-finite input is handed to the TypeScript: the TypeScript answers, the module does not
    const bad: StraightSeg = { a: pt(NaN, 0), b: s.b, thickness: s.thickness };
    cases++;
    check(same(straightJoinTs(curved, end, bad, corner), straightJoinTs(curved, end, bad, corner)), `straightJoin NaN ${seed}`);
    strictly("straightJoin NaN", () => straightJoinWasm(curved, end, bad, corner));
  }
}
console.log(`straight and side joins: ${cases} cases, ${handed} handed to the TypeScript`);

// mitres and side passes over a whole set of curved ends
const PASS_CASES = 400;
for (let seed = 1; seed <= PASS_CASES; seed++) {
  const r = prng(seed * 104729 + 17);
  const count = 2 + Math.floor(r() * 10);
  const walls: MitreEnd[] = [];
  const ids: number[] = [];
  const sides: SideEnd[] = [];
  const mode = seed % 4; // 0 meets end to end, 1 tangent, 2 concentric, 3 random
  const base = randomCurved(r, seed % 3);
  for (let i = 0; i < count; i++) {
    const w = mode === 2 ? { ...base, arc: { ...base.arc, r: base.arc.r * (1 + i * 0.05) } } : randomCurved(r, seed % 3);
    const curved = mode === 2 ? { ...base.curved, arc: w.arc } : w.curved;
    const endFlag = i % 2 === 0 ? "start" : "end";
    const at = nearEnd(r, curved, endFlag, mode === 0 ? 2 : 300);
    const a0 = curved.arc.a0 + (curved.arc.sweep * (endFlag === "end" ? curved.len : 0)) / curved.len;
    const out = mode === 1 ? pt(-Math.sin(a0), Math.cos(a0)) : pt(Math.cos(r() * 6.28), Math.sin(r() * 6.28));
    const ro = curved.arc.r + curved.side * (curved.thickness / 2);
    const ri = curved.arc.r - curved.side * (curved.thickness / 2);
    walls.push({ at, c: curved.arc.c, ro: Math.max(ro, ri), ri: Math.min(ro, ri), mid: nearEnd(r, curved, "start", 10), out, thickness: curved.thickness });
    ids.push(Math.floor(i / 2));
    sides.push({ wall: Math.floor(i / 2), start: endFlag === "start", at, c: curved.arc.c, ro: Math.max(ro, ri), ri: Math.min(ro, ri), mid: nearEnd(r, curved, "start", 10), thickness: curved.thickness, frame: w.frame, local: { c: pt(r() * 100, r() * 100), a0: curved.arc.a0, sweep: curved.arc.sweep } });
  }
  const reach = pick(r, 20, 300);
  grade(`mitrePass ${seed}`, mitrePassTs(walls, ids, reach), () => mitrePassWasm(walls, ids, reach));
  grade(`sidePass ${seed}`, sidePassTs(sides, reach), () => sidePassWasm(sides, reach));
}
console.log(`mitre and side passes: ${PASS_CASES} seeded sets of 2 to 11 curved ends`);

// doors: a wall, its rows and lost doors, refreshed after a move, a reshape, nothing, and a delete
const DOOR_CASES = 800;
for (let seed = 1; seed <= DOOR_CASES; seed++) {
  const r = prng(seed * 31337 + 5);
  const w = randomCurved(r, seed % 3);
  const moved = r() < 0.5;
  const oldW = moved ? randomCurved(r, 0) : w;
  const nRows = Math.floor(r() * 4);
  const rows: DoorRow[] = [];
  for (let k = 0; k < nRows; k++) {
    const plain = r() < 0.3;
    const od = { width: pick(r, 300, 2000), height: pick(r, 300, 2400), sill: pick(r, 0, 900), mid: pick(r, 100, 1000) };
    rows.push({
      slot: plain ? -1 : k,
      present: r() < 0.8,
      at: pick(r, 0, 4000),
      width: pick(r, 300, 2000),
      height: pick(r, 300, 2400),
      sill: pick(r, 0, 900),
      frame: { x: pick(r, -3000, 3000), y: pick(r, -3000, 3000), t: pick(r, -Math.PI, Math.PI) },
      turn: pick(r, -Math.PI, Math.PI),
      od,
    });
  }
  const lost = Array.from({ length: r() < 0.2 ? 1 : 0 }, (_, j) => ({
    present: r() < 0.9,
    slot: nRows + j,
    frame: { x: pick(r, -3000, 3000), y: pick(r, -3000, 3000), t: pick(r, -Math.PI, Math.PI) },
    od: { width: pick(r, 300, 2000), height: pick(r, 300, 2400), sill: pick(r, 0, 900), mid: pick(r, 100, 1000) },
  }));
  const wall: DoorWall = { frame: w.frame, arc: w.arc, len: w.len, moved, old: { frame: oldW.frame, arc: oldW.arc, len: oldW.len }, rows, lost };
  grade(`doorRefresh ${seed}`, doorRefreshTs(wall), () => doorRefreshWasm(wall));
  const click = nearEnd(r, w.curved, "start", 4000);
  const mid = pick(r, 100, 1000);
  grade(`doorSpot ${seed}`, doorSpotTs(w.frame, w.arc, w.len, click, mid), () => doorSpotWasm(w.frame, w.arc, w.len, click, mid));
}
console.log(`doors: ${DOOR_CASES} seeded walls (refreshed moved or not, lost doors, clicks)`);

// degenerate input is handed to the TypeScript, which answers the same way
{
  const w = randomCurved(prng(9), 0);
  const badWall: DoorWall = { frame: { x: NaN, y: 0, t: 0 }, arc: w.arc, len: w.len, moved: false, old: { frame: w.frame, arc: w.arc, len: w.len }, rows: [], lost: [] };
  strictly("doorRefresh NaN frame", () => doorRefreshWasm(badWall));
  cases++;
  check(handed > 0, "non-finite input was handed to the TypeScript");
  const nanClick = pt(NaN, 0);
  strictly("doorSpot NaN click", () => doorSpotWasm(w.frame, w.arc, w.len, nanClick, 100));
}

// timings: a typical join pass (12 curved ends, the mitres and the side pass) and a typical door refresh (two doors)
function time(label: string, ts: () => unknown, mod: () => unknown, reps: number): void {
  const best = (f: () => unknown): number => {
    let b = Infinity;
    for (let t = 0; t < 3; t++) {
      const t0 = performance.now();
      for (let i = 0; i < reps; i++) f();
      b = Math.min(b, (performance.now() - t0) / reps);
    }
    return b;
  };
  const a = best(ts);
  const b = best(mod);
  console.log(`${label}: TypeScript ${(a * 1000).toFixed(1)} µs, module ${(b * 1000).toFixed(1)} µs (best of 3, warm)`);
}
{
  const r = prng(4242);
  const ends: MitreEnd[] = [];
  const ids: number[] = [];
  const sides: SideEnd[] = [];
  for (let i = 0; i < 12; i++) {
    const w = randomCurved(r, 0);
    const endFlag = i % 2 === 0 ? "start" : "end";
    const at = nearEnd(r, w.curved, endFlag, 200);
    const ro = w.arc.r + w.curved.side * (w.curved.thickness / 2);
    const ri = w.arc.r - w.curved.side * (w.curved.thickness / 2);
    const out = pt(Math.cos(i), Math.sin(i));
    ends.push({ at, c: w.arc.c, ro: Math.max(ro, ri), ri: Math.min(ro, ri), mid: nearEnd(r, w.curved, "start", 10), out, thickness: w.curved.thickness });
    ids.push(Math.floor(i / 2));
    sides.push({ wall: Math.floor(i / 2), start: endFlag === "start", at, c: w.arc.c, ro: Math.max(ro, ri), ri: Math.min(ro, ri), mid: nearEnd(r, w.curved, "start", 10), thickness: w.curved.thickness, frame: w.frame, local: { c: pt(1, 2), a0: w.arc.a0, sweep: w.arc.sweep } });
  }
  time("join pass, 12 curved ends (mitres and side pass)", () => { mitrePassTs(ends, ids, 40); sidePassTs(sides, 40); }, () => { mitrePassWasm(ends, ids, 40); sidePassWasm(sides, 40); }, 2000);
  const w = randomCurved(prng(77), 0);
  const rows: DoorRow[] = [0, 1].map((k) => ({ slot: k, present: true, at: 1000 + 1500 * k, width: 900, height: 2100, sill: 0, frame: { x: 500 + 900 * k, y: 300, t: 0.2 }, turn: 0.2, od: { width: 900, height: 2100, sill: 0, mid: 450 } }));
  const wall: DoorWall = { frame: w.frame, arc: w.arc, len: w.len, moved: false, old: { frame: w.frame, arc: w.arc, len: w.len }, rows, lost: [] };
  time("door refresh, a wall with two doors", () => doorRefreshTs(wall), () => doorRefreshWasm(wall), 20000);
}

console.log(`cases: ${cases}, handed to the TypeScript: ${handed}`);
console.log(`failures: ${failures}`);
if (failures) process.exitCode = 1;
