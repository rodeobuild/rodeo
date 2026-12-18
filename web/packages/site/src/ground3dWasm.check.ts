// Checks site.wasm (the Rust in ../rust/src/ground_shapes.rs and earcut.rs, module 5, ops 501 to 504) against the TypeScript
// it replaces, the same values to the bit: earcut's triangles (against the earcut package itself) on made-up polygons with
// holes (stars, squares, triangles, repeated and collinear corners, tiny and huge), offsetLine (shapes.ts) on polylines
// (straight, bent, reversing, repeated points, tiny and huge, several miter limits), treeSpots on polylines of every
// length, and treeParts at several radii. Every case must be answered by the module (wasm.strict does not hand it back) and
// must match. Then times the TypeScript against the module on long inputs. Run from web/:
//   npx tsx packages/site/src/ground3dWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import earcut from "earcut";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { flatPts2 } from "./siteModelShapes.ts";
import { earcutTriangles, treePartsTs, treeParts, treeSpots, treeSpotsTs } from "./ground3d.ts";
import { offsetLine, offsetLineTs } from "./shapes.ts";
import type { SiteGeom } from "./model.ts";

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

/** A made-up polygon ring around c: star-shaped, or square or triangular, with repeats and collinear corners. */
function ring(rand: () => number, kind: number, n: number, c: Pt, r: number): Pt[] {
  const out: Pt[] = [];
  if (kind === 1) return [
    { x: c.x - r, y: c.y - r },
    { x: c.x + r, y: c.y - r },
    { x: c.x + r, y: c.y + r },
    { x: c.x - r, y: c.y + r },
  ];
  if (kind === 2) return [
    { x: c.x, y: c.y + r },
    { x: c.x - r, y: c.y - r },
    { x: c.x + r, y: c.y - r },
  ];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rand() * 0.25;
    const rr = r * (0.4 + rand() * 0.9);
    out.push({ x: c.x + rr * Math.cos(a), y: c.y + rr * Math.sin(a) });
    if (kind === 3 && i % 5 === 0) out.push({ ...out[out.length - 1] });
    if (kind === 4 && i % 6 === 0) out.push({ x: out[out.length - 1].x + 1e-12, y: out[out.length - 1].y });
  }
  return out;
}

const SCALES = [1, 1e-3, 1e4];

// earcut: polygons with holes, against the earcut package
for (let c = 0; c < 60; c++) {
  const rand = prng(21000 + c);
  const kind = c % 5;
  const scale = SCALES[Math.floor(c / 5) % 3];
  const centre = { x: rand() * 50 * scale, y: rand() * 50 * scale };
  const rings: Pt[][] = [ring(rand, kind, 3 + Math.floor(rand() * 25), centre, 100 * scale)];
  const holeCount = c % 3 === 0 ? 0 : Math.floor(rand() * 3);
  for (let h = 0; h < holeCount; h++) {
    const hc = { x: centre.x + (rand() - 0.5) * 60 * scale, y: centre.y + (rand() - 0.5) * 60 * scale };
    rings.push(ring(rand, rand() < 0.5 ? 0 : 1, 3 + Math.floor(rand() * 8), hc, 8 * scale));
  }
  const flat = rings.flat().flatMap((p) => [p.x, p.y]);
  const starts: number[] = [];
  let at = rings[0].length;
  for (const h of rings.slice(1)) {
    starts.push(at);
    at += h.length;
  }
  const holes = starts.length ? starts : undefined;
  agree(`earcut ${c} (${rings.length} rings, scale ${scale})`, 501, [Float64Array.from(flat), Float64Array.from(holes ?? []), 2], () => earcutTriangles(flat, holes, 2), () => earcut(flat, holes, 2));
}

// offsetLine: polylines of every shape, against offsetLineTs
for (let c = 0; c < 60; c++) {
  const rand = prng(22000 + c);
  const n = c % 13 === 0 ? 1 : c % 17 === 0 ? 0 : 2 + Math.floor(rand() * 25);
  const scale = SCALES[c % 3];
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    if (c % 7 === 3 && i % 4 === 3) pts.push({ ...pts[pts.length - 1] });
    else if (c % 7 === 5 && i % 3 === 2) pts.push({ x: pts[pts.length - 2]?.x ?? 0, y: pts[pts.length - 2]?.y ?? 0 });
    else pts.push({ x: (rand() - 0.5) * 900 * scale, y: (rand() - 0.5) * 900 * scale });
  }
  const d = (rand() - 0.5) * 120 * scale;
  const miter = c % 4 === 0 ? 1.5 : 2;
  agree(`offsetLine ${c} (${pts.length} points, d ${d.toFixed(2)})`, 502, [flatPts2(pts), d, miter], () => offsetLine(pts, d, miter), () => offsetLineTs(pts, d, miter));
}

// treeSpots: polylines of every length, from a single point to a long way
for (let c = 0; c < 40; c++) {
  const rand = prng(23000 + c);
  const n = 1 + Math.floor(rand() * 12);
  const scale = SCALES[c % 3];
  const pts: Pt[] = [];
  let x = 0;
  for (let i = 0; i < n; i++) {
    x += rand() * 25000 * scale;
    pts.push({ x, y: (rand() - 0.5) * 9000 * scale });
    if (c % 5 === 4 && i % 2 === 1) pts.push({ ...pts[pts.length - 1] });
  }
  const geom = { kind: "polyline", points: pts } as SiteGeom;
  agree(`treeSpots ${c} (${pts.length} points)`, 503, [flatPts2(pts)], () => treeSpots(geom), () => treeSpotsTs(pts));
}

// treeParts: the trunk and crown at several radii
for (const radius of [2500, 1, 1e4, 3333.3]) {
  agree(`treeParts ${radius}`, 504, [radius], () => treeParts(radius), () => treePartsTs(radius));
}

// The timing: a polygon of 2,000 corners with a hole, a polyline of 5,000 points, and a long row of trees.
function timed(f: () => unknown, times = 5): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < times; i++) f();
  return (performance.now() - t0) / times;
}
const big = ring(prng(5), 0, 2000, { x: 0, y: 0 }, 5000);
const bigHole = ring(prng(6), 1, 40, { x: 0, y: 0 }, 300);
const bigRings = [big, bigHole];
const bigFlat = bigRings.flat().flatMap((p) => [p.x, p.y]);
const bigStarts = [big.length];
const line5k: Pt[] = Array.from({ length: 5000 }, (_, i) => ({ x: i * 7 + Math.sin(i) * 30, y: Math.cos(i / 9) * 200 }));
const tsEarcut = timed(() => earcut(bigFlat, bigStarts, 2));
const wasmEarcut = timed(() => earcutTriangles(bigFlat, bigStarts, 2));
const tsOffset = timed(() => offsetLineTs(line5k, 40));
const wasmOffset = timed(() => offsetLine(line5k, 40));
check(same(earcut(bigFlat, bigStarts, 2), earcutTriangles(bigFlat, bigStarts, 2)), "the big polygon's triangles agree");

console.log(`site ground checks: ${cases} cases, ${nonEmpty} non-empty, ${failures} failures`);
console.log(`timing (ms per call): earcut (2,040 corners with a hole) package ${tsEarcut.toFixed(3)}, module ${wasmEarcut.toFixed(3)}; offsetLine (5,000 points) TypeScript ${tsOffset.toFixed(3)}, module ${wasmOffset.toFixed(3)}`);
if (failures > 0) process.exit(1);
