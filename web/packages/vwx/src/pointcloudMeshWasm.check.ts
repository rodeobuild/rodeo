// Checks pointcloud_mesh.rs's cloudToMeshFile (op 1410) against cloudToMeshFileTs, to the bit: made-up clouds of 0 to 60
// points with and without classification (codes 0, 2, 6, 18, 19, 200, 255 and random ones), colour and intensity present
// or not, warnings lists, mm values, and caps (the default, 1, 2, 3, 7, 0.5, 2.5, a big cap), each split into a cloud a
// code, plus a 250,000-point cloud with a cap of 100,000 (a stride of 3 and its warning) that is timed. A hand-off counts and is not compared. Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/pointcloudMeshWasm.check.ts </dev/null (CLOUD_ROUNDS, default 4,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CLOUD_POINTS_MAX, HandedToTypeScript } from "@rodeo.build/format";
import { cloudToMeshFileTs, type PointCloud } from "./pointcloud.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const rnd = rng(1410);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
const CODES = [0, 1, 2, 6, 7, 18, 19, 200, 255];

function deepSame(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    if (!ArrayBuffer.isView(a) || !ArrayBuffer.isView(b) || a.constructor !== b.constructor) return false;
    const x = a as unknown as ArrayLike<number>;
    const y = b as unknown as ArrayLike<number>;
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) return false;
    return true;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => deepSame(v, b[i]));
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
    return ka.every((k) => deepSame((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return false;
}

function randomCloud(points: number): PointCloud {
  const xyz = new Float64Array(points * 3);
  for (let i = 0; i < xyz.length; i++) xyz[i] = rnd() < 0.05 ? pick([0, -0, 1e9, -1e-9, NaN]) : (rnd() - 0.5) * 1000;
  const cloud: PointCloud = { version: "LAS 1.2", count: points, xyz, mm: pick([1000, 1, 304.8, 0.001, 25.4]), warnings: [] };
  const w = Math.floor(rnd() * 3);
  for (let i = 0; i < w; i++) cloud.warnings.push(pick(["kept what the file gave", "a point with no class", "colour is 16-bit"]));
  if (rnd() < 0.6) {
    const codes = new Uint8Array(Math.max(0, points + (rnd() < 0.1 ? -1 : Math.floor(rnd() * 2))));
    for (let i = 0; i < codes.length; i++) codes[i] = rnd() < 0.5 ? pick(CODES) : Math.floor(rnd() * 256);
    cloud.classification = codes;
  }
  if (rnd() < 0.5) cloud.rgb = new Uint8Array(Math.max(0, points * 3 - (rnd() < 0.05 ? 1 : 0))).map(() => Math.floor(rnd() * 256));
  if (rnd() < 0.5) cloud.intensity = new Uint16Array(Math.max(0, points - (rnd() < 0.05 ? 1 : 0))).map(() => Math.floor(rnd() * 65536));
  if (rnd() < 0.3) cloud.crs = "EPSG:27700";
  return cloud;
}

let compared = 0;
let handedOver = 0;
let nonEmpty = 0;
let failures = 0;
const shown: string[] = [];

function check(cloud: PointCloud, cap: number | undefined): void {
  const args = cap === undefined ? [cloud, CLOUD_POINTS_MAX] : [cloud, cap];
  let got: unknown;
  try {
    got = wasm.strict(1410, args);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedOver++;
      return;
    }
    throw e;
  }
  compared++;
  const want = cap === undefined ? cloudToMeshFileTs(cloud) : cloudToMeshFileTs(cloud, cap);
  if ((got as { tree: { top: { clouds: unknown[] } } }).tree.top.clouds.length > 0) nonEmpty++;
  if (!deepSame(got, want)) {
    failures++;
    if (shown.length < 8) shown.push(`points ${cloud.xyz.length / 3}, cap ${String(cap)}: module and TS differ`);
  }
}

for (const cap of [undefined, 1, 2, 3, 7, 0.5, 2.5, 1e9, 100_000]) {
  for (let n = 0; n <= 12; n++) check(randomCloud(n), cap);
}
const ROUNDS = Number(process.env.CLOUD_ROUNDS ?? 4000);
for (let i = 0; i < ROUNDS; i++) {
  const n = Math.floor(rnd() * 60);
  const cap = pick<number | undefined>([undefined, 1, 2, 3, 5, 7, 10, 0.5, 2.5, 60, 1e6]);
  check(randomCloud(n), cap);
}
// caps the module hands over: a cap of zero, a negative one, NaN
for (const cap of [0, -2, NaN]) check(randomCloud(5), cap);

console.log(`pointcloudMeshWasm: ${compared} cases compared with the module, ${handedOver} handed over, ${nonEmpty} with points`);
for (const s of shown) console.log(`  ${s}`);
if (failures) {
  console.log(`pointcloudMeshWasm: ${failures} failures`);
  process.exitCode = 1;
} else console.log("pointcloudMeshWasm: all match");

// timings, warm, and a big cloud (250,000 points, default cap: stride 3)
{
  const big = randomCloud(250_000);
  const small = randomCloud(40);
  for (let i = 0; i < 20; i++) {
    cloudToMeshFileTs(big, 100_000);
    wasm.strict(1410, [big, 100_000]);
  }
  let t0 = performance.now();
  cloudToMeshFileTs(big, 100_000);
  const bigTs = performance.now() - t0;
  t0 = performance.now();
  wasm.strict(1410, [big, 100_000]);
  const bigMod = performance.now() - t0;
  const N = 2000;
  t0 = performance.now();
  for (let i = 0; i < N; i++) cloudToMeshFileTs(small);
  const tsUs = ((performance.now() - t0) * 1000) / N;
  t0 = performance.now();
  for (let i = 0; i < N; i++) wasm.strict(1410, [small, 100_000]);
  const modUs = ((performance.now() - t0) * 1000) / N;
  console.log(`  cloudToMeshFile (250,000 points, stride 3): ${bigTs.toFixed(1)} ms TS / ${bigMod.toFixed(1)} ms module, one call`);
  console.log(`  cloudToMeshFile (40 points): ${tsUs.toFixed(2)} us TS / ${modUs.toFixed(2)} us module, per call`);
}
