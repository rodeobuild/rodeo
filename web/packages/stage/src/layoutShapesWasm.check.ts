// Checks stage.wasm (the Rust in ../rust, module 10: layout_shapes.rs, ops 1001 to 1004) against layoutShapes.ts's *Ts bodies:
// roomWireframe, roundRoom, roundDrawing and roomPath give the same answer to the bit and in the same key order, on seeded
// made-up rooms: 0 to 40 corners (degenerate rings of 0, 1 and 2 corners among them), 0 to 25 spots, widths and depths from 0
// to 2,000 mm (zero and negative among them), gaps of 0 and up, unicode and long Room IDs. A ring with no corners is refused:
// the module hands it back and the TypeScript throws, in both bodies, which the check counts. Then times the TypeScript
// against the module for a typical room: a rectangle with 12 spots, and 10 rooms for roomPath.
// Run from web/:
//   npx tsx packages/stage/src/layoutShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  roomPath,
  roomPathTs,
  roomWireframe,
  roomWireframeTs,
  roundDrawing,
  roundDrawingTs,
  roundRoom,
  roundRoomTs,
  type RoomRing,
} from "./layoutShapes.ts";

let failures = 0;
let cases = 0;
const nonEmpty = { wireframe: 0, roundRoom: 0, roundDrawing: 0, roomPath: 0 };
const refused = { wireframe: 0, roundRoom: 0 };
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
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

/** Equal to the bit, key by key in order (Object.is for numbers, so -0 and 0 differ). */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** What a body answers: its value, or the message it throws. */
type Outcome = { ok: unknown } | { err: string };
function outcome(f: () => unknown): Outcome {
  try {
    return { ok: f() };
  } catch (err) {
    return { err: err instanceof Error ? err.message : String(err) };
  }
}
function sameOutcome(a: Outcome, b: Outcome): boolean {
  if ("err" in a || "err" in b) return "err" in a && "err" in b && a.err === b.err;
  return same(a.ok, b.ok);
}

/** Whether the module hands the input to the TypeScript (strict, so a hand-off shows). */
function handedBy(op: number, input: unknown[]): boolean {
  try {
    wasm.strict(op, input);
    return false;
  } catch (err) {
    if (err instanceof HandedToTypeScript) return true;
    throw err;
  }
}

const r = prng(1001);
const LETTERS = "abcdefghijklmnopqrstuvwxyz ABCDEFGHIJKLMNOPQRSTUVWXYZ-/.";
const UNICODE = ["Küche", "室内", "🏠", "Åhus", "Straße"];

function num(lo: number, hi: number): number {
  return lo + r() * (hi - lo);
}
function corners(n: number, scale: number): Pt[] {
  const cx = num(-scale, scale);
  const cy = num(-scale, scale);
  return Array.from({ length: n }, () => ({ x: cx + num(-scale, scale), y: cy + num(-scale, scale) }));
}
function ringCount(): number {
  if (r() < 0.12) return 0;
  if (r() < 0.1) return 1 + Math.floor(r() * 2);
  return 3 + Math.floor(r() * 8);
}
function text(max: number): string {
  const n = Math.floor(r() * (max + 1));
  let s = "";
  for (let i = 0; i < n; i++) s += r() < 0.05 ? UNICODE[Math.floor(r() * UNICODE.length)]! : LETTERS[Math.floor(r() * LETTERS.length)]!;
  return s;
}
function sizesGen(): { width: number; depth: number; rack: boolean }[] {
  const n = r() < 0.1 ? 0 : r() < 0.15 ? 1 : Math.floor(r() * 26);
  return Array.from({ length: n }, () => ({
    width: r() < 0.05 ? 0 : num(40, 2000),
    depth: r() < 0.05 ? (r() < 0.5 ? 0 : -50) : num(20, 800),
    rack: r() < 0.5,
  }));
}
const flat = (ring: readonly Pt[]): Float64Array => Float64Array.from(ring.flatMap((p) => [p.x, p.y]));

// roomWireframe: 0 to 40 corners, z from the floor and the top (zero and negative among them)
for (let i = 0; i < 600; i++) {
  const n = r() < 0.12 ? 0 : r() < 0.1 ? Math.floor(r() * 3) : Math.floor(r() * 41);
  const ring = corners(n, r() < 0.2 ? 0 : 5000);
  const z0 = r() < 0.2 ? 0 : num(-500, 500);
  const z1 = r() < 0.2 ? 2700 : num(0, 6000);
  cases++;
  const refuse = ring.length === 0;
  check(handedBy(1001, [flat(ring), z0, z1]) === refuse, `roomWireframe ${i}: handed to TypeScript ${!refuse ? "unexpectedly" : "not"}`);
  if (refuse) refused.wireframe++;
  const got = outcome(() => roomWireframe(ring, z0, z1));
  const want = outcome(() => roomWireframeTs(ring, z0, z1));
  if (!("err" in want)) nonEmpty.wireframe++;
  check(sameOutcome(got, want), `roomWireframe ${i} (${n} corners): module and TypeScript differ`);
}

// roundRoom: rings from none to 12 corners (both windings), spots from none to 25 (zero and negative sizes among them)
for (let i = 0; i < 600; i++) {
  const n = ringCount() % 13;
  const ring = corners(n, 3000 * r() + 100);
  const sizes = sizesGen();
  const gap = r() < 0.2 ? 0 : num(0, 120);
  cases++;
  const refuse = ring.length === 0 && sizes.length > 0;
  const handed = handedBy(1002, [flat(ring), Float64Array.from(sizes.flatMap((s) => [s.width, s.depth])), gap]);
  check(handed === refuse, `roundRoom ${i}: handed to TypeScript ${handed} (expected ${refuse})`);
  if (refuse) refused.roundRoom++;
  const got = outcome(() => roundRoom(ring, sizes, gap));
  const want = outcome(() => roundRoomTs(ring, sizes, gap));
  if ("ok" in want && (want.ok as unknown[]).length > 0) nonEmpty.roundRoom++;
  check(sameOutcome(got, want), `roundRoom ${i} (${n} corners, ${sizes.length} spots, gap ${gap}): module and TypeScript differ`);
}

// roundDrawing: drawings' bounds (negative and zero among them), spots from none to 20, racks and others mixed
for (let i = 0; i < 400; i++) {
  const x0 = r() < 0.2 ? 0 : num(-4000, 2000);
  const y1 = r() < 0.2 ? 0 : num(-2000, 6000);
  const box = { x0, y0: 0, x1: x0 + num(0, 9000), y1 };
  const sizes = sizesGen().slice(0, 20);
  const gap = r() < 0.2 ? 0 : num(0, 300);
  cases++;
  const trip = Float64Array.from(sizes.flatMap((s) => [s.width, s.depth, s.rack ? 1 : 0]));
  check(!handedBy(1003, [x0, y1, trip, gap]), `roundDrawing ${i}: handed to TypeScript`);
  const got = outcome(() => roundDrawing(box, sizes, gap));
  const want = outcome(() => roundDrawingTs(box, sizes, gap));
  if ("ok" in want && (want.ok as unknown[]).length > 0) nonEmpty.roundDrawing++;
  check(sameOutcome(got, want), `roundDrawing ${i} (${sizes.length} spots, gap ${gap}): module and TypeScript differ`);
}

// roomPath: rooms from none to 12 (IDs empty, unicode, long and ordinary; rings of 0 to 8 corners), the point inside some or none
for (let i = 0; i < 300; i++) {
  const count = r() < 0.1 ? 0 : Math.floor(r() * 13);
  const rooms: RoomRing[] = Array.from({ length: count }, () => {
    const id = r() < 0.1 ? "" : r() < 0.05 ? text(200) : r() < 0.1 ? UNICODE[Math.floor(r() * UNICODE.length)]! : text(12);
    const n = r() < 0.15 ? Math.floor(r() * 3) : 3 + Math.floor(r() * 6);
    return { id, ring: corners(n, num(200, 6000)) };
  });
  const p = { x: num(-4000, 4000), y: num(-4000, 4000) };
  cases++;
  const ids = rooms.map((x) => x.id);
  const rings = rooms.map((x) => flat(x.ring));
  check(!handedBy(1004, [ids, rings, [p.x, p.y]]), `roomPath ${i}: handed to TypeScript`);
  const got = outcome(() => roomPath(rooms, p));
  const want = outcome(() => roomPathTs(rooms, p));
  if ("ok" in want && (want.ok as string) !== "") nonEmpty.roomPath++;
  check(sameOutcome(got, want), `roomPath ${i} (${count} rooms): module and TypeScript differ`);
}

// timing: the TypeScript bodies against the module (through the routed wrappers) for a typical room
function time(fn: () => unknown, n: number): number {
  for (let i = 0; i < 200; i++) fn();
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn();
  return (performance.now() - t0) / n;
}
const rect: Pt[] = [
  { x: 0, y: 0 },
  { x: 6000, y: 0 },
  { x: 6000, y: 4000 },
  { x: 0, y: 4000 },
];
const twelveSpots = Array.from({ length: 12 }, (_, i) => ({ width: 600 + 10 * i, depth: 600, rack: i % 2 === 0 }));
const tenRooms: RoomRing[] = Array.from({ length: 10 }, (_, i) => ({ id: `R${i}`, ring: rect.map((p) => ({ x: p.x + i * 10, y: p.y + i * 10 })) }));
const roundTs = time(() => roundRoomTs(rect, twelveSpots, 50), 5000);
const roundWasm = time(() => roundRoom(rect, twelveSpots, 50), 5000);
const drawTs = time(() => roundDrawingTs({ x0: 0, y0: 0, x1: 6000, y1: 4000 }, twelveSpots, 50), 5000);
const drawWasm = time(() => roundDrawing({ x0: 0, y0: 0, x1: 6000, y1: 4000 }, twelveSpots, 50), 5000);
const pathTs = time(() => roomPathTs(tenRooms, { x: 2000, y: 1000 }), 5000);
const pathWasm = time(() => roomPath(tenRooms, { x: 2000, y: 1000 }), 5000);

console.log(
  `layoutShapes: cases ${cases}, non-empty roomWireframe ${nonEmpty.wireframe}, roundRoom ${nonEmpty.roundRoom}, roundDrawing ${nonEmpty.roundDrawing}, roomPath ${nonEmpty.roomPath}, refused to TypeScript (empty rings) ${refused.wireframe + refused.roundRoom}, failures ${failures}`,
);
console.log(`timing (ms per call): roundRoom 12 spots TypeScript ${roundTs.toFixed(5)}, module ${roundWasm.toFixed(5)}`);
console.log(`timing (ms per call): roundDrawing 12 spots TypeScript ${drawTs.toFixed(5)}, module ${drawWasm.toFixed(5)}`);
console.log(`timing (ms per call): roomPath 10 rooms TypeScript ${pathTs.toFixed(5)}, module ${pathWasm.toFixed(5)}`);
if (failures > 0) process.exit(1);
console.log("layoutShapes: all checks passed");
