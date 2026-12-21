// Checks geom.wasm's camera paths (../rust/src/anim_path.rs, module 23, ops 2301 to 2313) against the TypeScript bodies
// (the <name>Ts functions in animationPath.ts): the same values to the bit, object keys in the same order, on seeded made-up
// paths: one to twelve points (coincident points, zero-length spans, closed loops), keys none, one, two, and many (at the
// ends, in between, coincident, speeds from −99 to 100 and beyond, angles across the range), times from 0 to 1 and beyond and
// NaN, orbits and walkthroughs of every sweep, corner list and model, route clearances and boxes. Each module operation is
// run with wasm.strict, which throws unless the module ran, so nothing passes on the TypeScript's own answer. Then times the
// TypeScript against the module on a 300-point path with 40 keyframes: cameraAt over 10,000 times (one call each, and
// cameraAtMany in one call).
// Run from web/:
//   npx tsx packages/geom/src/animationPathWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import {
  along,
  alongTs,
  arc,
  arcTs,
  cameraAt,
  cameraAtInput,
  cameraAtMany,
  cameraAtManyTs,
  cameraAtTs,
  keyAt,
  keyAtTs,
  locate,
  locateTs,
  orbitPath,
  orbitPathTs,
  pathArgs,
  pointAt,
  pointAtTs,
  routeTooClose,
  routeTooCloseTs,
  runsThrough,
  runsThroughTs,
  spanDistance,
  spanDistanceTs,
  spanTime,
  spanTimeTs,
  walkPath,
  walkPathTs,
  type CameraPath,
  type Keyframe,
  type PathType,
  type V3,
} from "./animationPath.ts";

let failures = 0;
let cases = 0;
function check(ok: boolean, what: string): void {
  cases++;
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** The same value to the bit: Object.is for numbers (so -0 and NaN too), keys in the same order, the same nulls. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    const x = a as unknown as ArrayLike<number>;
    const y = b as unknown as ArrayLike<number>;
    if (a.constructor !== b.constructor || x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) return false;
    return true;
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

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
const rand = prng(20261220 + 2100);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rand();
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
const int = (lo: number, hi: number): number => lo + Math.floor(rand() * (hi - lo + 1));

function pointOf(): V3 {
  return { x: between(-5000, 5000), y: between(-5000, 5000), z: between(0, 3000) };
}

/** A made-up path: points (some coincident, one closed loop now and then), keys none to many, speeds and angles out of range too. */
function pathOf(): CameraPath {
  const n = pick([1, 2, 2, 3, 5, 8, 12]);
  const points: V3[] = [];
  for (let i = 0; i < n; i++) points.push(rand() < 0.12 && i > 0 ? points[i - 1] : pointOf());
  if (n >= 3 && rand() < 0.2) points[n - 1] = { ...points[0] };
  const type: PathType = pick(["fly", "walk", "orbit"]);
  const nk = pick([0, 1, 2, 2, 3, 6]);
  const keys: Keyframe[] = [];
  const ats = new Set<number>();
  const spots = [0, n - 1];
  for (let i = 0; i < nk && n >= 1; i++) spots.push(int(0, n - 1));
  const sorted = [...new Set(spots)].sort((a, b) => a - b);
  for (const at of sorted.slice(0, Math.max(nk, 2))) {
    if (ats.has(at)) continue;
    ats.add(at);
    keys.push({
      at,
      target: rand() < 0.5 ? null : pointOf(),
      angle: rand() < 0.1 ? pick([-20, 0, 300]) : between(12, 130),
      speed: rand() < 0.2 ? pick([-99, -50, 0, 100, -150, 250]) : between(-99, 100),
    });
  }
  if (rand() < 0.05 && keys.length) keys[0] = { ...keys[0], speed: NaN };
  return { type, points, keys };
}

/** A path with at least two keys, each at a whole vertex: the module's case (a shorter one is the TypeScript's). */
function routedPath(): CameraPath {
  // a path of one point has one key at most, so it gets a second point (else the loop would never end)
  let p = pathOf();
  while (p.keys.length < 2) {
    p = pathOf();
    if (p.points.length < 2) p = { ...p, points: [...p.points, pointOf()] };
  }
  return p;
}

const TIMES = [0, 1, 0.5, -0.2, 1.3, NaN, 0.25, 0.333, 0.999999];
const timeOf = (): number => (rand() < 0.2 ? pick(TIMES) : between(-0.1, 1.1));

// the module's answers against the TypeScript, per operation
for (let n = 0; n < 500; n++) {
  const p = routedPath();
  const pts = p.points;
  const s = alongTs(pts);
  // 2301 along
  check(same(along(pts), alongTs(pts)) && same(Array.from(wasm.strict(2301, [Float64Array.from(pts.flatMap((q) => [q.x, q.y, q.z]))]) as Float64Array), s), `along #${n}`);
  // 2302 pointAt
  const d = between(-500, 40000);
  check(same(pointAt(pts, s, d), pointAtTs(pts, s, d)), `pointAt #${n} d ${d.toFixed(1)} n ${pts.length}`);
  // 2303 locate
  const t = timeOf();
  const lo = locate(p, t);
  const lt = locateTs(p, t);
  check(same([lo.d, lo.k, lo.w], [lt.d, lt.k, lt.w]) && same(lo.s, lt.s), `locate #${n} t ${t}`);
  // 2304, 2305 spans
  const l = pick([0, -4, between(0, 9000)]);
  const a = pick([0.01, 1, 2, 1.5, between(0.01, 2)]);
  const b = pick([0.01, 1, 2, a, between(0.01, 2)]);
  check(same(spanTime(l, a, b), spanTimeTs(l, a, b)), `spanTime #${n} ${l} ${a} ${b}`);
  check(same(spanDistance(l, a, b, t), spanDistanceTs(l, a, b, t)), `spanDistance #${n} ${l} ${a} ${b} ${t}`);
  // 2306 cameraAt, 2307 cameraAtMany, 2308 keyAt
  const cam = cameraAt(p, t);
  check(same(cam, cameraAtTs(p, t)), `cameraAt #${n} t ${t} type ${p.type} keys ${p.keys.length}`);
  const times = Array.from({ length: 6 }, () => timeOf());
  check(same(cameraAtMany(p, times), cameraAtManyTs(p, times)), `cameraAtMany #${n}`);
  check(same(keyAt(p, t), keyAtTs(p, t)), `keyAt #${n} t ${t}`);
  // the strict runs: the module itself answered these
  wasm.strict(2306, [...pathArgs(p), t]);
  const fc = wasm.fast(2306, cameraAtInput(p, t), true) as Float64Array;
  check(fc.length === 7 && [cam.eye.x, cam.eye.y, cam.eye.z, cam.target.x, cam.target.y, cam.target.z, cam.angle].every((v, i) => Object.is(fc[i], v)), `cameraAt fast lane #${n}`);
  // held paths (ops 2320 to 2322): a path object asked a second time is kept in the module, and its later cameras come from
  // there by key; each must equal the TypeScript's to the bit (the path is asked here four times in all, so it is held)
  for (let r = 0; r < 3; r++) {
    const th = timeOf();
    check(same(cameraAt(p, th), cameraAtTs(p, th)), `held cameraAt #${n} ask ${r} t ${th} type ${p.type} keys ${p.keys.length}`);
  }
  wasm.strict(2307, [...pathArgs(p), Float64Array.from(times)]);
  wasm.strict(2308, [...pathArgs(p), t]);
  wasm.strict(2303, [...pathArgs(p), t]);
}

// the paths the module builds, and the arcs they run on
for (let n = 0; n < 300; n++) {
  const sweep = pick([360, -360, 90, 45, 7, 0, -170, between(-400, 400)]);
  const keyStep = pick([45, 90, 30, 1, 180, between(5, 120)]);
  const centre = pointOf();
  const start = rand() < 0.1 ? { ...centre } : pointOf();
  const angle = between(12, 130);
  const type: PathType = pick(["fly", "orbit"]);
  const at = (deg: number): V3 => ({ x: centre.x + Math.cos((deg * Math.PI) / 180), y: centre.y + deg / 7, z: centre.z });
  check(same(arc(sweep, keyStep, at), arcTs(sweep, keyStep, at)), `arc #${n} sweep ${sweep.toFixed(2)} step ${keyStep.toFixed(2)}`);
  check(same(orbitPath(centre, start, sweep, angle, type), orbitPathTs(centre, start, sweep, angle, type)), `orbitPath #${n} sweep ${sweep.toFixed(2)} type ${type}`);

  const wp = pointsOfWalk();
  const corners = Array.from({ length: int(0, 4) }, () => int(0, wp.length - 1));
  if (rand() < 0.15) corners.push(wp.length + 3);
  const wtype = pick(["walk", "fly"] as const);
  const box = rand() < 0.3 ? null : boxOf();
  check(same(walkPath(wp, corners, wtype, angle, box), walkPathTs(wp, corners, wtype, angle, box)), `walkPath #${n} ${wtype} corners ${corners.join(",")} model ${box ? "yes" : "no"}`);
  const rb = boxOf();
  check(same(routeTooClose(wp, rb, angle), routeTooCloseTs(wp, rb, angle)), `routeTooClose #${n}`);
  const bx = boxOf();
  check(same(runsThrough(wp, bx), runsThroughTs(wp, bx)), `runsThrough #${n}`);
}

function pointsOfWalk(): V3[] {
  const n = int(1, 14);
  const out: V3[] = [];
  for (let i = 0; i < n; i++) out.push(rand() < 0.1 && i > 0 ? out[i - 1] : pointOf());
  return out;
}

function boxOf(): { min: V3; max: V3 } {
  const x = between(-4000, 3000);
  const y = between(-4000, 3000);
  return { min: { x, y, z: -100 }, max: { x: x + between(0, 3000), y: y + between(0, 3000), z: 5000 } };
}

// non-finite inputs go through the same arithmetic, so the module gives the TypeScript's answers
const NANPATH: CameraPath = {
  type: "walk",
  points: [
    { x: 0, y: 0, z: 0 },
    { x: NaN, y: 1000, z: 0 },
    { x: 3000, y: Infinity, z: 0 },
  ],
  keys: [
    { at: 0, target: null, angle: 55, speed: 0 },
    { at: 2, target: null, angle: 60, speed: NaN },
  ],
};
for (const t of [0, 0.5, 1, NaN]) {
  check(same(cameraAt(NANPATH, t), cameraAtTs(NANPATH, t)), `cameraAt with NaN and infinite points at t ${t}`);
}
check(same(runsThrough(NANPATH.points, boxOf()), runsThroughTs(NANPATH.points, boxOf())), "runsThrough with NaN points");

// the timings: a 300-point path with 40 keyframes, 10,000 times
function best(f: () => unknown, runs = 3): number {
  let b = Infinity;
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    f();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
}
const BIG_POINTS: V3[] = Array.from({ length: 300 }, (_, i) => ({ x: i * 137 % 4000, y: Math.sin(i) * 2000, z: i * 10 }));
const BIG: CameraPath = {
  type: "fly",
  points: BIG_POINTS,
  keys: Array.from({ length: 40 }, (_, i) => ({ at: i * 7, target: rand() < 0.5 ? null : pointOf(), angle: 55, speed: (i % 5) * 20 - 40 })),
};
const TIMES10K = Array.from({ length: 10000 }, (_, i) => i / 9999);
const camTs = best(() => {
  for (const t of TIMES10K) cameraAtTs(BIG, t);
});
const camMod = best(() => {
  for (const t of TIMES10K) cameraAt(BIG, t);
});
const camMany = best(() => cameraAtMany(BIG, TIMES10K));
console.log(`timed: cameraAt over 10,000 times, one call a time: TypeScript ${camTs.toFixed(1)} ms, module ${camMod.toFixed(1)} ms; cameraAtMany in one call: ${camMany.toFixed(1)} ms`);

console.log(`${cases} cases, ${failures} failures`);
if (failures) process.exit(1);
console.log("all passed");
