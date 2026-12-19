// Checks site.wasm (the Rust in ../rust/src/landmark.rs, module 6, ops 601 to 607) against the TypeScript it replaces
// (landmarkShapes.ts's *Ts bodies), the same values to the bit: canopyFaces, trunkFaces, prismFaces and bedFace on made-up
// sizes (tiny, huge, zero, negative, a canopy turned every way), signedArea, perimeter and absAreas on made-up rings (stars,
// squares, triangles, repeated and collinear corners, either way round, fewer than three corners, tiny and huge). Every case
// must be answered by the module (wasm.strict does not hand it back) and must match. A non-finite size is handed back, so
// it is checked against the TypeScript only. Then times the TypeScript against the module on long inputs. Run from web/:
//   npx tsx packages/site/src/landmarkShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { flatPts2 } from "./siteModelShapes.ts";
import {
  absAreas,
  absAreasFlat,
  absAreasFlatTs,
  absAreasTs,
  bedFace,
  bedFaceTs,
  canopyFaces,
  canopyFacesTs,
  perimeter,
  perimeterTs,
  prismFaces,
  prismFacesTs,
  signedArea,
  signedAreaTs,
  trunkFaces,
  trunkFacesTs,
} from "./landmarkShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../site.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `site.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** Whether the module answers this raw input (wasm.strict throws where it hands the input back). */
function answers(op: number, input: unknown[]): boolean {
  try {
    wasm.strict(op, input);
    return true;
  } catch {
    return false;
  }
}

function size(x: unknown): number {
  if (Array.isArray(x)) return x.length;
  return x === null || x === undefined ? 0 : 1;
}

function agree<T>(what: string, op: number, raw: unknown[], run: () => T, ts: () => T): void {
  cases++;
  check(answers(op, raw), `${what}: site.wasm answers (not handed back)`);
  const a = run();
  const b = ts();
  check(same(a, b), `${what}: module and TypeScript agree`);
  if (size(b) > 0) nonEmpty++;
}

/** Made-up ring around c: a star, a square, a triangle, or a ring with repeats and collinear corners. */
function ring(rand: () => number, kind: number, n: number, c: Pt, r: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / n;
    if (kind === 0) {
      const k = 0.5 + rand();
      out.push({ x: c.x + r * k * Math.cos(t), y: c.y + r * k * Math.sin(t) });
    } else if (kind === 1) {
      // a square, n corners by repeating its sides
      const side = Math.floor((4 * i) / n);
      const f = (4 * i) / n - side;
      const corners = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ];
      const [a, b] = [corners[side], corners[(side + 1) % 4]];
      out.push({ x: c.x + r * (a[0] + (b[0] - a[0]) * f), y: c.y + r * (a[1] + (b[1] - a[1]) * f) });
    } else if (kind === 2) {
      // a triangle with collinear corners along its sides
      const corner = Math.floor((3 * i) / n);
      const f = (3 * i) / n - corner;
      const tri = [
        [0, 1],
        [-0.87, -0.5],
        [0.87, -0.5],
      ];
      const [a, b] = [tri[corner], tri[(corner + 1) % 3]];
      out.push({ x: c.x + r * (a[0] + (b[0] - a[0]) * f), y: c.y + r * (a[1] + (b[1] - a[1]) * f) });
    } else {
      // repeats: every other corner is the one before it
      const k = i % 2 === 0 ? i : i - 1;
      const tt = (2 * Math.PI * k) / Math.max(1, n);
      out.push({ x: c.x + r * Math.cos(tt), y: c.y + r * Math.sin(tt) });
    }
  }
  return out;
}

const SIZES = [1e-9, 0.5, 1, 40, 250, 1800, 1e6, 3e9];
const TURNS = [0, Math.PI / 6, Math.PI / 2, 2.5, -1.2, 2 * Math.PI];

// Canopies: every size and turn, zero and negative sizes, a canopy with its top at its bottom, and a turned pair.
for (const rx of SIZES) {
  for (const ry of [0, 1e-9, 1, 900, 3e9]) {
    for (const turn of TURNS) {
      const at = { x: 1200.5, y: -340.25 };
      agree(`canopyFaces rx ${rx} ry ${ry} turn ${turn}`, 601, [at.x, at.y, rx, ry, turn, 0, 2600], () => canopyFaces(at, rx, ry, turn, 0, 2600), () => canopyFacesTs(at, rx, ry, turn, 0, 2600));
    }
  }
}
agree("canopyFaces top at bottom", 601, [0, 0, 5, 5, 0, 10, 10], () => canopyFaces({ x: 0, y: 0 }, 5, 5, 0, 10, 10), () => canopyFacesTs({ x: 0, y: 0 }, 5, 5, 0, 10, 10));
agree("canopyFaces negative height", 601, [0, 0, 5, 5, 0, 10, 4], () => canopyFaces({ x: 0, y: 0 }, 5, 5, 0, 10, 4), () => canopyFacesTs({ x: 0, y: 0 }, 5, 5, 0, 10, 4));
agree("canopyFaces zero rx", 601, [0, 0, 0, 5, 0, 0, 4], () => canopyFaces({ x: 0, y: 0 }, 0, 5, 0, 0, 4), () => canopyFacesTs({ x: 0, y: 0 }, 0, 5, 0, 0, 4));

// Trunks: radii from tiny to huge, zero and negative.
for (const r of [0, -3, 1e-9, 0.5, 180, 2500, 1e6, 3e9]) {
  for (const [z0, z1] of [
    [0, 2800],
    [0, 0],
    [500, 100],
  ]) {
    const at = { x: -7.5, y: 12.25 };
    agree(`trunkFaces r ${r} z ${z0}..${z1}`, 602, [at.x, at.y, r, z0, z1], () => trunkFaces(at, r, z0, z1), () => trunkFacesTs(at, r, z0, z1));
  }
}

// Slabs, beds, areas and perimeters on made-up rings.
const shapes: Pt[][] = [];
const rand = prng(11);
for (let kind = 0; kind < 4; kind++) {
  for (const n of [0, 1, 2, 3, 4, 5, 8, 17, 64, 301]) {
    for (const r of [1e-9, 1, 4000, 2e9]) {
      shapes.push(ring(rand, kind, n, { x: 0, y: 0 }, r));
      shapes.push(ring(rand, kind, n, { x: -900, y: 300.5 }, r).reverse());
    }
  }
}
// a few hand-made rings: the square, its reverse, a degenerate line, a repeated corner
shapes.push([
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
]);
shapes.push([
  { x: 0, y: 0 },
  { x: 0, y: 100 },
  { x: 100, y: 100 },
  { x: 100, y: 0 },
]);
shapes.push([
  { x: 0, y: 0 },
  { x: 50, y: 0 },
  { x: 100, y: 0 },
]);
shapes.push([
  { x: 0, y: 0 },
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
]);

for (const [i, s] of shapes.entries()) {
  const raw = flatPts2(s);
  for (const [z0, z1] of [
    [0, 2600],
    [0, 0],
    [700, 40],
  ]) {
    agree(`prismFaces shape ${i} z ${z0}..${z1}`, 603, [raw, z0, z1], () => prismFaces(s, z0, z1), () => prismFacesTs(s, z0, z1));
  }
  agree(`bedFace shape ${i}`, 604, [raw, 120.5], () => bedFace(s, 120.5), () => bedFaceTs(s, 120.5));
  agree(`signedArea shape ${i}`, 605, [raw], () => signedArea(s), () => signedAreaTs(s));
  agree(`perimeter shape ${i}`, 606, [raw], () => perimeter(s), () => perimeterTs(s));
}

// absAreas: several rings in one call, with empty rings among them.
const batch = [shapes[3], [], shapes[40], shapes[41], shapes[shapes.length - 1], shapes[0]];
agree("absAreas batch", 607, [flatPts2(batch.flat()), batch.map((r) => r.length)], () => absAreas(batch), () => absAreasTs(batch));
agree("absAreas none", 607, [new Float64Array(0), []], () => absAreas([]), () => absAreasTs([]));
// absAreasFlat (the room, op 608): the batch as flat pairs agrees with absAreas and with its TypeScript; no rings; a non-finite point is handed back
const flatBatch = batch.map((r) => flatPts2(r));
check(same(absAreasFlat(flatBatch), absAreasFlatTs(flatBatch)), "absAreasFlat batch agrees with TypeScript");
check(same(absAreasFlat(flatBatch), absAreas(batch)), "absAreasFlat batch agrees with absAreas");
check(same(absAreasFlat([]), []), "absAreasFlat no rings");
check(same(absAreasFlat([Float64Array.of(0, 0, NaN, 1, 2, 2)]), absAreasFlatTs([Float64Array.of(0, 0, NaN, 1, 2, 2)])), "absAreasFlat with a non-finite point agrees with TypeScript");

// A non-finite size is handed back to the TypeScript: checked against it only.
{
  cases++;
  const at = { x: 0, y: 0 };
  const a = canopyFaces(at, Number.NaN, 5, 0, 0, 10);
  check(same(a, canopyFacesTs(at, Number.NaN, 5, 0, 0, 10)), "canopyFaces NaN is the TypeScript's");
  const b = prismFaces([{ x: 0, y: 0 }, { x: Infinity, y: 0 }, { x: 0, y: 1 }], 0, 10);
  check(same(b, prismFacesTs([{ x: 0, y: 0 }, { x: Infinity, y: 0 }, { x: 0, y: 1 }], 0, 10)), "prismFaces Infinity is the TypeScript's");
}

// The timing: a canopy of the default steps, a slab over 2,000 corners, areas of 300 rings of 40 corners.
function timed(f: () => unknown, times = 5): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < times; i++) f();
  return (performance.now() - t0) / times;
}
const bigRing = ring(prng(5), 0, 2000, { x: 0, y: 0 }, 5000);
const manyRings = Array.from({ length: 300 }, (_, i) => ring(prng(100 + i), 0, 40, { x: i * 10, y: 0 }, 300));
const tsCanopy = timed(() => canopyFacesTs({ x: 0, y: 0 }, 2000, 1500, 0.3, 0, 3000), 200);
const wasmCanopy = timed(() => canopyFaces({ x: 0, y: 0 }, 2000, 1500, 0.3, 0, 3000), 200);
const tsPrism = timed(() => prismFacesTs(bigRing, 0, 3000));
const wasmPrism = timed(() => prismFaces(bigRing, 0, 3000));
const tsAreas = timed(() => absAreasTs(manyRings));
const wasmAreas = timed(() => absAreas(manyRings));
check(same(prismFaces(bigRing, 0, 3000), prismFacesTs(bigRing, 0, 3000)), "the big slab's faces agree");
check(same(absAreas(manyRings), absAreasTs(manyRings)), "the many rings' areas agree");

// Held rings (ops 609 to 611): each outline's flat ring is kept in the module under its key. Checked against absAreasFlatTs
// on made-up outlines: the first call (held and summed), a warm call (keys only), a forced renew (a fresh module, the keys
// gone: answered -1, held again), and outlines collected (their copies dropped; run with --expose-gc).
const heldOutlines = (n: number, corners: number, seed: number): Float64Array[] =>
  Array.from({ length: n }, (_, k) => {
    const f = new Float64Array(corners * 2);
    for (let i = 0; i < corners; i++) {
      const t = (2 * Math.PI * i) / corners;
      f[2 * i] = (k * 3 + seed) + (50 + k) * Math.cos(t);
      f[2 * i + 1] = (50 + k) * Math.sin(t) * (1 + i % 3 / 10);
    }
    return f;
  });
const gcNow = (globalThis as { gc?: () => void }).gc;
check(typeof gcNow === "function", "held: run with --expose-gc (node --expose-gc)");
const heldBase = wasm.held();
const outlines = heldOutlines(300, 40, 3);
const wantHeld = absAreasFlatTs(outlines);
check(same(absAreasFlat(outlines), wantHeld), "held: 300 rings of 40 agree with TypeScript (first call)");
check(wasm.held() === heldBase + 300, `held: the 300 rings are held (${wasm.held()}, base ${heldBase})`);
check(same(absAreasFlat(outlines), wantHeld), "held: a warm call agrees");
check(wasm.held() === heldBase + 300, `held: a warm call holds nothing new (${wasm.held()})`);
const tenRings = outlines.slice(0, 10);
check(same(absAreasFlat(tenRings), absAreasFlatTs(tenRings)), "held: 10 rings agree with TypeScript");
// a forced renew: a fresh module, every key gone; the rings are held again and answered in the same call
await wasm.use(null);
await wasm.use(bytes);
check(wasm.held() === 0, `held: a fresh module holds nothing (${wasm.held()})`);
check(same(absAreasFlat(outlines), wantHeld), "held: after a renew the rings agree with TypeScript");
check(wasm.held() === 300, `held: after a renew the rings are held again (${wasm.held()})`);
// outlines collected: each flat's copy goes with it (the registry drops its key)
const beforeCollect = wasm.held();
const collect = (): void => {
  for (let r = 0; r < 4; r++) absAreasFlat(heldOutlines(50, 12, 20 + r));
};
collect();
check(wasm.held() === beforeCollect + 200, `held: 200 short-lived rings held (${wasm.held()}, before ${beforeCollect})`);
for (let t = 0; t < 100 && wasm.held() !== beforeCollect; t++) {
  gcNow?.();
  await new Promise<void>((done) => setTimeout(done, 0));
}
check(wasm.held() === beforeCollect, `held: the collected outlines' copies are dropped (${wasm.held()}, before ${beforeCollect})`);
check(same(absAreasFlat(outlines), wantHeld), "held: the live outlines still agree after the collection");

console.log(`site landmark shape checks: ${cases} cases, ${nonEmpty} non-empty, ${failures} failures`);
console.log(`timing (ms per call): canopyFaces (16 by 8 steps) TypeScript ${tsCanopy.toFixed(3)}, module ${wasmCanopy.toFixed(3)}; prismFaces (2,000 corners) TypeScript ${tsPrism.toFixed(3)}, module ${wasmPrism.toFixed(3)}; absAreas (300 rings of 40 corners) TypeScript ${tsAreas.toFixed(3)}, module ${wasmAreas.toFixed(3)}`);
if (failures > 0) process.exit(1);
