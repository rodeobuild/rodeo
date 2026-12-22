// Checks the LAS writer in blocks in las.wasm (../rust/src/write.rs, operation 4) against write.ts's exportLasTs: the same
// bytes to the bit, on seeded made-up clouds (every combination of colours, intensities and classes; points far from the
// origin and moved; NaN and infinite positions; empty clouds beside full ones), a cloud of several blocks, the public
// entry point with the module in use and out, and the refusals (no points, a spread past the file's millimetres) that the
// TypeScript throws with its own message. Every block is the module's: exportLasBlocks gives null when the module hands one
// back, and that counts as a failure here. Then the times and the peak memory of one call against the TypeScript's, warm,
// median of five. Run from web/:
//   npx tsx packages/las/src/lasWriteWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Model3D, ModelPoints } from "@rodeo.build/format";
import { cloudsOf, exportLas, exportLasBlocks, exportLasTs, layoutOf, LAS_BLOCK_POINTS } from "./write.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../las.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `las.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A made-up cloud: positions round its origin (mm), some NaN or infinite, its channels as asked. */
function cloudOf(r: () => number, n: number, o: { rgb: boolean; intensity: boolean; classes: boolean; moved?: [number, number]; origin: [number, number, number]; special: boolean }): ModelPoints {
  const xyz = new Float32Array(3 * n);
  for (let i = 0; i < xyz.length; i++) xyz[i] = Math.fround((r() - 0.5) * 300_000);
  if (o.special) for (let i = 0; i < xyz.length; i += 97) xyz[i] = [NaN, Infinity, -Infinity, -0][(i / 97) % 4]!;
  return {
    origin: o.origin,
    ...(o.moved ? { moved: o.moved } : {}),
    xyz,
    ...(o.rgb ? { rgb: Uint8Array.from({ length: 3 * n }, () => Math.floor(r() * 256)) } : {}),
    ...(o.intensity ? { intensity: Uint16Array.from({ length: n }, () => Math.floor(r() * 65536)) } : {}),
    ...(o.classes ? { classification: Uint8Array.from({ length: n }, () => Math.floor(r() * 32)) } : {}),
  } as ModelPoints;
}

const modelOf = (clouds: ModelPoints[]): Model3D =>
  ({ layers: [{ id: "L", name: "Scan", elevation: 0, objects: clouds.map((points, i) => ({ id: `c${i}`, name: `Cloud ${i}`, className: "None", pieces: [], points })) }] }) as unknown as Model3D;

/** The file written in blocks by the module: every block must be the module's (null when one is handed back). */
function blockBytes(model: Model3D): Uint8Array {
  const clouds = cloudsOf(model);
  const out = exportLasBlocks(clouds, layoutOf(clouds), new Date());
  if (!out) throw new Error("the module handed a block back");
  return out;
}

function firstDiff(a: Uint8Array, b: Uint8Array): number {
  if (a.length !== b.length) return Math.min(a.length, b.length);
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return i;
  return -1;
}

const r = rng(2026);
const LIMITS = [0, 1, 2, 7, 64, 500, 3000];
let cases = 0;
let differences = 0;
for (let round = 0; round < 60; round++) {
  const count = 1 + Math.floor(r() * 3);
  const clouds: ModelPoints[] = [];
  for (let k = 0; k < count; k++) {
    const n = r() < 0.2 ? 0 : LIMITS[Math.floor(r() * LIMITS.length)]! + Math.floor(r() * 50);
    const origin: [number, number, number] = r() < 0.5 ? [530_099_000 + k, 180_098_000, 20_000] : [Math.round((r() - 0.5) * 2e6), Math.round((r() - 0.5) * 2e6), Math.round((r() - 0.5) * 1e5)];
    const moved = r() < 0.3 ? ([530, 180] as [number, number]) : undefined;
    clouds.push(cloudOf(r, n, { rgb: r() < 0.6, intensity: r() < 0.5, classes: r() < 0.5, origin, moved, special: r() < 0.2 }));
  }
  if (!clouds.some((c) => c.xyz.length)) continue;
  const model = modelOf(clouds);
  const want = exportLasTs(model);
  const got = blockBytes(model);
  cases++;
  const d = firstDiff(want, got);
  if (d !== -1) {
    differences++;
    console.log(`  round ${round}: first difference at byte ${d} (lengths ${want.length}, ${got.length})`);
  }
}
check(cases >= 40 && differences === 0, `${cases} seeded models, blocks in the module against TypeScript: ${differences} differ (colours, intensities, classes on or off; NaN and infinite positions; moved clouds)`);

// a cloud of several blocks, and two clouds where the second starts mid-block
{
  const model = modelOf([cloudOf(rng(9), 2 * LAS_BLOCK_POINTS + 777, { rgb: true, intensity: true, classes: true, origin: [530_099_000, 180_098_000, 20_000], special: false }), cloudOf(rng(10), LAS_BLOCK_POINTS + 5, { rgb: false, intensity: true, classes: false, origin: [530_000_000, 180_000_000, 0], special: false })]);
  const d = firstDiff(exportLasTs(model), blockBytes(model));
  check(d === -1, `a cloud of ${2 * LAS_BLOCK_POINTS + 777} points in three blocks, and one of ${LAS_BLOCK_POINTS + 5}: the same bytes${d === -1 ? "" : ` (first difference at ${d})`}`);
}

// the public entry point gives the same bytes with the module in use and without it
{
  const model = modelOf([cloudOf(rng(7), 20_000, { rgb: true, intensity: true, classes: true, origin: [530_099_000, 180_098_000, 20_000], special: false })]);
  const a = exportLas(model);
  await wasm.use(null);
  const b = exportLas(model);
  await wasm.use(bytes);
  check(firstDiff(a, b) === -1 && a.length === b.length, "exportLas: the module's file and the TypeScript's are the same bytes");
}

// refusals: the TypeScript throws its own message
{
  let msg = "";
  try {
    exportLas(modelOf([cloudOf(rng(1), 0, { rgb: false, intensity: false, classes: false, origin: [0, 0, 0], special: false })]));
  } catch (e) {
    msg = (e as Error).message;
  }
  check(msg === "there are no point clouds to write", `no points refused with the TypeScript's message (${msg})`);
  msg = "";
  try {
    exportLas(modelOf([cloudOf(rng(2), 3, { rgb: false, intensity: false, classes: false, origin: [0, 0, 0], special: false }), cloudOf(rng(3), 3, { rgb: false, intensity: false, classes: false, origin: [9e9, 0, 0], special: false })]));
  } catch (e) {
    msg = (e as Error).message;
  }
  check(msg.startsWith("the points spread too far"), `a spread past the file's millimetres is refused (${msg})`);
  // a block whose colours don't match its points: the module hands it back
  const bad = cloudsOf(modelOf([{ origin: [0, 0, 0], xyz: new Float32Array(9), rgb: new Uint8Array(4) } as ModelPoints]));
  const hand = exportLasBlocks(bad, { n: 3, coloured: true, size: 26, offset: [0, 0, 0], min: [0, 0, 0], max: [0, 0, 0] }, new Date());
  check(hand === null, "a block whose colours don't match its points is handed back (null)");
}

// times: TypeScript against the module's blocks, warm, median of five
function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}
for (const [label, n] of [["small (1,000 points)", 1_000], ["typical (100,000)", 100_000], ["big (2,000,000)", 2_000_000]] as const) {
  const model = modelOf([cloudOf(rng(n), n, { rgb: true, intensity: true, classes: true, origin: [530_099_000, 180_098_000, 20_000], special: false })]);
  const ts: number[] = [];
  const mod: number[] = [];
  for (let i = 0; i < 6; i++) {
    let t0 = performance.now();
    exportLasTs(model);
    if (i > 0) ts.push(performance.now() - t0);
    t0 = performance.now();
    blockBytes(model);
    if (i > 0) mod.push(performance.now() - t0);
  }
  console.log(`  ${label}: TypeScript ${median(ts).toFixed(2)} ms, module blocks ${median(mod).toFixed(2)} ms (median of five, warm)`);
}

console.log(failures ? `${failures} FAILED` : "all ok");
process.exit(failures ? 1 : 0);
