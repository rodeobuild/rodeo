// Checks site.wasm's planShapes builders (the Rust in ../rust/src/plan_shapes.rs, module 17, ops 1701 to 1713) against the
// TypeScript they replace (planShapes.ts's `...Ts` bodies), the same values to the bit: made-up inputs for each builder,
// mostly valid (ordinary sizes, every enum and flag, counts at and past their limits, fractional counts, zero, negative
// and NaN sizes), made-up corner lists (rectangles, rotated, L shapes, triangles, random polygons, both orientations,
// collinear and repeated corners), and the size bounds (a bowl count past MAX_BOWLS, a seat count past MAX_SEATS). spaceOf stays TypeScript (not routed).
//
// Every routed call here goes through wasm.strict (wasm.call is swapped for it for the run), so a module that hands an
// input back or traps is a failure, not a silent TypeScript answer: the routed export is the module's own answer. Each
// result must match its TypeScript body in the same key order. Then times the TypeScript against the module on a
// typical object. Run from web/:
//   npx tsx packages/site/src/planShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import * as P from "./planShapes.ts";

let failures = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../site.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `site.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// The routed exports call wasm.call; here it is wasm.strict, so each answer is the module's own (a hand-off throws).
const loose = wasm.call;
(wasm as { call: unknown }).call = (op: number, input: unknown, options?: unknown) => {
  try {
    return wasm.strict(op, input, options as never);
  } catch (e) {
    handed++;
    throw e;
  }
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

/** A made-up size: mostly ordinary, sometimes zero, negative, tiny, large or NaN. */
function size(r: () => number, lo: number, hi: number): number {
  const q = r();
  if (q < 0.03) return 0;
  if (q < 0.05) return -(lo + r() * hi);
  if (q < 0.06) return Number.NaN;
  if (q < 0.08) return lo * 0.01;
  return lo + r() * (hi - lo);
}

/** A made-up count (a whole number, sometimes fractional, zero or past a limit). */
function count(r: () => number, max: number): number {
  const q = r();
  if (q < 0.04) return 0;
  if (q < 0.07) return max + 1 + Math.floor(r() * 3);
  if (q < 0.1) return 1 + r() * (max - 1);
  return 1 + Math.floor(r() * max);
}

function flag(r: () => number): boolean {
  return r() < 0.5;
}

/** Made-up corners: a rectangle (rotated, maybe), an L shape, a triangle, a random polygon, a degenerate or short list. */
function corners(r: () => number): Pt[] {
  const q = r();
  const cx = (r() - 0.5) * 4000;
  const cy = (r() - 0.5) * 4000;
  const rot = r() * Math.PI * 2;
  const rotate = (x: number, y: number): Pt => ({ x: cx + x * Math.cos(rot) - y * Math.sin(rot), y: cy + x * Math.sin(rot) + y * Math.cos(rot) });
  let pts: Pt[];
  if (q < 0.35) {
    const w = 500 + r() * 14000;
    const h = 500 + r() * 14000;
    pts = [rotate(-w / 2, -h / 2), rotate(w / 2, -h / 2), rotate(w / 2, h / 2), rotate(-w / 2, h / 2)];
  } else if (q < 0.5) {
    const w = 1000 + r() * 9000;
    const h = 1000 + r() * 9000;
    const a = w * (0.3 + r() * 0.4);
    const b = h * (0.3 + r() * 0.4);
    pts = [rotate(-w / 2, -h / 2), rotate(w / 2, -h / 2), rotate(w / 2, -h / 2 + b), rotate(-w / 2 + a, -h / 2 + b), rotate(-w / 2 + a, h / 2), rotate(-w / 2, h / 2)];
  } else if (q < 0.6) {
    pts = [rotate(-3000 * r(), -2000 * r()), rotate(4000 * r(), -1000 * r()), rotate(1000 * r(), 3000 * r())];
  } else if (q < 0.9) {
    const n = 4 + Math.floor(r() * 6);
    const angles = Array.from({ length: n }, () => r() * Math.PI * 2).sort((a, b) => a - b);
    pts = angles.map((a) => {
      const rad = 800 + r() * 4000;
      return { x: cx + rad * Math.cos(a), y: cy + rad * Math.sin(a) };
    });
  } else if (q < 0.95) {
    pts = [{ x: cx, y: cy }, { x: cx, y: cy }, { x: cx + 1000, y: cy }, { x: cx + 1000, y: cy + 1000 }];
  } else {
    pts = [{ x: cx, y: cy }, { x: cx + 1000, y: cy }];
  }
  return r() < 0.5 ? pts.reverse() : pts;
}

type Case = { name: string; routed: () => unknown; ts: () => unknown };
type Stats = { compared: number; nonEmpty: number };
const stats = new Map<string, Stats>();

function run(name: string, c: Case): void {
  const s = stats.get(name) ?? { compared: 0, nonEmpty: 0 };
  stats.set(name, s);
  const a = c.routed();
  const b = c.ts();
  s.compared++;
  if (a !== null && a !== undefined) s.nonEmpty++;
  check(same(a, b), `${name} (case ${s.compared})`);
  if (!same(a, b) && failures < 20) console.log(`  routed ${JSON.stringify(a)?.slice(0, 300)}\n  ts     ${JSON.stringify(b)?.slice(0, 300)}`);
}

const N = 1300;
const r = prng(20261219);

for (let i = 0; i < N; i++) {
  const length = size(r, 300, 6000);
  const width = size(r, 300, 3000);
  const ends = flag(r);
  run("rectTable", {
    name: "rectTable",
    routed: () => P.rectTable(length, width, ends),
    ts: () => P.rectTableTs(length, width, ends),
  });
}

for (let i = 0; i < N; i++) {
  const diameter = size(r, 400, 2600);
  const c = r() < 0.08 ? 2.5 : count(r, P.MAX_CHAIRS);
  run("roundTable", {
    name: "roundTable",
    routed: () => P.roundTable(diameter, c),
    ts: () => P.roundTableTs(diameter, c),
  });
}

const configs: P.DeskConfig[] = ["straight", "left", "right"];
for (let i = 0; i < N; i++) {
  const width = size(r, 600, 2400);
  const depth = size(r, 400, 900);
  const config = pick(r, configs);
  const rw = size(r, 300, 1200);
  const rd = size(r, 300, 1000);
  const withChair = flag(r);
  run("desk", {
    name: "desk",
    routed: () => P.desk(width, depth, config, rw, rd, withChair),
    ts: () => P.deskTs(width, depth, config, rw, rd, withChair),
  });
}

for (let i = 0; i < N; i++) {
  const width = size(r, 300, 2000);
  const depth = size(r, 150, 500);
  const thickness = size(r, 15, 60);
  const back = flag(r);
  run("shelving", {
    name: "shelving",
    routed: () => P.shelving(width, depth, thickness, back),
    ts: () => P.shelvingTs(width, depth, thickness, back),
  });
}

for (let i = 0; i < N; i++) {
  const length = size(r, 300, 1800);
  const rodFrom = size(r, 80, 400);
  const shelfDepth = r() < 0.4 ? null : size(r, 150, 500);
  run("clothesRod", {
    name: "clothesRod",
    routed: () => P.clothesRod(length, rodFrom, shelfDepth),
    ts: () => P.clothesRodTs(length, rodFrom, shelfDepth),
  });
}

for (let i = 0; i < N; i++) {
  const kind = pick<P.BathKind>(r, ["tub", "shower"]);
  const width = size(r, 700, 1000);
  const depth = size(r, 1200, 900);
  const side = size(r, 30, 80);
  const drainFrom = size(r, 20, 600);
  run("bath", {
    name: "bath",
    routed: () => P.bath(kind, width, depth, side, drainFrom),
    ts: () => P.bathTs(kind, width, depth, side, drainFrom),
  });
}

for (let i = 0; i < N; i++) {
  const length = size(r, 300, 1200);
  const diameter = size(r, 20, 60);
  const clearance = size(r, 40, 80);
  run("grabBar", {
    name: "grabBar",
    routed: () => P.grabBar(length, diameter, clearance),
    ts: () => P.grabBarTs(length, diameter, clearance),
  });
}

for (let i = 0; i < N; i++) {
  const width = size(r, 1000, 2000);
  const rear = size(r, 800, 2000);
  const depth = size(r, 400, 700);
  const opening = size(r, 300, 1000);
  const firebox = size(r, 200, 500);
  const flue = r() < 0.5 ? null : { diameter: size(r, 150, 300), offset: size(r, 50, 300) };
  run("fireplace", {
    name: "fireplace",
    routed: () => P.fireplace(width, rear, depth, opening, firebox, flue),
    ts: () => P.fireplaceTs(width, rear, depth, opening, firebox, flue),
  });
}

const swings: P.DoorSwing[] = ["in", "out"];
for (let i = 0; i < N; i++) {
  const o: P.StallOptions = {
    count: count(r, P.MAX_TOILET_STALLS),
    width: size(r, 900, 900),
    depth: size(r, 1400, 1200),
    thickness: size(r, 40, 80),
    left: flag(r),
    dividing: flag(r),
    right: flag(r),
    front: flag(r),
    door: r() < 0.3 ? null : { width: size(r, 500, 500), offset: size(r, 0, 300), swing: pick(r, swings) },
    fixture: flag(r),
    turningCircle: r() < 0.15,
  };
  run("toiletStalls", {
    name: "toiletStalls",
    routed: () => P.toiletStalls(o),
    ts: () => P.toiletStallsTs(o),
  });
}

const kinds: P.CabinetKind[] = ["base", "utility", "wall"];
for (let i = 0; i < N; i++) {
  const kind = pick(r, kinds);
  const length = size(r, 300, 1200);
  const depth = size(r, 300, 700);
  const counter = r() < 0.4 ? null : { overhang: size(r, 0, 60), splash: r() < 0.5 ? null : size(r, 20, 150) };
  run("cabinet", {
    name: "cabinet",
    routed: () => P.cabinet(kind, length, depth, counter),
    ts: () => P.cabinetTs(kind, length, depth, counter),
  });
}

for (let i = 0; i < N; i++) {
  const s: P.CompartmentSink = {
    length: size(r, 800, 3000),
    width: size(r, 800, 500),
    edge: size(r, 0, 40),
    splash: size(r, 0, 150),
    bowls: r() < 0.06 ? P.MAX_BOWLS + 1 + Math.floor(r() * 5) : count(r, 4),
    bowlLength: size(r, 200, 500),
    bowlWidth: size(r, 200, 250),
    bowlRadius: size(r, 0, 120),
    offsetLength: size(r, 0, 200),
    offsetWidth: size(r, 0, 100),
    between: size(r, 0, 200),
  };
  run("compartmentSink", {
    name: "compartmentSink",
    routed: () => P.compartmentSink(s),
    ts: () => P.compartmentSinkTs(s),
  });
}

const alignments: P.SeatAlignment[] = ["align", "offset"];
for (let i = 0; i < N; i++) {
  const cs = corners(r);
  const facing = (r() - 0.5) * 2 * Math.PI;
  const seatSpacing = pick(r, [450, 600, 900, 450 + r() * 1200, 0]);
  const rowSpacing = pick(r, [510, 700, 1000, 510 + r() * 1200, 0]);
  const alignment = pick(r, alignments);
  run("seatingSection", {
    name: "seatingSection",
    routed: () => P.seatingSection(cs, facing, seatSpacing, rowSpacing, alignment),
    ts: () => P.seatingSectionTs(cs, facing, seatSpacing, rowSpacing, alignment),
  });
}

for (let i = 0; i < N; i++) {
  const cs = corners(r);
  const width = size(r, 300, 900);
  const length = size(r, 300, 900);
  const angle = pick(r, [0, Math.PI / 4, -0.3, r() * Math.PI]);
  const centred = flag(r);
  run("ceilingGrid", {
    name: "ceilingGrid",
    routed: () => P.ceilingGrid(cs, width, length, angle, centred),
    ts: () => P.ceilingGridTs(cs, width, length, angle, centred),
  });
}

// the size bounds: a bowl count past MAX_BOWLS and a seat count past MAX_SEATS are refused in both bodies
run("bound bowls", {
  name: "bound bowls",
  routed: () => P.compartmentSink({ length: 3000, width: 600, edge: 20, splash: 50, bowls: P.MAX_BOWLS + 1, bowlLength: 400, bowlWidth: 300, bowlRadius: 40, offsetLength: 0, offsetWidth: 0, between: 50 }),
  ts: () => P.compartmentSinkTs({ length: 3000, width: 600, edge: 20, splash: 50, bowls: P.MAX_BOWLS + 1, bowlLength: 400, bowlWidth: 300, bowlRadius: 40, offsetLength: 0, offsetWidth: 0, between: 50 }),
});
run("bound seats", {
  name: "bound seats",
  routed: () => P.seatingSection([{ x: 0, y: 0 }, { x: 60000, y: 0 }, { x: 60000, y: 60000 }, { x: 0, y: 60000 }], 0, 450, 510, "align"),
  ts: () => P.seatingSectionTs([{ x: 0, y: 0 }, { x: 60000, y: 0 }, { x: 60000, y: 60000 }, { x: 0, y: 60000 }], 0, 450, 510, "align"),
});

let validTotal = 0;
for (const [name, s] of stats) {
  validTotal += s.compared;
  console.log(`${name}: ${s.compared} compared, ${s.nonEmpty} non-empty`);
}
check(handed === 0, `no input handed back to the TypeScript (${handed})`);
for (const [name, s] of stats) {
  if (name.startsWith("bound")) continue;
  check(s.compared >= 1000, `${name} compares at least 1000 cases`);
  check(s.nonEmpty >= 500, `${name} has at least 500 non-empty answers`);
}

// timings: a typical object, the TypeScript against the module
function time(label: string, ts: () => unknown, routed: () => unknown, reps = 2000): void {
  let t0 = performance.now();
  for (let i = 0; i < reps; i++) ts();
  const tTs = (performance.now() - t0) / reps;
  t0 = performance.now();
  for (let i = 0; i < reps; i++) routed();
  const tWasm = (performance.now() - t0) / reps;
  console.log(`time ${label}: TypeScript ${tTs.toFixed(4)} ms, module ${tWasm.toFixed(4)} ms`);
}
const seatCorners: Pt[] = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }];
const gridCorners: Pt[] = [{ x: 0, y: 0 }, { x: 12000, y: 0 }, { x: 12000, y: 8000 }, { x: 0, y: 8000 }];
time("rectTable 2400 by 1000, ends", () => P.rectTableTs(2400, 1000, true), () => P.rectTable(2400, 1000, true));
time("roundTable 1200, 6 chairs", () => P.roundTableTs(1200, 6), () => P.roundTable(1200, 6));
time("desk L 1600 by 700", () => P.deskTs(1600, 700, "left", 600, 700, true), () => P.desk(1600, 700, "left", 600, 700, true));
time("bath tub 1700 by 750", () => P.bathTs("tub", 1700, 750, 50, 300), () => P.bath("tub", 1700, 750, 50, 300));
time("toilet stalls x4", () => P.toiletStallsTs({ count: 4, width: 1200, depth: 1600, thickness: 60, left: true, dividing: true, right: true, front: true, door: { width: 800, offset: 100, swing: "out" }, fixture: true, turningCircle: false }), () => P.toiletStalls({ count: 4, width: 1200, depth: 1600, thickness: 60, left: true, dividing: true, right: true, front: true, door: { width: 800, offset: 100, swing: "out" }, fixture: true, turningCircle: false }));
time("compartment sink x3", () => P.compartmentSinkTs({ length: 2400, width: 600, edge: 20, splash: 100, bowls: 3, bowlLength: 450, bowlWidth: 380, bowlRadius: 60, offsetLength: 0, offsetWidth: 0, between: 80 }), () => P.compartmentSink({ length: 2400, width: 600, edge: 20, splash: 100, bowls: 3, bowlLength: 450, bowlWidth: 380, bowlRadius: 60, offsetLength: 0, offsetWidth: 0, between: 80 }));
time("seatingSection 6 by 4 m", () => P.seatingSectionTs(seatCorners, 0.2, 600, 1000, "offset"), () => P.seatingSection(seatCorners, 0.2, 600, 1000, "offset"), 500);
time("ceilingGrid 12 by 8 m centred", () => P.ceilingGridTs(gridCorners, 600, 600, 0.3, true), () => P.ceilingGrid(gridCorners, 600, 600, 0.3, true), 500);

(wasm as { call: unknown }).call = loose;
console.log(`planShapes checks: ${validTotal} cases, ${handed} handed back, ${failures} failures`);
if (failures > 0) process.exit(1);
console.log("all passed");
