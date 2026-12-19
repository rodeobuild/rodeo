// Checks geom.wasm's solids (../rust/src/solids3d.rs, module 10: ops 1001 to 1013 and 1040 to 1043) against solids3d.ts's
// *Ts bodies: the same values to the bit on seeded made-up inputs. Profiles are convex, concave, with holes, collinear
// and with repeated points; paths straight, curved, closed, a single point and empty; sections square, triangular,
// concave and zero-sized; solids are the TypeScript's own. Each case records a throw as well as a value: a case the
// TypeScript throws on must throw in the module too (a hand-off, read with wasm.strict), and a case it answers must be
// answered by the module. The routed exports are compared with the TypeScript too. Then times the TypeScript against the
// module on realistic inputs (a warm call, best of five). Run from web/:
//   npx tsx packages/geom/src/solids3dWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import * as S from "./solids3d.ts";

type P3 = readonly [number, number, number];

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handOffs = 0;
const perOp = new Map<string, { cases: number; nonEmpty: number }>();
function fail(what: string): void {
  console.log(`FAIL ${what}`);
  failures++;
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
if (!wasm.inUse()) fail(`geom.wasm starts (${bytes.length} bytes)`);

function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ---- made-up inputs --------------------------------------------------------

/** a star-shaped ring round (cx, cy) with radii between rMin and rMax (concave when they differ); sometimes reversed */
function star(rnd: () => number, cx: number, cy: number, n: number, rMin: number, rMax: number): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const r = rMin + (rMax - rMin) * rnd();
    const t = (i * 2 * Math.PI) / n + rnd() * 0.2;
    pts.push({ x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) });
  }
  return rnd() < 0.5 ? pts.reverse() : pts;
}

/** a ring with a point repeated and one on a straight line through two others */
function messy(rnd: () => number, cx: number, cy: number): Pt[] {
  const a = { x: cx, y: cy };
  const b = { x: cx + 4, y: cy };
  const mid = { x: cx + 2, y: cy };
  const c = { x: cx + 4, y: cy + 3 };
  const d = { x: cx, y: cy + 3 };
  const pts = [a, mid, b, { ...b }, c, d];
  return rnd() < 0.5 ? pts.reverse() : pts;
}

/** a regular convex plan round the origin (corners on the turn of the drawing's 3D turn) */
function plan(rnd: () => number): Pt[] {
  const n = 3 + Math.floor(rnd() * 6);
  const r = 1 + rnd() * 5;
  return Array.from({ length: n }, (_, i) => ({ x: r * Math.cos((i * 2 * Math.PI) / n), y: r * Math.sin((i * 2 * Math.PI) / n) }));
}

function outlineSet(rnd: () => number): Pt[][] {
  const outer = star(rnd, 0, 0, 3 + Math.floor(rnd() * 9), 2, rnd() < 0.5 ? 2 : 5);
  if (rnd() < 0.5) return [outer];
  const hole = star(rnd, 0, 0, 3 + Math.floor(rnd() * 5), 0.2, 0.9);
  return [outer, hole];
}

/** a path of n points: straight, curved (a helix), closed (a circle) or a random walk */
function path(rnd: () => number, kind: number, n: number): P3[] {
  const out: P3[] = [];
  for (let i = 0; i < n; i++) {
    if (kind === 0) out.push([i, 0, 0]);
    else if (kind === 1) out.push([Math.cos(i * 0.4) * 3, Math.sin(i * 0.4) * 3, i * 0.2]);
    else if (kind === 2) out.push([Math.cos((i * 2 * Math.PI) / n) * 2, Math.sin((i * 2 * Math.PI) / n) * 2, 0]);
    else out.push(i === 0 ? [0, 0, 0] : [out[i - 1]![0] + rnd() - 0.5, out[i - 1]![1] + rnd() - 0.5, out[i - 1]![2] + rnd() - 0.5]);
  }
  return out;
}

function section(rnd: () => number): Pt[] {
  const kind = Math.floor(rnd() * 4);
  if (kind === 0) return [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
  if (kind === 1) return [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 2 }];
  if (kind === 2) return star(rnd, 0.5, 0.5, 4 + Math.floor(rnd() * 8), 0.1, 0.6);
  return [{ x: 0, y: 0 }, { x: 0, y: 0 }];
}

// ---- comparisons -----------------------------------------------------------

type Got = { err: false; v: unknown } | { err: true };
function attempt(f: () => unknown): Got {
  try {
    return { err: false, v: f() };
  } catch {
    return { err: true };
  }
}

/** points as one flat list in a fixed form, each entry checked to have keys x then y */
function flatPts(pts: readonly Pt[]): number[][] {
  const keys = pts.map((p) => Object.keys(p).join(","));
  if (keys.some((k) => k !== "x,y")) return [[Number.NaN]];
  return [pts.flatMap((p) => [p.x, p.y])];
}

/** a solid's faces, each as a number list */
function faces(s: readonly ArrayLike<number>[]): number[][] {
  return s.map((f) => Array.from(f));
}

function same(a: number[][], b: number[][]): boolean {
  if (a.length !== b.length) return false;
  return a.every((row, i) => row.length === b[i]!.length && row.every((x, j) => Object.is(x, b[i]![j])));
}

function record(op: string, ok: boolean, what: string): void {
  cases++;
  const rec = perOp.get(op) ?? { cases: 0, nonEmpty: 0 };
  rec.cases++;
  perOp.set(op, rec);
  if (!ok) fail(what);
}

/**
 * One case: the TypeScript body (`ts`), the routed export (`routed`) and the module read with wasm.strict (`raw`),
 * normalised by `norm`. A TypeScript throw must be a throw in the module (its hand-off); a value must be the same.
 */
function compare(
  op: string,
  label: string,
  ts: () => unknown,
  routed: () => unknown,
  raw: () => unknown,
  norm: (v: unknown, fromModule: boolean) => number[][],
): void {
  const t = attempt(ts);
  const r = attempt(routed);
  const m = attempt(raw);
  if (t.err) {
    handOffs++;
    record(op, r.err && m.err, `${op} ${label}: TypeScript throws, the module and the routed export must too`);
    return;
  }
  if (m.err) {
    handOffs++;
    record(op, false, `${op} ${label}: the module handed off an answered input`);
    return;
  }
  const want = norm(t.v, false);
  const got = norm(m.v, true);
  const ok = !r.err && same(want, got) && same(want, norm(r.v, false));
  if (want.some((row) => row.length > 0)) {
    const rec = perOp.get(op) ?? { cases: 0, nonEmpty: 0 };
    rec.nonEmpty++;
    perOp.set(op, rec);
    nonEmpty++;
  }
  record(op, ok, `${op} ${label}: the module's answer differs from the TypeScript`);
}

const asPts = (v: unknown): number[][] => flatPts(v as Pt[]);
const asRawPts = (v: unknown): number[][] => [Array.from(v as ArrayLike<number>)];
const asSolid = (v: unknown): number[][] => faces(v as ArrayLike<number>[]);
const ptsNorm = (v: unknown, raw: boolean): number[][] => (raw ? asRawPts(v) : asPts(v));
const solidNorm = (v: unknown, raw: boolean): number[][] => (raw ? asSolid(v) : asSolid(v));

// the input encodings the routed exports send (solids3d.ts's xyFlat, xyzFlat, countsOf, solidFlat and solidLengths)
const xyFlat = (pts: readonly Pt[]): Float64Array => Float64Array.from(pts.flatMap((p) => [p.x, p.y]));
const xyzFlat = (pts: readonly (readonly number[])[]): Float64Array => Float64Array.from(pts.flat());
const countsOf = (rings: readonly (readonly unknown[])[]): Float64Array => Float64Array.from(rings.map((r) => r.length));
const solidFlat = (s: number[][]): Float64Array => Float64Array.from(s.flat());
const solidLengths = (s: number[][]): Float64Array => Float64Array.from(s.map((f) => f.length));

// ---- the cases -------------------------------------------------------------

const rnd = prng(20261219);
const N = 120;

for (let k = 0; k < N; k++) {
  const outline = k % 3 === 0 ? messy(rnd, rnd() * 4 - 2, rnd()) : star(rnd, rnd() * 4 - 2, rnd() * 4 - 2, 3 + (k % 11), 0.5, 3);
  const axis = k % 2 === 0 ? "x" : "y";
  compare("axisProfile", `${k}`, () => S.axisProfileTs(outline, axis), () => S.axisProfile(outline, axis),
    () => wasm.strict(1001, [xyFlat(outline), axis === "x" ? 1 : 0]), ptsNorm);
  compare("sectionProfile", `${k}`, () => S.sectionProfileTs(outline), () => S.sectionProfile(outline),
    () => wasm.strict(1002, [xyFlat(outline)]), ptsNorm);
  const side = (p: Pt): number => p.x * (0.3 + rnd()) - p.y * 0.7 + (k % 4) - 1;
  const sides = outline.map((p) => side(p));
  const sideFn = (p: Pt): number => sides[outline.indexOf(p)] ?? 0;
  compare("clipOutline", `${k}`, () => S.clipOutlineTs(outline, sideFn), () => S.clipOutline(outline, sideFn),
    () => wasm.strict(1003, [xyFlat(outline), Float64Array.from(sides)]), ptsNorm);
  const profile = k % 5 === 0 ? [] : outline.map((p) => ({ x: Math.abs(p.x), y: p.y }));
  const pl = k % 2 === 0 ? plan(rnd) : undefined;
  compare("lathe", `${k}`, () => S.latheTs(profile, pl), () => S.lathe(profile, pl),
    () => wasm.strict(1004, [xyFlat(profile), xyFlat(pl ?? []), pl ? 1 : 0]), solidNorm);
  const bore = rnd() * 2;
  compare("bored", `${k}`, () => S.boredTs(profile, bore), () => S.bored(profile, bore),
    () => wasm.strict(1005, [xyFlat(profile), bore]), ptsNorm);
  const center = { x: rnd() * 4 - 2, y: rnd() * 4 - 2 };
  const radius = rnd() * 5;
  const cs = 1 + (k % 20);
  compare("circleOutline", `${k}`, () => S.circleOutlineTs(center, radius, cs), () => S.circleOutline(center, radius, cs),
    () => wasm.strict(1006, [center.x, center.y, radius, cs]), ptsNorm);
  const ns = 3 + (k % 7);
  const flats = 1 + rnd() * 10;
  const y0 = rnd() * 2 - 1;
  const y1 = y0 + rnd() * 6;
  const cl = k % 2 === 0;
  const ch = k % 3 === 0;
  compare("polygonBody", `${k}`, () => S.polygonBodyTs(ns, flats, y0, y1, cl, ch), () => S.polygonBody(ns, flats, y0, y1, cl, ch),
    () => wasm.strict(1007, [ns, flats, y0, y1, cl ? 1 : 0, ch ? 1 : 0]), solidNorm);
  const rings = outlineSet(rnd);
  compare("turnedSection", `${k}`, () => S.turnedSectionTs(rings), () => S.turnedSection(rings),
    () => wasm.strict(1008, [countsOf(rings), xyFlat(rings.flat())]), solidNorm);
  const z0 = rnd() * 2 - 1;
  const z1 = z0 + rnd() * 3;
  compare("prism", `${k}`, () => S.prismTs(rings, z0, z1), () => S.prism(rings, z0, z1),
    () => wasm.strict(1009, [z0, z1, countsOf(rings), xyFlat(rings.flat())]), solidNorm);
  const kind = k % 4;
  const pth = path(rnd, kind, 2 + (k % 9));
  const sec = section(rnd);
  const closed = k % 3 === 1;
  const up: P3 | undefined = k % 5 === 2 ? [0, 0, 1] : k % 5 === 3 ? [1, 0, 0.5] : undefined;
  compare("sweep", `${k}`, () => S.sweepTs(pth, sec, closed, up), () => S.sweep(pth, sec, closed, up),
    () => wasm.strict(1010, [xyzFlat(pth), xyFlat(sec), closed ? 1 : 0, up ? 1 : 0, up ? Float64Array.from(up) : new Float64Array(0)]),
    solidNorm);
  const lr = Array.from({ length: 2 + (k % 4) }, (_, i) => pth.map(([x, y, z]) => [x * (1 + i * 0.1), y, z + i] as const));
  compare("loft", `${k}`, () => S.loftTs(lr), () => S.loft(lr),
    () => wasm.strict(1011, [countsOf(lr), xyzFlat(lr.flat())]), solidNorm);
  const tr = 0.3 + rnd() * 2;
  const tcl = k % 2 === 1;
  const tsides = 3 + (k % 10);
  compare("tube", `${k}`, () => S.tubeTs(pth, tr, tcl, tsides), () => S.tube(pth, tr, tcl, tsides),
    () => wasm.strict(1012, [xyzFlat(pth), tr, tcl ? 1 : 0, tsides]), solidNorm);
  const lead = rnd() * 4 - 2;
  const turns = k % 6 === 0 ? 0 : rnd() * 3;
  compare("helical", `${k}`, () => S.helicalTs(sec, lead, turns), () => S.helical(sec, lead, turns),
    () => wasm.strict(1013, [xyFlat(sec), lead, turns]), solidNorm);
  const base = S.polygonBodyTs(ns, flats, y0, y1, cl, ch);
  const at = { x: rnd() * 3 - 1, y: rnd() * 3 - 1 };
  const ang = rnd() * 7 - 3;
  compare("placedSolid", `${k}`, () => S.placedSolidTs(base, at, ang), () => S.placedSolid(base, at, ang),
    () => wasm.strict(1040, [solidFlat(base), solidLengths(base), at.x, at.y, ang]), solidNorm);
  compare("lying", `${k}`, () => S.lyingTs(base), () => S.lying(base),
    () => wasm.strict(1041, [solidFlat(base), solidLengths(base)]), solidNorm);
  compare("onEdge", `${k}`, () => S.onEdgeTs(base), () => S.onEdge(base),
    () => wasm.strict(1042, [solidFlat(base), solidLengths(base)]), solidNorm);
  compare("onLayer", `${k}`, () => S.onLayerTs(base), () => S.onLayer(base),
    () => wasm.strict(1043, [solidFlat(base), solidLengths(base)]), solidNorm);
}

// the cases the TypeScript throws on: an empty path, a zero turns helix with no faces, empty loft rings
compare("sweep", "empty path", () => S.sweepTs([], [{ x: 0, y: 0 }]), () => S.sweep([], [{ x: 0, y: 0 }]),
  () => wasm.strict(1010, [new Float64Array(0), xyFlat([{ x: 0, y: 0 }]), 0, 0, new Float64Array(0)]), solidNorm);
compare("loft", "no rings", () => S.loftTs([]), () => S.loft([]), () => wasm.strict(1011, [new Float64Array(0), new Float64Array(0)]), solidNorm);
compare("loft", "unequal rings", () => S.loftTs([[[0, 0, 0]], [[0, 0, 0], [1, 0, 0]]]), () => S.loft([[[0, 0, 0]], [[0, 0, 0], [1, 0, 0]]]),
  () => wasm.strict(1011, [Float64Array.from([1, 2]), Float64Array.from([0, 0, 0, 0, 0, 0, 1, 0, 0])]), solidNorm);
compare("loft", "short ring after a long one", () => S.loftTs([[[0, 0, 0], [1, 0, 0]], [[0, 0, 0]]]), () => S.loft([[[0, 0, 0], [1, 0, 0]], [[0, 0, 0]]]),
  () => wasm.strict(1011, [Float64Array.from([2, 1]), Float64Array.from([0, 0, 0, 1, 0, 0, 0, 0, 0])]), solidNorm);

// ---- timings ---------------------------------------------------------------

function best(f: () => unknown): number {
  f();
  let b = Infinity;
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    f();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
}

const bigPath = path(prng(7), 1, 2000);
const bigSection = star(prng(9), 0, 0, 24, 0.5, 1);
const bigOutline = star(prng(11), 0, 0, 2000, 3, 5);
const bigPlan = plan(prng(13));
const bigRings = Array.from({ length: 100 }, (_, i) => bigPath.slice(0, 64).map(([x, y, z]) => [x, y, z + i] as const));
const big = S.sweepTs(bigPath, bigSection, false);
const timings: [string, () => unknown, () => unknown][] = [
  ["sweep 2,000 points x 24 sides", () => S.sweepTs(bigPath, bigSection, false), () => S.sweep(bigPath, bigSection, false)],
  ["lathe 2,000 points, 6-sided plan", () => S.latheTs(bigOutline, bigPlan), () => S.lathe(bigOutline, bigPlan)],
  ["prism 2,000-point outline", () => S.prismTs([bigOutline], 0, 2), () => S.prism([bigOutline], 0, 2)],
  ["loft 100 rings of 64", () => S.loftTs(bigRings), () => S.loft(bigRings)],
  ["placedSolid on a 2,000 x 24 sweep", () => S.placedSolidTs(big, { x: 1, y: 2 }, 0.5), () => S.placedSolid(big, { x: 1, y: 2 }, 0.5)],
  ["onLayer on the same solid", () => S.onLayerTs(big), () => S.onLayer(big)],
];
const timed: string[] = [];
for (const [label, ts, routed] of timings) {
  const tsMs = best(ts);
  const modMs = best(routed);
  timed.push(`${label}: TS ${tsMs.toFixed(3)} ms, module ${modMs.toFixed(3)} ms`);
}

// ---- report ----------------------------------------------------------------

for (const [op, rec] of perOp) console.log(`${op}: ${rec.cases} cases, ${rec.nonEmpty} non-empty`);
console.log(`solids3dWasm: ${cases} cases, ${nonEmpty} non-empty, ${handOffs} throws (TypeScript and module both throw), ${failures} failures`);
for (const line of timed) console.log(line);
if (failures > 0) process.exit(1);
