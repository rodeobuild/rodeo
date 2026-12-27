// Checks building.wasm (the Rust in ../rust, module 5: wall_rooms.rs, op 501) against spaceRooms.ts's roomsOfTs (the
// TypeScript body) on seeded made-up walls: rooms of rectangles, L and U shapes and triangles, walls at odd angles
// (the whole plan turned), gaps and overlaps at the corners, tee walls splitting a room, zero-length walls, and many
// rooms in a grid. The nets are polygon-clipping's (wallPolysTs), the same for both sides. Then times the TypeScript
// against the module on a 12-room plan. Run from web/:
//   npx tsx packages/building/src/spaceRoomsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { flatRings } from "./spaceWalls.ts";
import { roomsOf, roomsOfTs, type WallRoom } from "./spaceRooms.ts";
import { wallPolysTs } from "./wallPolys.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let withGross = 0;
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

/** A thin wall from a to b, `t` thick, its ends pushed out by `ext` (an overlap, or a gap when negative). */
function wall(a: Pt, b: Pt, t: number, ext: number): Pt[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l = Math.hypot(dx, dy);
  const ux = dx / l;
  const uy = dy / l;
  const nx = -uy * (t / 2);
  const ny = ux * (t / 2);
  const s = { x: a.x - ux * ext, y: a.y - uy * ext };
  const e = { x: b.x + ux * ext, y: b.y + uy * ext };
  return [
    { x: s.x + nx, y: s.y + ny },
    { x: e.x + nx, y: e.y + ny },
    { x: e.x - nx, y: e.y - ny },
    { x: s.x - nx, y: s.y - ny },
  ];
}

/** Random walls round a room (or rooms), in plan, turned by a random angle. */
function randomPlan(rand: () => number): Pt[][] {
  const r = (a: number, b: number) => a + rand() * (b - a);
  const t = [100, 150, 200, 240][Math.floor(rand() * 4)]!;
  const kind = Math.floor(rand() * 6);
  const polys: Pt[][] = [];
  if (kind === 0 || kind === 5) {
    // a rectangle of rooms (one room, or a row of two)
    const W = r(2000, 7000);
    const H = r(2000, 6000);
    const corners: Pt[] = [
      { x: 0, y: 0 },
      { x: W, y: 0 },
      { x: W, y: H },
      { x: 0, y: H },
    ];
    for (let i = 0; i < 4; i++) polys.push(wall(corners[i]!, corners[(i + 1) % 4]!, t, rand() < 0.5 ? 0 : t / 2));
    if (kind === 5) polys.push(wall({ x: W / 2, y: 0 }, { x: W / 2, y: H }, t, rand() < 0.3 ? -40 : 0));
  } else if (kind === 1) {
    // an L room
    const p: Pt[] = [
      { x: 0, y: 0 },
      { x: 5000, y: 0 },
      { x: 5000, y: 2000 },
      { x: 2500, y: 2000 },
      { x: 2500, y: 4000 },
      { x: 0, y: 4000 },
    ];
    for (let i = 0; i < p.length; i++) polys.push(wall(p[i]!, p[(i + 1) % p.length]!, t, 0));
  } else if (kind === 2) {
    // a U room round a court, the court's mouth closed by a wall
    const p: Pt[] = [
      { x: 0, y: 0 },
      { x: 6000, y: 0 },
      { x: 6000, y: 4000 },
      { x: 4000, y: 4000 },
      { x: 4000, y: 1500 },
      { x: 2000, y: 1500 },
      { x: 2000, y: 4000 },
      { x: 0, y: 4000 },
    ];
    for (let i = 0; i < p.length; i++) polys.push(wall(p[i]!, p[(i + 1) % p.length]!, t, 0));
  } else if (kind === 3) {
    // a triangle at odd angles
    const p: Pt[] = [
      { x: 0, y: 0 },
      { x: r(3000, 6000), y: 0 },
      { x: r(0, 3000), y: r(2500, 4500) },
    ];
    for (let i = 0; i < p.length; i++) polys.push(wall(p[i]!, p[(i + 1) % p.length]!, t, rand() < 0.5 ? 0 : -30));
  } else {
    // a grid of rooms, most of their walls
    const cols = 2 + Math.floor(rand() * 3);
    const rows = 2 + Math.floor(rand() * 3);
    for (let i = 0; i <= cols; i++) polys.push(wall({ x: i * 3000, y: 0 }, { x: i * 3000, y: rows * 2500 }, t, 0));
    for (let j = 0; j <= rows; j++) if (rand() < 0.9) polys.push(wall({ x: 0, y: j * 2500 }, { x: cols * 3000, y: j * 2500 }, t, 0));
  }
  if (rand() < 0.15) polys.push([{ x: 100, y: 100 }, { x: 100, y: 100 }, { x: 100, y: 100 }, { x: 100, y: 100 }]); // zero length
  // turn the plan
  const turn = rand() < 0.4 ? 0 : r(0, 3.1);
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  return polys.map((f) => f.map((q): Pt => ({ x: q.x * c - q.y * s, y: q.x * s + q.y * c })));
}

function checkPlan(footprints: Pt[][], label: string): void {
  let nets: Pt[][];
  let want: WallRoom[];
  try {
    nets = wallPolysTs(footprints, true);
    want = roomsOfTs(footprints);
  } catch {
    refused++;
    return;
  }
  cases++;
  if (want.length) nonEmpty++;
  withGross += want.filter((room) => room.gross !== null).length;
  const got = strictOr(501, [flatRings(footprints), footprints.map((f) => f.length), flatRings(nets), nets.map((n) => n.length)]);
  if (got === HANDED) {
    handed++;
    return;
  }
  // the module gives each room's net and gross; the islands are worked out the same way on both paths, so compare them through roomsOf
  check(same(got, want.map(({ net, gross }) => ({ net, gross }))), `roomsOf ${label}`);
  check(same(roomsOf(footprints), want), `roomsOf islands ${label}`);
}

for (let seed = 1; seed <= 600; seed++) {
  checkPlan(randomPlan(prng(seed * 6151)), `plan ${seed}`);
}

// Timing: a 12-room plan (a 4 by 3 grid), the TypeScript against the module
const grid = (() => {
  const out: Pt[][] = [];
  for (let i = 0; i <= 4; i++) out.push(wall({ x: i * 3000, y: 0 }, { x: i * 3000, y: 3 * 2500 }, 150, 0));
  for (let j = 0; j <= 3; j++) out.push(wall({ x: 0, y: j * 2500 }, { x: 4 * 3000, y: j * 2500 }, 150, 0));
  return out;
})();
const gridNets = wallPolysTs(grid, true);
const time = (f: () => unknown): number => {
  f();
  const t0 = performance.now();
  for (let n = 0; n < 200; n++) f();
  return (performance.now() - t0) / 200;
};
const tsMs = time(() => roomsOfTs(grid));
const wasmMs = time(() => strictOr(501, [flatRings(grid), grid.map((f) => f.length), flatRings(gridNets), gridNets.map((n) => n.length)]));
console.log(`timing, 12-room grid: roomsOf TypeScript (join included) ${(tsMs * 1000).toFixed(1)} µs; module, the post-join step alone ${(wasmMs * 1000).toFixed(1)} µs`);

console.log(`cases ${cases}, non-empty ${nonEmpty}, rooms with a gross ring ${withGross}, refused by the join ${refused}, handed to TypeScript ${handed}, failures ${failures}`);
if (failures) process.exit(1);
