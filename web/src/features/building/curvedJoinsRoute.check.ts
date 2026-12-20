// Checks the editor's routed curved joins and door poses (curvedJoins.ts's straightJoin and sideJoin, curvedDoors.ts's spotOf)
// against main's maths frozen before they were routed (curvedJoinsMain.ref.ts, curvedDoorsMain.ref.ts), on seeded made-up walls
// and clicks, with building.wasm in use; then runs the curved join and curved door checks (curvedJoins.check.ts and
// curvedDoors.check.ts) with the module in use, so the passes the editor runs go through building.wasm's ops 3101 to 3106.
// Run from web/:
//   npx tsx src/features/building/curvedJoinsRoute.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { ObjectInfo, Pt } from "@rodeo.build/vwx";
import { wasm } from "@rodeo.build/building/wasm";
import { sideJoin, straightJoin } from "./curvedJoins.ts";
import { spotOf } from "./curvedDoors.ts";
import { sideJoin as sideJoinMain, straightJoin as straightJoinMain } from "./curvedJoinsMain.ref.ts";
import { spotOf as spotOfMain } from "./curvedDoorsMain.ref.ts";
import type { Ready } from "./kinds/curvedWall.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

await wasm.use(readFileSync(new URL("../../../packages/building/building.wasm", import.meta.url)));
check(wasm.inUse(), "building.wasm is in use");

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

/** The same to the bit (NaN and -0 included), arrays and objects with the same keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const pick = (r: () => number, lo: number, hi: number): number => lo + (hi - lo) * r();
const pt = (x: number, y: number): Pt => ({ x, y });

// a curved wall's Ready, as far as the joins read it (the arc, its length, thickness and side)
let cases = 0;
for (let seed = 1; seed <= 1200; seed++) {
  const r = prng(seed * 6121);
  const radius = seed % 5 === 0 ? pick(r, 0.5, 4) : seed % 7 === 0 ? pick(r, 1e5, 1e6) : pick(r, 100, 20000);
  const sweep = (r() < 0.5 ? -1 : 1) * pick(r, 0.1, 5.5);
  const arc = { c: pt(pick(r, -4000, 4000), pick(r, -4000, 4000)), r: radius, a0: pick(r, -Math.PI, Math.PI), sweep };
  const ready = { arc, len: Math.abs(sweep) * radius, thickness: pick(r, 40, 400) * (seed % 5 === 0 ? 0.01 : 1), side: r() < 0.5 ? -1 : 1 } as unknown as Ready;
  const end = r() < 0.5 ? "start" : "end";
  const s0 = end === "end" ? ready.len : 0;
  const q = pt(arc.c.x + radius * Math.cos(arc.a0 + (sweep * s0) / ready.len), arc.c.y + radius * Math.sin(arc.a0 + (sweep * s0) / ready.len));
  const near = pt(q.x + pick(r, -300, 300), q.y + pick(r, -300, 300));
  const dir = pt(Math.cos(pick(r, 0, 6.3)), Math.sin(pick(r, 0, 6.3)));
  const seg = { a: near, b: pt(near.x + dir.x * pick(r, 50, 4000), near.y + dir.y * pick(r, 50, 4000)), thickness: pick(r, 50, 350) };
  const corner = r() < 0.5;
  cases++;
  check(same(straightJoin(ready, end, seg, corner), straightJoinMain(ready, end, seg, corner)), `straightJoin ${seed} differs from main`);
  const far = pt(q.x + pick(r, -600, 600), q.y + pick(r, -600, 600));
  const sseg = { a: far, b: pt(far.x + dir.x * pick(r, 50, 900), far.y + dir.y * pick(r, 50, 900)), thickness: pick(r, 50, 350) };
  const which = r() < 0.5 ? "a" : "b";
  cases++;
  check(same(sideJoin(ready, sseg, which), sideJoinMain(ready, sseg, which, 40)), `sideJoin ${seed} differs from main`);
  // a door's pose at a click, in a wall whose frame is turned and set down
  const frame = { insertion: pt(pick(r, -3000, 3000), pick(r, -3000, 3000)), turned: pick(r, -180, 180) };
  const c = { o: frame as unknown as ObjectInfo, r: ready, v: undefined, values: {} } as never;
  const click = pt(q.x + pick(r, -500, 500), q.y + pick(r, -500, 500));
  const op = { mid: pick(r, 100, 1000) };
  cases++;
  check(same(spotOf(c, click, op), spotOfMain(c, click, op)), `spotOf ${seed} differs from main`);
}
console.log(`routed editor maths against main's: ${cases} cases`);

// the existing curved join and curved door checks, run with the module in use
await import("./curvedJoins.check.ts");
await import("./curvedDoors.check.ts");

console.log(`failures: ${failures}`);
if (failures) process.exitCode = 1;
