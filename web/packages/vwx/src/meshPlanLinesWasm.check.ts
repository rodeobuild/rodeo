// Checks meshPlanLines (meshPlanLines.ts, routed to op 1118 of vwx.wasm: rust/src/mesh_plan_flat.rs) against the TypeScript
// meshPlanLinesTs, to the bit (differ: numbers by Object.is, arrays and typed arrays by value). Run from web/:
//   node --import tsx packages/vwx/src/meshPlanLinesWasm.check.ts </dev/null
// Parts: (1) every mesh (type 40) of the public vwx samples under VWX_SAMPLES (default ~/Desktop/openvwx-scratch/
// version-samples/vwx, recursively, strided past MESH_CASES meshes), placed as stored, by a made-up placement and by
// the identity; (2) made-up meshes, seeded: vertices at equal, near and NaN places (-0 too), faces with corners out of
// range, k below 3 or past the record, short face records, and placements and creases of every kind; (3) timings, TypeScript
// against the module (warm), on the largest sample mesh and on a made-up mesh of 20,000 vertices and 40,000 faces.
// A trap, a difference, or a hand-off to the TypeScript counts as a failure, except a hand-off the module asks for.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { readContainer } from "./container.ts";
import { meshPlanLines, meshPlanLinesInModule, meshPlanLinesTs } from "./meshPlanLines.ts";
import { buildTree, type Rec, splitRecords } from "./records.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const sampleDir = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const MESH = 40;
const MESH_CASES = Number(process.env.MESH_CASES ?? 3000);
const MADE_UP = Number(process.env.MESH_MADE_UP ?? 1500);

let failures = 0;
let compared = 0;
let handed = 0;
const fail = (msg: string) => {
  failures++;
  if (failures <= 20) console.log("FAIL", msg);
};

/** The TypeScript's answer and the routed one (or the module's own answer when it hands the call over). */
function check(label: string, d: Uint8Array, children: { type: number; data: Uint8Array }[], place: number[] | null, crease: number): void {
  const want = meshPlanLinesTs(d, children, place, crease);
  let got: Float64Array | null;
  try {
    got = meshPlanLinesInModule(d, children, place, crease, true) as Float64Array | null;
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    fail(`${label}: ${(e as Error).message}`);
    return;
  }
  compared++;
  const diff = differ(got, want);
  if (diff !== "") fail(`${label}: ${diff}`);
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(vwx|sta)$/i.test(name)) out.push(p);
  }
  return out;
}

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

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const placements = (r: () => number): number[] => [IDENTITY, Array.from({ length: 12 }, () => r() * 4 - 2)][Math.floor(r() * 2)]!;
const CREASES = [Math.cos((20 * Math.PI) / 180), 0, 1, -1, 0.5, NaN];

// ---- part 1: the samples' meshes --------------------------------------------------------------------------------------

let meshes: { rec: Rec; children: Rec[] }[] = [];
let samplesRead = 0;
let samplesSkipped = 0;
for (const path of walk(sampleDir)) {
  let recs: Rec[];
  try {
    const c = readContainer(readFileSync(path));
    recs = splitRecords(c.raw);
    buildTree(recs);
  } catch {
    samplesSkipped++;
    continue;
  }
  samplesRead++;
  for (const r of recs) if (r.type === MESH) meshes.push({ rec: r, children: r.children });
}
const stride = Math.max(1, Math.ceil(meshes.length / MESH_CASES));
const r0 = rng(7);
let sampled = 0;
for (let i = 0; i < meshes.length; i += stride) {
  const { rec, children } = meshes[i]!;
  check(`sample mesh ${i} as stored`, rec.data, children, null, CREASES[0]!);
  check(`sample mesh ${i} placed`, rec.data, children, placements(r0), CREASES[1]!);
  sampled++;
}
console.log(`samples: ${samplesRead} read, ${samplesSkipped} skipped, ${meshes.length} meshes, ${sampled} checked`);
const largest = meshes.reduce<{ rec: Rec; children: Rec[] } | null>((best, m) => (!best || m.rec.data.length > best.rec.data.length ? m : best), null);

// ---- part 2: made-up meshes -------------------------------------------------------------------------------------------

/** A made-up mesh: n vertices (points on a grid of the given pitch, some repeated, some NaN or -0) and face records. */
function madeMesh(r: () => number, n: number, faceCount: number, pitch: number) {
  const d = new Uint8Array(0xd4 + 28 * n);
  const dv = new DataView(d.buffer);
  dv.setUint32(0xd0, n, true);
  for (let i = 0; i < n; i++) {
    const o = 0xd4 + 28 * i;
    const pick = r();
    let x = Math.round(r() * 20) * pitch;
    let y = Math.round(r() * 20) * pitch;
    let z = Math.round(r() * 3) * pitch;
    if (pick < 0.03) x = NaN;
    else if (pick < 0.06) x = -0;
    else if (pick < 0.1) x += pitch * 1e-7;
    dv.setFloat64(o, x, true);
    dv.setFloat64(o + 8, y, true);
    dv.setFloat64(o + 16, z, true);
  }
  const children: { type: number; data: Uint8Array }[] = [];
  for (let f = 0; f < faceCount; f++) {
    const k = r() < 0.05 ? Math.floor(r() * 3) : 3 + Math.floor(r() * 4);
    let len = 0xce + 4 * k;
    if (r() < 0.03) len = 0xce - 1 - Math.floor(r() * 4);
    const data = new Uint8Array(Math.max(len, 0));
    const fdv = new DataView(data.buffer);
    if (data.length >= 0xce) fdv.setUint16(0xcc, r() < 0.03 ? k + 3 : k, true);
    for (let j = 0; j < k && 0xce + 4 * j + 4 <= data.length; j++) {
      const roll = r();
      const v = roll < 0.02 ? 0 : roll < 0.04 ? n + 5 : 1 + Math.floor(r() * n);
      fdv.setUint32(0xce + 4 * j, v, true);
    }
    children.push({ type: r() < 0.03 ? 12 : 41, data });
  }
  return { d, children };
}

for (let c = 0; c < MADE_UP; c++) {
  const r = rng(1000 + c);
  const n = 1 + Math.floor(r() * (c % 10 === 0 ? 400 : 40));
  const faces = Math.floor(r() * (c % 10 === 0 ? 400 : 60));
  const pitch = [1, 0.001, 0.3, 1e-9, 250][c % 5]!;
  const { d, children } = madeMesh(r, n, faces, pitch);
  const place = c % 3 === 0 ? null : placements(r);
  check(`made-up mesh ${c}`, d, children, place, CREASES[c % CREASES.length]!);
  // the same mesh with its bytes cut short or changed
  if (c % 7 === 0) check(`made-up mesh ${c} cut`, d.subarray(0, Math.floor(d.length * r())), children, place, CREASES[1]!);
}
// counts too big for the data (a count whose 28 bytes a vertex overflow a 32-bit length: the module's usize is 32 bits),
// the largest count, and a face whose count runs past its record
for (const count of [0xffff_ffff, 0x0fff_ffff, 0x0100_0000, 0x0010_0000, 0x7fff_ffff]) {
  const d = new Uint8Array(0xd4 + 28 * 3);
  new DataView(d.buffer).setUint32(0xd0, count, true);
  check(`count ${count.toString(16)}`, d, [], null, 0.5);
  check(`count ${count.toString(16)} with a face`, d, [{ type: 41, data: Uint8Array.of(...new Uint8Array(0xce + 12)) }], null, 0.5);
}
// no vertices at all, and a mesh shorter than its count
check("no vertices", new Uint8Array(0xd4), [], null, 0.5);
check("count past the data", (() => { const d = new Uint8Array(0xd4 + 28); new DataView(d.buffer).setUint32(0xd0, 2, true); return d; })(), [], null, 0.5);

// ---- part 3: timings -------------------------------------------------------------------------------------------------

function timeOf(label: string, run: () => unknown, reps: number): number {
  run();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) run();
  const ms = (performance.now() - t0) / reps;
  console.log(`${label}: ${ms.toFixed(3)} ms`);
  return ms;
}
const bigR = rng(99);
const big = madeMesh(bigR, 20000, 40000, 0.5);
const reps = 5;
if (largest) {
  const { rec, children } = largest;
  const a = timeOf(`largest sample mesh (${rec.data.length} bytes, ${children.length} children) TypeScript`, () => meshPlanLinesTs(rec.data, children, null, CREASES[0]!), reps);
  const b = timeOf(`largest sample mesh module`, () => meshPlanLines(rec.data, children, null, CREASES[0]!), reps);
  console.log(`  ratio module/TypeScript ${(b / a).toFixed(2)}`);
}
const a2 = timeOf("made-up mesh 20,000 vertices, 40,000 faces TypeScript", () => meshPlanLinesTs(big.d, big.children, null, CREASES[0]!), reps);
const b2 = timeOf("made-up mesh 20,000 vertices, 40,000 faces module", () => meshPlanLines(big.d, big.children, null, CREASES[0]!), reps);
console.log(`  ratio module/TypeScript ${(b2 / a2).toFixed(2)}`);

console.log(`${compared} compared, ${handed} handed to the TypeScript, ${failures} failures`);
if (failures) process.exit(1);
