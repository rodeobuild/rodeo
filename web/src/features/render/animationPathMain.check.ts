// Checks the routed camera paths (animationPath.ts, which runs geom.wasm's module 23 once it is in use) against main's
// animationPath.ts frozen as animationPathMain.ref.ts: the same values to the bit, object keys in the same order, over seeded
// paths (one to nine points, coincident points, keys none to five, speeds out of range, NaN times), for every exported function:
// cameraAt, keyAt, keyTime, addKeyframe, deleteKeyframe, setKeyframe, pathLength, orbitPath, walkPath, routeTooClose,
// spinPath, fitDistance, viewsPath, writePath and readPath. Run from web/:
//   npx tsx src/features/render/animationPathMain.check.ts </dev/null
// Not imported by the app.

import { readFileSync } from "node:fs";
import { wasm } from "@rodeo.build/geom";
import * as routed from "./animationPath.ts";
import * as main from "./animationPathMain.ref.ts";

let failures = 0;
let cases = 0;
function check(ok: boolean, what: string): void {
  cases++;
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

await wasm.use(readFileSync(new URL("../../../packages/geom/geom.wasm", import.meta.url)));
check(wasm.inUse(), "geom.wasm is in use for the camera paths");

function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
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
const rand = prng(20261220 + 3);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rand();
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
type V = { x: number; y: number; z: number };
const pt = (): V => ({ x: between(-5000, 5000), y: between(-5000, 5000), z: between(0, 3000) });

function pathOf(): main.CameraPath {
  const n = 1 + Math.floor(rand() * 9);
  const points: V[] = [];
  for (let i = 0; i < n; i++) points.push(rand() < 0.1 && i > 0 ? points[i - 1] : pt());
  const keys: main.Keyframe[] = [];
  const spots = [...new Set([0, n - 1, ...Array.from({ length: Math.floor(rand() * 4) }, () => Math.floor(rand() * n))])].sort((a, b) => a - b);
  for (const at of spots.slice(0, 5)) {
    keys.push({ at, target: rand() < 0.5 ? null : pt(), angle: rand() < 0.1 ? 300 : between(12, 130), speed: rand() < 0.2 ? pick([-99, 100, 0, -150]) : between(-99, 100) });
  }
  return { type: pick(["fly", "walk", "orbit"] as const), points, keys };
}

const TIMES = [0, 1, 0.5, -0.1, 1.2, NaN];
for (let n = 0; n < 300; n++) {
  const p = pathOf();
  const t = rand() < 0.2 ? pick(TIMES) : between(0, 1);
  check(same(routed.cameraAt(p, t), main.cameraAt(p, t)), `cameraAt #${n} t ${t}`);
  check(same(routed.keyAt(p, t), main.keyAt(p, t)), `keyAt #${n}`);
  if (p.keys.length) check(same(routed.keyTime(p, p.keys.length - 1), main.keyTime(p, p.keys.length - 1)), `keyTime #${n}`);
  check(same(routed.pathLength(p), main.pathLength(p)), `pathLength #${n}`);
  check(same(routed.addKeyframe(p, t), main.addKeyframe(p, t)), `addKeyframe #${n} t ${t}`);
  check(same(routed.deleteKeyframe(p, 1), main.deleteKeyframe(p, 1)), `deleteKeyframe #${n}`);
  check(same(routed.setKeyframe(p, 0, { angle: 200, speed: -120 }), main.setKeyframe(p, 0, { angle: 200, speed: -120 })), `setKeyframe #${n}`);
  check(same(routed.writePath(p), main.writePath(p)), `writePath #${n}`);
  const text = main.writePath(p);
  check(same(routed.readPath(text), main.readPath(text)), `readPath #${n}`);
  const angle = between(12, 130);
  const cen = pt();
  const start = pt();
  const deg = pick([360, 90, -270, 0, 37.5]);
  check(same(routed.orbitPath(cen, start, deg, angle, "orbit"), main.orbitPath(cen, start, deg, angle, "orbit")), `orbitPath #${n} deg ${deg}`);
  const wp = p.points;
  const box = { min: pt(), max: pt() };
  const model = { min: { x: Math.min(box.min.x, box.max.x), y: Math.min(box.min.y, box.max.y), z: 0 }, max: { x: Math.max(box.min.x, box.max.x), y: Math.max(box.min.y, box.max.y), z: 3000 } };
  const corners = wp.map((_, i) => i);
  check(same(routed.walkPath(wp, corners, "walk", angle, model), main.walkPath(wp, corners, "walk", angle, model)), `walkPath #${n}`);
  check(same(routed.walkPath(wp, corners, "fly", angle, null), main.walkPath(wp, corners, "fly", angle, null)), `walkPath no model #${n}`);
  check(same(routed.routeTooClose(wp, model, angle), main.routeTooClose(wp, model, angle)), `routeTooClose #${n}`);
  const dist = between(100, 9000);
  const from = between(0, 360);
  const rise = between(-60, 60);
  check(same(routed.spinPath(cen, dist, from, rise, angle), main.spinPath(cen, dist, from, rise, angle)), `spinPath #${n}`);
  const radius = between(10, 5000);
  check(same(routed.fitDistance(radius, angle), main.fitDistance(radius, angle)), `fitDistance #${n}`);
  const cams = [0, 1, 2].map(() => ({ eye: pt(), target: pt(), angle: between(12, 130) }));
  check(same(routed.viewsPath(cams), main.viewsPath(cams)), `viewsPath #${n}`);
}

console.log(`${cases} cases, ${failures} failures`);
if (failures) process.exit(1);
console.log("all passed");
