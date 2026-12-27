// Checks building.wasm's ops 4101 (roomFigures) and 4102 (labelPoint, rust/src/space_figures.rs, module 41) against
// spaceFigures.ts's TypeScript bodies (roomFiguresTs, labelPointTs) to the bit, on seeded made-up rings: convex and star-shaped
// rooms, rectangles, triangles, collinear and degenerate rings (empty, one corner, two, all the same point, a zero-area sliver),
// NaN and infinite corners, -0, and label handles at the origin, inside, outside and on an edge. The TypeScript side runs with
// the module handed back (wasm.use(null)), the module side is wasm.strict, so a hand-off fails the check. Then the routed
// functions (module in use) must equal the module. Then times the TypeScript against the module on a 4-corner room and a
// 200-corner one. Run from web/:
//   npx tsx packages/building/src/spaceFiguresWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { flatRing } from "./wallPolys.ts";
import { labelPointOf, labelPointOnDrawing, labelPointTs, roomFigures, roomFiguresTs } from "./spaceFigures.ts";

let failures = 0;
let cases = 0;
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

/** The TypeScript body alone: the module handed back for the call, then taken again. */
async function tsOnly<T>(f: () => T): Promise<T> {
  await wasm.use(null);
  try {
    return f();
  } finally {
    await wasm.use(bytes);
  }
}

const pt = (x: number, y: number): Pt => ({ x, y });

/** A made-up ring: a star round a centre (convex or not), a rectangle, a sliver, or a degenerate one. */
function randomRing(r: () => number): Pt[] {
  const kind = r();
  const f = (lo: number, hi: number): number => lo + (hi - lo) * r();
  if (kind < 0.04) return [];
  if (kind < 0.07) return [pt(f(-5000, 5000), f(-5000, 5000))];
  if (kind < 0.09) return [pt(1, 2), pt(3, 4)];
  if (kind < 0.11) {
    const p = pt(f(-100, 100), f(-100, 100));
    return [p, p, p];
  }
  if (kind < 0.13) return [pt(0, 0), pt(1000, 0), pt(2000, 0), pt(3000, 0)];
  if (kind < 0.15) return [pt(-0, 0), pt(4000, -0), pt(4000, 3000), pt(0, 3000)].map((p, i) => (i === 0 ? pt(-0, -0) : p));
  if (kind < 0.17) return [pt(NaN, 0), pt(1000, 0), pt(1000, 1000)];
  if (kind < 0.18) return [pt(0, 0), pt(Infinity, 0), pt(1000, 1000)];
  if (kind < 0.3) {
    const w = f(200, 9000);
    const h = f(200, 9000);
    const x0 = f(-3000, 3000);
    const y0 = f(-3000, 3000);
    return [pt(x0, y0), pt(x0 + w, y0), pt(x0 + w, y0 + h), pt(x0, y0 + h)];
  }
  // a star: corners by angle, radii random (so the room can be concave)
  const n = 3 + Math.floor(r() * 40);
  const cx = f(-4000, 4000);
  const cy = f(-4000, 4000);
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = ((i + f(-0.3, 0.3)) / n) * Math.PI * 2;
    const rad = f(300, 6000);
    out.push(pt(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad));
  }
  return out;
}

/** Label handles: the origin, a point in the room, a point outside it, a corner, a number of 0 on one axis. */
function randomHandle(r: () => number, ring: readonly Pt[]): Pt {
  const k = r();
  if (k < 0.2) return pt(0, 0);
  if (k < 0.3) return pt(-0, 0);
  if (k < 0.35) return pt(NaN, 3);
  if (k < 0.45 && ring.length) return ring[Math.floor(r() * ring.length)];
  if (k < 0.55) return pt(0, f1(r, -20000, 20000));
  return pt(f1(r, -20000, 20000), f1(r, -20000, 20000));
}

function f1(r: () => number, lo: number, hi: number): number {
  return lo + (hi - lo) * r();
}

for (let k = 0; k < 2500; k++) {
  const r = prng(40100 + k);
  const ring = randomRing(r);
  const ts = await tsOnly(() => roomFiguresTs(ring));
  const mod = wasm.strict(4101, [flatRing(ring)]);
  cases++;
  check(same(ts, mod), `roomFigures ${k} differs: ${JSON.stringify(ring).slice(0, 200)} (ts ${JSON.stringify(ts)}, module ${JSON.stringify(mod)})`);
}

for (let k = 0; k < 2500; k++) {
  const r = prng(41100 + k);
  const ring = randomRing(r);
  const handle = randomHandle(r, ring);
  const ts = await tsOnly(() => labelPointTs(handle, ring));
  const mod = wasm.strict(4102, [Float64Array.from([handle.x, handle.y]), flatRing(ring)]);
  cases++;
  check(same(ts, mod), `labelPoint ${k} differs: handle ${JSON.stringify(handle)} ring ${JSON.stringify(ring).slice(0, 200)} (ts ${JSON.stringify(ts)}, module ${JSON.stringify(mod)})`);
}

// L and U rooms, whose centroid lies outside them: the most open spot inside, from the module and the TypeScript alike
const NOTCHED: Pt[][] = [
  [pt(0, 0), pt(6000, 0), pt(6000, 6000), pt(4000, 6000), pt(4000, 2000), pt(2000, 2000), pt(2000, 6000), pt(0, 6000)],
  [pt(0, 0), pt(6000, 0), pt(6000, 2000), pt(2000, 2000), pt(2000, 6000), pt(0, 6000)],
];
for (const [k, ring] of NOTCHED.entries()) {
  for (const handle of [pt(0, 0), pt(1000, 1000), pt(3000, 3000), pt(5000, 5000)]) {
    const ts = await tsOnly(() => labelPointTs(handle, ring));
    const mod = wasm.strict(4102, [Float64Array.from([handle.x, handle.y]), flatRing(ring)]);
    cases++;
    check(same(ts, mod), `notched room ${k} with handle ${JSON.stringify(handle)} differs (ts ${JSON.stringify(ts)}, module ${JSON.stringify(mod)})`);
  }
}

// the routed functions, with the module in use, are the module's answers
for (let k = 0; k < 300; k++) {
  const r = prng(42100 + k);
  const ring = randomRing(r);
  const handle = randomHandle(r, ring);
  cases += 2;
  check(same(roomFigures(ring), wasm.strict(4101, [flatRing(ring)])), `routed roomFigures ${k} differs from the module`);
  check(same(labelPointOf(handle, ring), wasm.strict(4102, [Float64Array.from([handle.x, handle.y]), flatRing(ring)])), `routed labelPoint ${k} differs from the module`);
}

// labelPointOnDrawing: the ring still on the drawing, each corner carried by a frame's toLocal into the fast lane's buffer;
// the same answer as labelPointTs on the carried ring, and as the module's own call on it
for (let k = 0; k < 300; k++) {
  const r = prng(43100 + k);
  const local = randomRing(r);
  const handle = randomHandle(r, local);
  const ang = r() * 6.283;
  const c = Math.cos(ang);
  const n = Math.sin(ang);
  const at = pt(f1(r, -5000, 5000), f1(r, -5000, 5000));
  // the inverse of the frame: a drawing ring whose local corners are `local`, so toLocal maps it back to them
  const world = local.map((q) => pt(at.x + c * q.x + n * q.y, at.y - n * q.x + c * q.y));
  const toLocal = (q: Pt): Pt => ({ x: (q.x - at.x) * c + (q.y - at.y) * n, y: -(q.x - at.x) * n + (q.y - at.y) * c });
  const carried = world.map(toLocal);
  cases += 3;
  check(same(labelPointOnDrawing(handle, world, toLocal), labelPointTs(handle, carried)), `labelPointOnDrawing ${k} differs from labelPointTs`);
  check(same(labelPointOnDrawing(handle, world, toLocal), wasm.strict(4102, [Float64Array.from([handle.x, handle.y]), flatRing(carried)])), `labelPointOnDrawing ${k} differs from the module`);
  check(same(labelPointOnDrawing(handle, world, toLocal), labelPointOf(handle, carried)), `labelPointOnDrawing ${k} differs from labelPointOf`);
}

// not an empty comparison: a rectangle of 4000 by 3000 has area 12e6, perimeter 14000, length 4000, width 3000
{
  const rect = [pt(0, 0), pt(4000, 0), pt(4000, 3000), pt(0, 3000)];
  const f = wasm.strict(4101, [flatRing(rect)]) as { area: number; perimeter: number; length: number; width: number };
  check(f.area === 12e6 && f.perimeter === 14000 && f.length === 4000 && f.width === 3000, `a 4000 by 3000 room measures 12e6, 14000, 4000, 3000 (${JSON.stringify(f)})`);
  const lp = wasm.strict(4102, [Float64Array.from([0, 0]), flatRing(rect)]) as Pt;
  check(lp.x === 2000 && lp.y === 1500, `a label at the origin (outside the room) sits at its centroid (${JSON.stringify(lp)})`);
  const inside = wasm.strict(4102, [Float64Array.from([1000, 500]), flatRing(rect)]) as Pt;
  check(inside.x === 1000 && inside.y === 500, `a label handle inside the room is kept (${JSON.stringify(inside)})`);
}

// timing: a 4-corner room and a 200-corner one, TypeScript then module, warm
function time(label: string, f: () => void, reps: number): number {
  for (let i = 0; i < 1000; i++) f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  const per = ((performance.now() - t0) * 1000) / reps;
  console.log(`  ${label}: ${per.toFixed(3)} µs per call`);
  return per;
}
const small = [pt(0, 0), pt(4000, 0), pt(4000, 3000), pt(0, 3000)];
const big = Array.from({ length: 200 }, (_, i) => pt(Math.cos((i / 200) * Math.PI * 2) * 5000, Math.sin((i / 200) * Math.PI * 2) * 4000));
for (const [name, ring] of [["4-corner room", small], ["200-corner room", big]] as const) {
  console.log(name);
  const tsFig = await tsOnly(() => time("roomFigures TypeScript", () => roomFiguresTs(ring), 20000));
  const modFig = time("roomFigures module", () => wasm.strict(4101, [flatRing(ring)]), 20000);
  const tsLab = await tsOnly(() => time("labelPoint TypeScript", () => labelPointTs(pt(100, 100), ring), 20000));
  const modLab = time("labelPoint module", () => wasm.strict(4102, [Float64Array.from([100, 100]), flatRing(ring)]), 20000);
  console.log(`  ratios (module / TypeScript): roomFigures ${(modFig / tsFig).toFixed(2)}, labelPoint ${(modLab / tsLab).toFixed(2)}`);
}

console.log(`${cases} inputs compared, ${failures} differences`);
if (failures) process.exit(1);
