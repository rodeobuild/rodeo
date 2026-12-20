// Checks space_volume.rs (ops 1380, 1381) against spaceVolume.ts's prismFacesTs and volumeSpanTs: seeded rooms (convex and
// concave, clockwise and anticlockwise, with repeats and fewer than three corners), heights and floors that are zero,
// negative, equal, NaN or infinite, and non-numbers, which the module hands over. Then the time of both sides, warm.
// Run from web/: node --expose-gc --import tsx packages/vwx/src/spaceVolumeWasm.check.ts </dev/null (VOLUME_ROUNDS, default 5,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { prismFacesTs, volumeSpanTs } from "./spaceVolume.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.VOLUME_ROUNDS ?? 5000);

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, handedOver: 0, nonEmpty: 0 };

const rnd = rng(1380);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
type Pt = { x: number; y: number };

function randomRing(): Pt[] {
  const n = Math.floor(rnd() * 9);
  const ring: Pt[] = [];
  for (let i = 0; i < n; i++) ring.push({ x: Math.round((rnd() - 0.5) * 20000) / 4, y: (rnd() - 0.5) * 9000 });
  if (rnd() < 0.2 && ring.length > 0) ring.push({ ...ring[0] });
  if (rnd() < 0.3) ring.reverse();
  return ring;
}

const EDGE_Z = [0, -0, 1, 2400, -300, 2400.5, NaN, Infinity, -Infinity, 1e12];

function prismCase(ring: Pt[], z0: number, z1: number, label: string): void {
  let got: unknown;
  try {
    got = wasm.strict(1380, [ring, z0, z1]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      counts.handedOver++;
      return;
    }
    failures++;
    shown.push(`${label}: the module threw (${(e as Error).message})`);
    return;
  }
  counts.compared++;
  const want = prismFacesTs(ring, z0, z1);
  if (want.length > 0) counts.nonEmpty++;
  const d = differ(got, want);
  if (d) {
    failures++;
    shown.push(`${label}: ${d}`);
  }
}

function spanCase(floor: number, height: number, label: string): void {
  let got: unknown;
  try {
    got = wasm.strict(1381, [floor, height]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      counts.handedOver++;
      return;
    }
    failures++;
    shown.push(`${label}: the module threw (${(e as Error).message})`);
    return;
  }
  counts.compared++;
  const want = volumeSpanTs(floor, height);
  if (want) counts.nonEmpty++;
  const d = differ(got, want);
  if (d) {
    failures++;
    shown.push(`${label}: ${d}`);
  }
}

const square: Pt[] = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }];
for (const z0 of EDGE_Z) for (const z1 of EDGE_Z) prismCase(square, z0, z1, `square ${z0} ${z1}`);
prismCase([], 0, 10, "no corners");
prismCase([{ x: 0, y: 0 }, { x: 1, y: 1 }], 0, 10, "two corners");
prismCase([{ x: 0, y: 0 }, { x: NaN, y: 1 }, { x: 3, y: 0 }], 0, 10, "NaN corner");
prismCase([{ x: 0, y: 0 }, "p" as unknown as Pt, { x: 3, y: 0 }], 0, 10, "non-object corner");
for (const f of EDGE_Z) for (const h of EDGE_Z) spanCase(f, h, `span ${f} ${h}`);
spanCase("12" as unknown as number, 3000, "string floor");

for (let i = 0; i < ROUNDS; i++) {
  prismCase(randomRing(), rnd() < 0.2 ? pick(EDGE_Z) : (rnd() - 0.5) * 5000, rnd() < 0.2 ? pick(EDGE_Z) : rnd() * 6000, `case ${i}`);
  spanCase(rnd() < 0.2 ? pick(EDGE_Z) : (rnd() - 0.5) * 5000, rnd() < 0.2 ? pick(EDGE_Z) : rnd() * 4000, `span ${i}`);
}

// the time of both sides, warm
const TIME_ROUNDS = 20000;
let t0 = performance.now();
for (let i = 0; i < TIME_ROUNDS; i++) prismFacesTs(square, 0, 2400 + i);
const tsMs = performance.now() - t0;
t0 = performance.now();
for (let i = 0; i < TIME_ROUNDS; i++) wasm.call(1380, [square, 0, 2400 + i]);
const wasmMs = performance.now() - t0;

console.log(`spaceVolumeWasm: ${counts.compared} compared, ${counts.handedOver} handed over, ${counts.nonEmpty} non-empty`);
console.log(`time ${TIME_ROUNDS} warm prismFaces calls: TypeScript ${tsMs.toFixed(1)} ms, module ${wasmMs.toFixed(1)} ms`);
for (const s of shown.slice(0, 10)) console.log("  FAIL " + s);
console.log(failures === 0 ? "all match" : `${failures} mismatches`);
if (failures) process.exit(1);
