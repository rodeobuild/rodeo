// Checks building.wasm's kit operations (rust/src/kit_ops.rs, module 35, ops 3501 to 3511) against kit.ts's TypeScript bodies:
// prism, slopedPrism (flat, sloped and zero-height corners, holes), swept (bends, duplicate points, two-point bars), turned,
// volume, boundsOf, pathLength, centroid, offsetRing, cleanRing and ringArea, on seeded made-up input: convex and star-shaped
// rings, clockwise and counter-clockwise, duplicates, collinear and degenerate rings, holes, NaN. Every answer is compared to
// the bit (Object.is on each number, arrays and objects with the same keys in order). Then times the TypeScript against the
// module on a typical sloped ring with a hole and on a swept bar. Run from web/:
//   npx tsx packages/building/src/kitWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  boundsOfTs,
  boundsOfWasm,
  centroidTs,
  centroidWasm,
  cleanRingTs,
  cleanRingWasm,
  offsetRingTs,
  offsetRingWasm,
  pathLengthTs,
  pathLengthWasm,
  prismTs,
  prismWasm,
  ringAreaTs,
  ringAreaWasm,
  slopedPrismTs,
  slopedPrismWasm,
  sweptFastWasm,
  sweptTs,
  sweptWasm,
  turnedTs,
  turnedWasm,
  volumeTs,
  volumeWasm,
  type Face,
  type P3,
} from "./kit.ts";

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

/** A made-up ring: a star-shaped polygon, or a degenerate one (a point, a line, duplicates), each way round. */
function ringOf(r: () => number, cx: number, cy: number, span: number): Pt[] {
  const k = 3 + Math.floor(r() * 10);
  const pts: Pt[] = [];
  for (let i = 0; i < k; i++) {
    const a = (i / k) * 2 * Math.PI + r() * 0.5;
    const rad = span * (0.2 + 0.8 * r());
    pts.push({ x: cx + rad * Math.cos(a), y: cy + rad * Math.sin(a) });
  }
  const roll = r();
  if (roll < 0.08) return [];
  if (roll < 0.14) return [{ x: cx, y: cy }];
  if (roll < 0.2) return pts.map(() => ({ x: cx, y: cy + 0.5 * span }));
  if (roll < 0.28) pts.splice(1, 0, { ...pts[0] });
  if (roll < 0.34) pts.push({ ...pts[pts.length - 1], x: pts[pts.length - 1].x + 0.004 });
  if (roll < 0.42) pts.reverse();
  if (roll < 0.46) pts[0] = { x: Number.NaN, y: 0 };
  return pts;
}

/** A plane of heights: a slope in x and y plus an offset, or flat, or zero at the points on one side. */
function heightFns(r: () => number): [(p: Pt) => number, (p: Pt) => number] {
  const c = (r() - 0.5) * 400;
  const [ax, ay] = [(r() - 0.5) * 0.4, (r() - 0.5) * 0.4];
  const roll = r();
  if (roll < 0.3) return [() => c, () => c + 2000];
  if (roll < 0.5) return [(p) => ax * p.x + ay * p.y + c, (p) => ax * p.x + ay * p.y + c + 1500];
  if (roll < 0.7) return [(p) => c + ax * p.x, (p) => c + ax * p.x + (p.x > 0 ? 0 : 800)];
  if (roll < 0.85) return [() => c, (p) => (p.y > 0 ? c : c + 300)];
  return [() => -c, (p) => c + 1000 + p.x * 0];
}

function faceSet(r: () => number): Face[] {
  const ring = ringOf(r, 0, 0, 500);
  return prismTs(ring.length >= 3 ? ring : [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }], -50, 200);
}

const n = (lo: number, hi: number, r: () => number): number => lo + Math.floor(r() * (hi - lo + 1));

// prism and slopedPrism: rings with holes, sloped and flat heights, zero-height corners
for (let k = 0; k < 900; k++) {
  const r = prng(31000 + k);
  const ring = ringOf(r, (r() - 0.5) * 200, (r() - 0.5) * 200, 800);
  const holes: Pt[][] = [];
  for (let h = n(0, 2, r); h > 0; h--) holes.push(ringOf(r, 0, 0, 250));
  const z0 = (r() - 0.5) * 600;
  const z1 = r() < 0.1 ? z0 : (r() - 0.5) * 900;
  const a = prismTs(ring, z0, z1, holes);
  const b = prismWasm(ring, z0, z1, holes);
  cases++;
  check(same(a, b), `prism ${k} differs (${ring.length} corners, ${holes.length} holes)`);

  const [bottom, top] = heightFns(r);
  const s1 = slopedPrismTs(ring, bottom, top, holes);
  const s2 = slopedPrismWasm(ring, bottom, top, holes);
  cases++;
  check(same(s1, s2), `slopedPrism ${k} differs (${ring.length} corners, ${holes.length} holes)`);
}

// swept: straight bars, bends, duplicate points, round and square sections
for (let k = 0; k < 500; k++) {
  const r = prng(32000 + k);
  const pts: P3[] = [];
  for (let i = n(0, 5, r); i >= 0; i--) pts.push([(r() - 0.5) * 2000, (r() - 0.5) * 2000, (r() - 0.5) * 2000]);
  if (r() < 0.2 && pts.length) pts.push([...pts[0]] as P3);
  const section: [number, number][] = r() < 0.5 ? [[-50, -100], [50, -100], [50, 100], [-50, 100]] : Array.from({ length: n(3, 8, r) }, (_, i) => [Math.cos(i) * 30, Math.sin(i) * 30] as [number, number]);
  const a = sweptTs(pts, section);
  const b = sweptWasm(pts, section);
  cases++;
  check(same(a, b), `swept ${k} differs (${pts.length} path points, ${section.length} corners)`);
  // the fast lane (strict: the module must answer) gives the same faces
  cases++;
  check(same(a, sweptFastWasm(pts, section)), `swept fast lane ${k} differs (${pts.length} path points, ${section.length} corners)`);
}

// turned, volume, boundsOf on faces from prisms
for (let k = 0; k < 500; k++) {
  const r = prng(33000 + k);
  const faces = [...faceSet(r), ...faceSet(r)];
  const deg = (r() - 0.5) * 720;
  const about: Pt = r() < 0.5 ? { x: 0, y: 0 } : { x: (r() - 0.5) * 400, y: (r() - 0.5) * 400 };
  const t1 = turnedTs(faces, deg, about);
  const t2 = turnedWasm(faces, deg, about);
  cases++;
  check(same(t1, t2), `turned ${k} differs`);
  const v1 = volumeTs(faces);
  const v2 = volumeWasm(faces);
  cases++;
  check(same(v1, v2), `volume ${k} differs: ${v1} against ${v2}`);
  const b1 = boundsOfTs(faces);
  const b2 = boundsOfWasm(faces);
  cases++;
  check(same(b1, b2), `boundsOf ${k} differs`);
}
// no faces: the box is nothing
check(same(boundsOfTs([]), boundsOfWasm([])), "boundsOf of no faces is null");
check(same(volumeTs([]), volumeWasm([])), "volume of no faces");

// pathLength, centroid, offsetRing, cleanRing, ringArea on rings and paths
for (let k = 0; k < 900; k++) {
  const r = prng(34000 + k);
  const ring = ringOf(r, (r() - 0.5) * 300, (r() - 0.5) * 300, 600);
  const closed = r() < 0.5;
  cases++;
  check(same(pathLengthTs(ring, closed), pathLengthWasm(ring, closed)), `pathLength ${k} differs (${ring.length} points, closed ${closed})`);
  cases++;
  check(same(centroidTs(ring), centroidWasm(ring)), `centroid ${k} differs (${ring.length} points)`);
  const d = r() < 0.1 ? 0 : (r() - 0.5) * 400;
  cases++;
  check(same(offsetRingTs(ring, d), offsetRingWasm(ring, d)), `offsetRing ${k} differs (${ring.length} points, d ${d})`);
  const tol = r() < 0.5 ? 0.01 : r() * 50;
  cases++;
  check(same(cleanRingTs(ring, tol), cleanRingWasm(ring, tol)), `cleanRing ${k} differs (tol ${tol})`);
  cases++;
  check(same(ringAreaTs(ring), ringAreaWasm(ring)), `ringArea ${k} differs (${ring.length} points)`);
}

// the typical pieces of the kinds: a sloped ring with a hole, and a swept bar with a bend (timed below)
const typicalRing: Pt[] = Array.from({ length: 24 }, (_, i) => {
  const a = (i / 24) * 2 * Math.PI;
  return { x: 1000 * Math.cos(a), y: 600 * Math.sin(a) };
});
const typicalHole: Pt[] = typicalRing.map((p) => ({ x: p.x * 0.4, y: p.y * 0.4 })).reverse();
const bottomT = (p: Pt): number => 0.01 * p.x;
const topT = (p: Pt): number => 0.01 * p.x + 300;
const bar: P3[] = [
  [0, 0, 0],
  [2000, 0, 0],
  [2000, 1500, 200],
];
const barSection: [number, number][] = [[-50, -100], [50, -100], [50, 100], [-50, 100]];

function time(label: string, ts: () => unknown, mod: () => unknown): void {
  const calls = 300;
  let tsBest = Infinity;
  let modBest = Infinity;
  for (let round = 0; round < 3; round++) {
    let t0 = performance.now();
    for (let c = 0; c < calls; c++) ts();
    tsBest = Math.min(tsBest, (performance.now() - t0) / calls);
    t0 = performance.now();
    for (let c = 0; c < calls; c++) mod();
    modBest = Math.min(modBest, (performance.now() - t0) / calls);
  }
  console.log(`timing ${label}: TypeScript ${tsBest.toFixed(3)} ms, module ${modBest.toFixed(3)} ms per call (best of 3 x ${calls})`);
}
time("slopedPrism, 24 corners and a hole", () => slopedPrismTs(typicalRing, bottomT, topT, [typicalHole]), () => slopedPrismWasm(typicalRing, bottomT, topT, [typicalHole]));
time("swept bar with a bend", () => sweptTs(bar, barSection), () => sweptWasm(bar, barSection));
time("swept bar with a bend, fast lane", () => sweptTs(bar, barSection), () => sweptFastWasm(bar, barSection));

console.log(`kitWasm check: ${cases} cases compared, ${failures} failures`);
process.exitCode = failures ? 1 : 0;
