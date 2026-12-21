// Checks stage.wasm (the Rust in ../rust/src/schematic_hits.rs, module 58, ops 5801 and 5802) against schematicHits.ts's
// TypeScript bodies (deviceHitTs, nearestSocketTs), on seeded made-up devices: sockets on all four sides at slots from 0
// to 12 (and fractions and a slot past the box), boxes of 0 to 900 wide and tall, pitches of 0 to 60, devices turned over
// full turns and odd angles, devices stacked over one another, and points on the sockets' marks, on the box edges, just
// outside them and far away. Nearest-socket candidates with the same and different near corners and tips, ties, and
// candidates that may not take the adapter. Compares the routed exports with the TypeScript bodies to the bit (differ),
// and counts the module's own answers per op (a routed call that gave NO_WASM ran the TypeScript instead). Then times
// the TypeScript against the module for 200 devices of 10 sockets and 500 candidates.
// Run from web/:
//   npx tsx packages/stage/src/schematicHitsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import type { Side, Socket } from "./ccadShapes.ts";
import { deviceHit, deviceHitHeld, deviceHitTs, heldDevices, type HitDevice, nearestSocket, nearestSocketTs, type SocketCandidate } from "./schematicHits.ts";
import { wasm } from "./wasm.ts";

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
if (wasm.call(5802, [Float64Array.of(1), Float64Array.of()]) === NO_WASM) {
  console.log("FAIL stage.wasm did not take op 5802: the module is not in use");
  process.exit(1);
}

// count the module's own answers per op
const moduleAnswers = new Map<number, number>();
const routedCall = wasm.call;
wasm.call = (op, input, options) => {
  const got = routedCall(op, input, options);
  if (got !== NO_WASM) moduleAnswers.set(op, (moduleAnswers.get(op) ?? 0) + 1);
  return got;
};
// the fast lane (the held device hit asks it)
const routedFastInto = wasm.fastInto;
wasm.fastInto = (op, input, out, strict) => {
  const got = routedFastInto(op, input, out, strict);
  if (got >= 0) moduleAnswers.set(op, (moduleAnswers.get(op) ?? 0) + 1);
  return got;
};
// nearestSocket takes the fast lane's number (fastNumber)
const routedFastNumber = wasm.fastNumber;
wasm.fastNumber = (op, input, strict) => {
  const got = routedFastNumber(op, input, strict);
  if (got !== NO_WASM) moduleAnswers.set(op, (moduleAnswers.get(op) ?? 0) + 1);
  return got;
};

let failures = 0;
let compared = 0;
let deviceHits = 0;
let socketHits = 0;
function same(what: string, got: unknown, want: unknown): void {
  compared++;
  const d = differ(got, want);
  if (d !== "") {
    failures++;
    if (failures <= 20) console.log(`FAIL ${what}: ${d}`);
  }
}

// seeded made-up inputs (mulberry32)
let seed = 31;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];

const SIDES: Side[] = ["L", "R", "T", "B"];
function makeSockets(n: number): Socket[] {
  const out: Socket[] = [];
  for (let k = 0; k < n; k++) {
    out.push({
      id: k + 1,
      name: "",
      tag: "",
      type: "IN",
      side: pick(SIDES),
      slot: pick([0, 1, 2, 3, 5, 8, 12, 0.5, 30]),
      signal: "",
      connector: "",
      terminated: false,
    } as Socket);
  }
  return out;
}

function makeDevices(n: number): HitDevice[] {
  const out: HitDevice[] = [];
  for (let k = 0; k < n; k++) {
    const pitch = pick([0, 10, 20, 25.4, 60]);
    out.push({
      at: { x: pick([0, 100, -300.5, 42]) + rnd() * 20, y: pick([0, -150, 800]) + rnd() * 20 },
      angle: pick([0, 90, -90, 180, 45, 33.3, 720, -15]) + (rnd() < 0.2 ? rnd() : 0),
      box: { width: pick([0, 120, 300, 900, 40]), height: pick([0, 80, 260, 600, 25]) },
      pitch,
      sockets: makeSockets(pick([0, 1, 3, 6, 10])),
    });
  }
  return out;
}

function pointNear(devices: readonly HitDevice[]): { x: number; y: number } {
  if (devices.length === 0 || rnd() < 0.3) return { x: rnd() * 800 - 300, y: rnd() * 800 - 500 };
  const d = pick(devices);
  // a point in the device's own frame (on its box, its marks, or just outside), turned into the drawing
  const q = { x: rnd() * (d.box.width + 2 * d.pitch) - d.pitch, y: -rnd() * (d.box.height + 2 * d.pitch) + d.pitch };
  const t = (d.angle * Math.PI) / 180;
  return { x: d.at.x + q.x * Math.cos(t) - q.y * Math.sin(t), y: d.at.y + q.x * Math.sin(t) + q.y * Math.cos(t) };
}

// 1. deviceHit: points over stacked and turned devices
for (let iter = 0; iter < 500; iter++) {
  const devices = makeDevices(pick([0, 1, 2, 5, 14]));
  for (let q = 0; q < 12; q++) {
    const p = pointNear(devices);
    const got = deviceHit(devices, p);
    if (got) deviceHits++;
    same(`deviceHit ${iter} q=${q}`, got, deviceHitTs(devices, p));
  }
  // the held form: the same devices held in the module, the point sent per query (and again once the list is dropped)
  const held = heldDevices(devices);
  for (let q = 0; q < 12; q++) {
    const p = pointNear(devices);
    same(`deviceHitHeld ${iter} q=${q}`, deviceHitHeld(held, devices, p), deviceHitTs(devices, p));
  }
  held.drop();
  same(`deviceHitHeld dropped ${iter}`, deviceHitHeld(held, devices, { x: 0, y: 0 }), deviceHitTs(devices, { x: 0, y: 0 }));
}

// 2. nearestSocket: candidates with near corners and tips, ties, and ones that may not take the adapter
for (let iter = 0; iter < 600; iter++) {
  const pitch = pick([0, 10, 25.4, 60, 2.5]);
  const cands: SocketCandidate[] = [];
  const count = pick([0, 1, 2, 5, 17, 60]);
  for (let k = 0; k < count; k++) {
    const tip = { x: rnd() * 120 - 20, y: rnd() * 120 - 20 };
    const near = rnd() < 0.2 && cands.length > 0 ? cands[cands.length - 1].near : { x: tip.x + (rnd() - 0.5) * pitch * 2, y: tip.y + (rnd() - 0.5) * pitch * 2 };
    cands.push({ near, tip, ok: rnd() < 0.8 });
  }
  const got = nearestSocket(pitch, cands);
  if (got >= 0) socketHits++;
  same(`nearestSocket ${iter}`, got, nearestSocketTs(pitch, cands));
}

console.log(`${compared} comparisons, ${deviceHits} device hits and ${socketHits} socket picks among them, ${failures} differences`);
const perOp = [5801, 5802, 5803].map((op) => `${op}: ${moduleAnswers.get(op) ?? 0}`).join(", ");
console.log(`module answers by op: ${perOp}`);
for (const op of [5801, 5802, 5803]) {
  if (!moduleAnswers.get(op)) {
    failures++;
    console.log(`FAIL op ${op} never answered: the module was not compared`);
  }
}

// Timing: best of 3 warm runs in Node, TypeScript (the bodies) against the module.
function timeIt(label: string, run: () => void, reps: number): void {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) run();
    best = Math.min(best, performance.now() - t0);
  }
  console.log(`${label}: ${((best / reps) * 1000).toFixed(1)} µs per call`);
}
{
  const big = makeDevices(0);
  for (let k = 0; k < 200; k++) {
    big.push({
      at: { x: (k * 137) % 9000, y: (k * 91) % 6000 },
      angle: (k * 7) % 360,
      box: { width: 300, height: 200 },
      pitch: 25.4,
      sockets: Array.from({ length: 10 }, (_, j) => ({ id: j + 1, name: "", tag: "", type: "IN", side: SIDES[j % 4], slot: j, signal: "", connector: "", terminated: false }) as Socket),
    });
  }
  const p = { x: 1500, y: 900 };
  timeIt("deviceHit 200 devices, TypeScript", () => deviceHitTs(big, p), 200);
  timeIt("deviceHit 200 devices, module", () => deviceHit(big, p), 200);
  const heldBig = heldDevices(big);
  timeIt("deviceHit 200 devices, held module (per call)", () => deviceHitHeld(heldBig, big, p), 200);
  heldBig.drop();
  const cands: SocketCandidate[] = Array.from({ length: 500 }, (_, k) => ({ near: { x: k * 3.1, y: k * 1.7 }, tip: { x: k * 3.0, y: k * 1.6 }, ok: k % 5 !== 0 }));
  timeIt("nearestSocket 500 candidates, TypeScript", () => nearestSocketTs(25.4, cands), 200);
  timeIt("nearestSocket 500 candidates, module", () => nearestSocket(25.4, cands), 200);
}

if (failures > 0) {
  console.log(`${failures} differences`);
  process.exit(1);
}
console.log("schematicHitsWasm.check: all equal");
