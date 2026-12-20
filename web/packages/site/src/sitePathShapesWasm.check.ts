// Checks site.wasm (the Rust in ../rust/src/path_shapes.rs, module 4, ops 401 to 414) against sitePathShapes.ts's TypeScript
// bodies (the *Ts exports): the same values to the bit, on seeded made-up paths (straight, curved, self-crossing, repeated
// points, zero length, a single point, tiny and huge), boundary rings (squares, triangles, stars, repeated corners, tiny and
// huge), station lists, profiles and transverse profiles. Every case must be answered by the module (wasm.strict does not
// hand it back to the TypeScript) and must match. Then times the TypeScript against the module on a long path and a long
// ring. Run from web/:
//   npx tsx packages/site/src/sitePathShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { flatPts2, flatPts3 } from "./siteModelShapes.ts";
import {
  boundarySections,
  boundarySectionsTs,
  lineLength,
  lineLengthTs,
  pathGrid,
  pathGridTs,
  pathOutline,
  pathOutlineTs,
  pathwaySections,
  pathwaySectionsTs,
  profileBreaks,
  profileBreaksTs,
  profileHeight,
  profileHeightTs,
  realigned,
  realignedTs,
  riseAcross,
  riseAcrossTs,
  sectionAt,
  sectionAtTs,
  sectionSpacing,
  sectionSpacingTs,
  stationOf,
  stationOfTs,
  stationed,
  stationedTs,
  gridFaces,
  gridFacesTs,
  type CrossProfile,
  type ProfilePoint,
  type Section,
} from "./sitePathShapes.ts";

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

/** A result's size, for the count of non-empty answers. */
function size(x: unknown): number {
  if (Array.isArray(x)) return x.length;
  if (typeof x === "number") return x !== 0 ? 1 : 0;
  return x === null || x === undefined ? 0 : 1;
}

/** One case: the module answers its raw input, and the exported function (in module) equals the TypeScript body. */
function agree<T>(what: string, op: number, raw: unknown[], run: () => T, ts: () => T): T {
  cases++;
  check(answers(op, raw), `${what}: site.wasm answers (not handed back)`);
  const a = run();
  const b = ts();
  check(same(a, b), `${what}: module and TypeScript agree`);
  if (size(b) > 0) nonEmpty++;
  return b;
}

/** Sections, profiles and transverse profiles flattened as the module takes them (see path_shapes.rs). */
function flatSecs(s: readonly Section[]): Float64Array {
  const f = new Float64Array(s.length * 7);
  s.forEach((x, i) => f.set([x.at, x.c.x, x.c.y, x.left.x, x.left.y, x.right.x, x.right.y], i * 7));
  return f;
}
function flatProf(p: readonly ProfilePoint[]): Float64Array {
  const f = new Float64Array(p.length * 2);
  p.forEach((x, i) => f.set([x.at, x.z], 2 * i));
  return f;
}
function flatCross(c: readonly CrossProfile[]): Float64Array[] {
  return c.map((x) => {
    const f = new Float64Array(1 + x.points.length * 2);
    f[0] = x.at;
    x.points.forEach((p, i) => f.set([p.off, p.rise], 1 + 2 * i));
    return f;
  });
}

/** A made-up centre line of the given kind. */
function lineOf(rand: () => number, kind: number, n: number, scale: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    if (kind === 0) out.push({ x: (i / Math.max(1, n - 1)) * 1000 * scale, y: 0 });
    else if (kind === 1) {
      const a = (i / Math.max(1, n - 1)) * Math.PI;
      out.push({ x: 500 * scale * Math.cos(a), y: 500 * scale * Math.sin(a) });
    } else if (kind === 2) out.push({ x: i * 80 * scale, y: (i % 2 ? 1 : -1) * rand() * 300 * scale });
    else if (kind === 3) {
      const p = { x: rand() * 900 * scale, y: rand() * 900 * scale };
      out.push(p, { ...p });
    } else if (kind === 4) out.push({ x: 12 * scale, y: 7 * scale });
    else if (kind === 5) {
      out.push({ x: 3 * scale, y: 4 * scale });
      return out;
    } else out.push({ x: (rand() - 0.5) * 900 * scale, y: (rand() - 0.5) * 900 * scale });
  }
  return out;
}

/** A made-up ring: a star (kind 0), a square (1), a triangle (2), a star with repeated corners (3). */
function ringOf(rand: () => number, kind: number, n: number, scale: number): Pt[] {
  if (kind === 1) return [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 25 }, { x: 0, y: 25 }].map((p) => ({ x: p.x * scale, y: p.y * scale }));
  if (kind === 2) return [{ x: 0, y: 0 }, { x: 90, y: 10 }, { x: 30, y: 70 }].map((p) => ({ x: p.x * scale, y: p.y * scale }));
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rand() * 0.3;
    const r = (0.4 + rand() * 0.9) * 200 * scale;
    out.push({ x: r * Math.cos(a), y: r * Math.sin(a) });
    if (kind === 3 && i % 4 === 0) out.push({ ...out[out.length - 1] });
  }
  return out;
}

const SCALES = [1, 1e-3, 1e4];

// Paths: every kind of centre line, a few widths (zero included), with the sections, their outline and stations.
for (let c = 0; c < 84; c++) {
  const rand = prng(1000 + c);
  const kind = c % 7;
  const scale = SCALES[Math.floor(c / 7) % 3];
  const n = 2 + Math.floor(rand() * 40);
  const width = c % 5 === 0 ? 0 : 1 + rand() * 300;
  const line = lineOf(rand, kind, n, scale);
  const label = `path ${c} (kind ${kind}, ${line.length} points, scale ${scale})`;
  const sections = agree(`pathwaySections ${label}`, 401, [flatPts2(line), width], () => pathwaySections(line, width), () => pathwaySectionsTs(line, width));
  const len = sections.length ? sections[sections.length - 1].at : 0;
  agree(`lineLength ${label}`, 413, [flatPts2(line)], () => lineLength(line), () => lineLengthTs(line));
  agree(`sectionSpacing ${label}`, 414, [flatSecs(sections)], () => sectionSpacing(sections), () => sectionSpacingTs(sections));
  agree(`pathOutline ${label}`, 405, [flatSecs(sections)], () => pathOutline(sections), () => pathOutlineTs(sections));

  const stations: number[] = [];
  for (let k = 0; k < 5; k++) stations.push((rand() * 1.2 - 0.1) * len);
  const spacing = c % 4 === 0 ? 0 : rand() * 60 * scale;
  agree(`stationed ${label}`, 403, [flatSecs(sections), Float64Array.from(stations), spacing], () => stationed(sections, stations, spacing), () => stationedTs(sections, stations, spacing));
  const at = (rand() * 1.4 - 0.2) * len;
  agree(`sectionAt ${label}`, 404, [flatSecs(sections), at], () => sectionAt(sections, at), () => sectionAtTs(sections, at));

  const profile: ProfilePoint[] = [];
  let pa = 0;
  for (let k = 0; k < 2 + Math.floor(rand() * 8); k++) {
    pa += rand() < 0.2 ? 0 : rand() * len * 0.2;
    profile.push({ at: pa, z: (rand() - 0.5) * 10 });
  }
  const crosses: CrossProfile[] = [];
  for (let k = 0; k < Math.floor(rand() * 4); k++) {
    const points = [];
    for (let q = 0; q < 1 + Math.floor(rand() * 4); q++) points.push({ off: (rand() * 2 - 1) * width * 0.8, rise: (rand() - 0.5) * 3 });
    crosses.push({ name: `c${k}`, at: rand() * len, points });
  }
  const probe = (rand() * 1.2 - 0.1) * len;
  agree(`profileHeight ${label}`, 406, [flatProf(profile), probe], () => profileHeight(profile, probe), () => profileHeightTs(profile, probe));
  const u = rand() * 2 - 1;
  agree(`riseAcross ${label}`, 407, [flatSecs(sections), flatCross(crosses), probe, u], () => riseAcross(sections, crosses, probe, u), () => riseAcrossTs(sections, crosses, probe, u));
  agree(`pathGrid ${label}`, 408, [flatSecs(sections), flatProf(profile), flatCross(crosses)], () => pathGrid(sections, profile, crosses), () => pathGridTs(sections, profile, crosses));
  agree(`realigned ${label}`, 410, [flatProf(profile)], () => realigned(profile), () => realignedTs(profile));
  const gap = rand() * 40 * scale;
  agree(`profileBreaks ${label}`, 411, [flatProf(profile), gap], () => profileBreaks(profile, gap), () => profileBreaksTs(profile, gap));
  const p = { x: (rand() - 0.5) * 1200 * scale, y: (rand() - 0.5) * 1200 * scale };
  agree(`stationOf ${label}`, 412, [flatSecs(sections), Float64Array.of(p.x, p.y)], () => stationOf(sections, p), () => stationOfTs(sections, p));

  // a grid of points for the faces: the path's own grid, and a made-up one
  const grid = pathGridTs(sections, profile, crosses);
  const lift = rand() * 5;
  agree(`gridFaces ${label}`, 409, [grid.map((row) => flatPts3(row)), lift], () => gridFaces(grid, lift), () => gridFacesTs(grid, lift));
}

// Boundaries: squares, triangles, stars with repeated corners, tiny and huge rings.
for (let c = 0; c < 48; c++) {
  const rand = prng(5000 + c);
  const kind = c % 4;
  const scale = SCALES[Math.floor(c / 4) % 3];
  const ring = ringOf(rand, kind, 3 + Math.floor(rand() * 30), scale);
  const label = `ring ${c} (kind ${kind}, ${ring.length} corners, scale ${scale})`;
  agree(`boundarySections ${label}`, 402, [flatPts2(ring)], () => boundarySections(ring), () => boundarySectionsTs(ring));
}

// The timing: a long path (about 400 sections, 20 profile points, 6 transverse profiles) and a long ring (2,000 corners).
function timed(f: () => unknown, times = 10): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < times; i++) f();
  return (performance.now() - t0) / times;
}
const rand = prng(99);
const long: Pt[] = [];
for (let i = 0; i < 400; i++) long.push({ x: i * 3 + Math.sin(i / 7) * 40, y: Math.cos(i / 5) * 60 + rand() * 2 });
const longSections = pathwaySectionsTs(long, 30);
const longProfile: ProfilePoint[] = Array.from({ length: 20 }, (_, i) => ({ at: (i / 19) * longSections[longSections.length - 1].at, z: Math.sin(i) * 3 }));
const longCrosses: CrossProfile[] = Array.from({ length: 6 }, (_, k) => ({
  name: `x${k}`,
  at: (k / 5) * longSections[longSections.length - 1].at,
  points: [-12, -6, 0, 6, 12].map((off) => ({ off, rise: off * 0.1 })),
}));
const ring2000: Pt[] = [];
for (let i = 0; i < 2000; i++) {
  const a = (i / 2000) * Math.PI * 2;
  const r = 300 + 40 * Math.sin(a * 9);
  ring2000.push({ x: r * Math.cos(a), y: r * Math.sin(a) });
}
const tsGrid = timed(() => pathGridTs(longSections, longProfile, longCrosses));
const wasmGrid = timed(() => pathGrid(longSections, longProfile, longCrosses));
const tsRing = timed(() => boundarySectionsTs(ring2000), 3);
const wasmRing = timed(() => boundarySections(ring2000), 3);
check(same(pathGridTs(longSections, longProfile, longCrosses), pathGrid(longSections, longProfile, longCrosses)), "the long path's grid agrees");
check(same(boundarySectionsTs(ring2000), boundarySections(ring2000)), "the long ring's sections agree");

console.log(`site path checks: ${cases} cases, ${nonEmpty} non-empty, ${failures} failures`);
console.log(`timing (ms per call): pathGrid TypeScript ${tsGrid.toFixed(3)}, module ${wasmGrid.toFixed(3)}; boundarySections (2,000 corners) TypeScript ${tsRing.toFixed(2)}, module ${wasmRing.toFixed(2)}`);
if (failures > 0) process.exit(1);
