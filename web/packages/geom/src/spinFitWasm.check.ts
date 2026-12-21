// Checks geom.wasm (rust/src/anim_path.rs, module 23, ops 2317 spinPath and 2315 fitDistance) against their TypeScript bodies
// in animationPath.ts (spinPathTs, fitDistanceTs) on made-up inputs: centres at the origin and far away, distances from
// zero to thousands, from and rise in whole and fractional degrees, the view angle inside, below and above the clamp
// (12 to 130), NaN and infinite values, and negative distances. Every path must match to the bit: the same points, the
// same keyframes (at, target, angle, speed), the same type. The routed calls run strictly, so a trap or a hand-off throws;
// every case must reach the module. Then times the TypeScript against the module. Run from web/:
//   npx tsx packages/geom/src/spinFitWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { fitDistance, fitDistanceTs, spinPath, spinPathTs, type CameraPath, type V3 } from "./animationPath.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "geom.wasm starts");
console.log(`geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const moduleCalls = new Map<number, number>();
// the fast lane (fitDistance 2315 and the flat spinPath 2317, the flat camera set-up 2316 is in spinSetupWasm): counted, and run strictly
const intoWasm = wasm as unknown as { fastInto: (op: number, input: unknown, out: Float64Array, strict?: boolean) => number };
const realFastInto = intoWasm.fastInto;
intoWasm.fastInto = (op: number, input: unknown, out: Float64Array, strict?: boolean): number => {
  if (op === 2317 && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return realFastInto.call(wasm, op, input, out, true);
  }
  return realFastInto.call(wasm, op, input, out, strict);
};
const fastWasm = wasm as unknown as { fastNumber: (op: number, input: unknown, strict?: boolean) => unknown };
const realFastNumber = fastWasm.fastNumber;
fastWasm.fastNumber = (op: number, input: unknown, strict?: boolean): unknown => {
  if (op === 2315 && wasm.inUse()) {
    moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
    return realFastNumber.call(wasm, op, input, true);
  }
  return realFastNumber.call(wasm, op, input, strict);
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
const rnd = prng(20261227);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];
const SPECIAL = [0, -0, 1, -1, 12, 130, 45.5, 1e6, NaN, Infinity, -Infinity];
const num = (): number => (rnd() < 0.85 ? rnd() * 800 - 400 : pick(SPECIAL));
const angleCase = (): number => (rnd() < 0.7 ? rnd() * 160 - 10 : pick(SPECIAL));

const same = (a: number, b: number): boolean => Object.is(a, b);
function sameKeys(a: CameraPath, b: CameraPath): boolean {
  if (a.type !== b.type || a.points.length !== b.points.length || a.keys.length !== b.keys.length) return false;
  for (let i = 0; i < a.points.length; i++) {
    if (!same(a.points[i].x, b.points[i].x) || !same(a.points[i].y, b.points[i].y) || !same(a.points[i].z, b.points[i].z)) return false;
  }
  for (let i = 0; i < a.keys.length; i++) {
    const [ka, kb] = [a.keys[i], b.keys[i]];
    if (!same(ka.at, kb.at) || !same(ka.angle, kb.angle) || !same(ka.speed, kb.speed)) return false;
    if ((ka.target === null) !== (kb.target === null)) return false;
    if (ka.target && kb.target && !(same(ka.target.x, kb.target.x) && same(ka.target.y, kb.target.y) && same(ka.target.z, kb.target.z))) return false;
  }
  return true;
}

let cases = 0;
for (let i = 0; i < 2000; i++) {
  const centre: V3 = rnd() < 0.2 ? { x: 0, y: 0, z: 0 } : { x: num(), y: num(), z: num() };
  const distance = rnd() < 0.1 ? pick(SPECIAL) : rnd() * 5000 - 100;
  const from = rnd() < 0.5 ? rnd() * 720 - 360 : num();
  const rise = rnd() < 0.5 ? rnd() * 180 - 90 : num();
  const angle = angleCase();
  const routed = spinPath(centre, distance, from, rise, angle);
  const ts = spinPathTs(centre, distance, from, rise, angle);
  check(sameKeys(routed, ts), `spin ${i}: module and TypeScript differ for ${JSON.stringify({ centre, distance, from, rise, angle })}`);
  const radius = rnd() < 0.1 ? pick(SPECIAL) : rnd() * 2000 - 100;
  const fit = fitDistance(radius, angle);
  const fitTs = fitDistanceTs(radius, angle);
  check(same(fit, fitTs), `fit ${i}: module ${fit} and TypeScript ${fitTs} differ for ${JSON.stringify({ radius, angle })}`);
  cases += 2;
}
for (const op of [2315, 2317]) {
  const n = moduleCalls.get(op) ?? 0;
  check(n > 0, `op ${op} reached the module`);
  console.log(`op ${op}: ${n.toLocaleString("en")} module calls`);
}
console.log(`${cases.toLocaleString("en")} answers compared`);

function time(label: string, fn: () => void, reps: number): number {
  fn();
  const t0 = performance.now();
  for (let r = 0; r < reps; r++) fn();
  const ms = performance.now() - t0;
  console.log(`${label}: ${ms.toFixed(1)} ms for ${reps.toLocaleString("en")} calls`);
  return ms;
}
const c0: V3 = { x: 10, y: -4, z: 2 };
const tsS = time("spinPath TypeScript", () => spinPathTs(c0, 3000, 30, 20, 45), 2000);
const modS = time("spinPath module", () => spinPath(c0, 3000, 30, 20, 45), 2000);
const tsF = time("fitDistance TypeScript", () => fitDistanceTs(500, 40), 200000);
const modF = time("fitDistance module", () => fitDistance(500, 40), 200000);
console.log(`ratio: spinPath ${(modS / tsS).toFixed(2)}x, fitDistance ${(modF / tsF).toFixed(2)}x (module over TypeScript)`);

if (failures > 0) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("spin path and fit distance match the TypeScript on every case");
