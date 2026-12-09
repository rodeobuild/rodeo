// Checks blend.wasm (the Rust in ../rust) against blendBevel.ts and read.ts: the same values, or the same error, to the
// bit. Run from web/:
//   npx tsx packages/blend/src/blendWasm.check.ts </dev/null
// The bevel functions on made-up inputs (every fill, flag and profile kind, with and without tangents, sections and
// profiles, flat and 3D curves, degenerate points), then the reader sections below. `npx tsx scripts/rust.ts check`
// makes sure blend.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { bevelProfile, bevelReversed, curveProfileSegments, fillFaces, solidSweep, type BevelFill, type ProfilePoint, type SolidSpec } from "./blendBevel.ts";
import { blendMaterials as blendMaterialsTs, blendUvSums as blendUvSumsTs, parseBlend as parseBlendTs } from "./read.ts";
import { blendMaterials, blendUvSums, parseBlend } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../blend.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `blend.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

let handed = 0;
let compared = 0;
let firstDiff = "";

/** Compares the module's value with the TypeScript's, or counts a hand-off to the TypeScript (it must stay rare). */
function compareWith(op: number, input: unknown, ts: unknown, what: string): void {
  let rust: unknown;
  try {
    rust = wasm.strict(op, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    if (!firstDiff) firstDiff = `${what}: ${(e as Error).message}`;
    compared++;
    return;
  }
  compared++;
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${what}: ${d}`;
}

/** The TypeScript's value or its error, as a string the same way for both sides. */
function run<T>(f: () => T): { value: T } | { error: string } {
  try {
    return { value: f() };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

// ---- seeded made-up inputs --------------------------------------------------------------------------------------

let seed = 9137;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
/** a number that is usually ordinary, sometimes a corner value */
const num = (): number => (rand() < 0.04 ? pick([0, -0, 1e-13, -1, 1e6, NaN, Infinity]) : rand() * 4 - 2);
const f32 = (x: number): number => Math.fround(x);

const FILLS: BevelFill[] = ["full", "back", "front", "half"];

function randomPath(m: number, flat: boolean): number[] {
  const out: number[] = [];
  for (let i = 0; i < m; i++) {
    const a = (i / m) * Math.PI * 2 + rand() * 0.6;
    const r = rand() < 0.2 ? 0.2 : 1 + rand();
    out.push(f32(Math.cos(a) * r), f32(Math.sin(a) * r), flat ? 0 : f32(rand() * 2 - 1));
  }
  if (rand() < 0.1 && m > 1) out.splice(3, 3, ...out.slice(0, 3)); // a repeated point
  return out;
}

function randomProfile(n: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / Math.max(1, n - 1)) * (Math.PI / 2);
    out.push([f32(Math.cos(a)), f32(Math.sin(a) * (rand() < 0.1 ? 0 : 1))]);
  }
  return out;
}

function randomSpec(): SolidSpec {
  const spec: SolidSpec = {
    closed: rand() < 0.4,
    is3D: rand() < 0.6,
    radius: pick([0, 0.5, 1, 0.1, -1, 2]),
    resolution: pick([0, 1, 2, 3, 5]),
    caps: rand() < 0.5,
    extrude: pick([0, 0.3, 1, -0.2, 0.05]),
  };
  if (rand() < 0.7) spec.fill = pick(FILLS);
  if (rand() < 0.3) spec.tangents = Array.from({ length: 3 * 6 }, () => (rand() < 0.2 ? NaN : f32(rand() - 0.5)));
  if (rand() < 0.2) spec.profile = randomProfile(spec.resolution + 1);
  if (rand() < 0.15) spec.section = { pts: randomProfile(2 + int(6)), closed: rand() < 0.5 };
  return spec;
}

/** A spec as the module takes it: the same keys, with the optional ones left out where the TypeScript leaves them. */
function sweepInput(pts: number[], spec: SolidSpec): [number[], unknown] {
  return [pts, spec];
}

// ---- the bevel: solidSweep, bevelProfile, bevelReversed, fillFaces, curveProfileSegments -------------------------

const CASES = Number(process.env.BLEND_WASM_ROUNDS ?? 1) * 3000;
for (let k = 0; k < CASES; k++) {
  const m = 2 + int(6);
  const pts = randomPath(m, rand() < 0.5);
  const spec = randomSpec();
  const ts = run(() => solidSweep(pts, spec));
  if ("error" in ts) throw new Error(`solidSweep threw in TypeScript: ${ts.error} for ${JSON.stringify([pts, spec])}`);
  compareWith(3, sweepInput(pts, spec), ts.value, `solidSweep ${k}`);
  const r = pick([0, 0.7, 1.3]) * (rand() < 0.5 ? 1 : 2);
  const ext = pick([0, 0.4, -0.1]);
  const res = pick([0, 1, 2, 4]);
  const fill = pick(FILLS);
  const prof = rand() < 0.2 ? randomProfile(res + 1) : undefined;
  const bp = bevelProfile(r, ext, res, fill, prof);
  compareWith(7, [r, ext, res, fill, prof ?? null], { pts: bp.pts.flat(), closed: bp.closed }, `bevelProfile ${k}`);
}
check(!firstDiff, `${CASES.toLocaleString("en")} solid sweeps and bevel profiles read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// rings: closed flat splines, some nested, some with repeats, some degenerate
for (let k = 0; k < 2000; k++) {
  const rings: number[][] = [];
  const count = 1 + int(4);
  for (let c = 0; c < count; c++) {
    const m = pick([0, 2, 3, 4, 5, 8]);
    const size = pick([1, 2, 0.5, 0.2]);
    const ring: number[] = [];
    for (let i = 0; i < m; i++) {
      const a = (i / Math.max(1, m)) * Math.PI * 2;
      ring.push(f32(Math.cos(a) * size + (rand() < 0.1 ? num() * 0.01 : 0)), f32(Math.sin(a) * size), f32(rand()));
    }
    if (rand() < 0.2 && m > 0) ring.push(...ring.slice(0, 3));
    rings.push(ring);
  }
  const bevelRing = rings.map((r) => r.slice());
  compareWith(4, [rings], bevelReversed(bevelRing), `bevelReversed ${k}`);
  const fillInput = rings.map((r) => r.slice());
  const ts = run(() => fillFaces(fillInput));
  if ("error" in ts) throw new Error(`fillFaces threw in TypeScript: ${ts.error}`);
  compareWith(5, [rings], ts.value, `fillFaces ${k}`);
}
check(!firstDiff, `2,000 flat ring sets: reversal and fill read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

for (let k = 0; k < 2000; k++) {
  const n = 2 + int(4);
  const points: ProfilePoint[] = [];
  for (let i = 0; i < n; i++) {
    const x = f32(i / Math.max(1, n - 1) + (rand() - 0.5) * 0.2);
    const y = f32(rand());
    const h1 = pick([0, 1, 2]);
    const h2 = pick([0, 1, 2]);
    points.push({ x, y, h1, h2, h1Loc: [f32(x - 0.1), f32(y)], h2Loc: [f32(x + 0.1), f32(y + rand() * 0.2)] });
  }
  const spec = { points, straightEdges: rand() < 0.5, evenLengths: rand() < 0.4, segments: pick([1, 2, 3, 7, 16, 40]) };
  const ts = run(() => curveProfileSegments(spec));
  if ("error" in ts) throw new Error(`curveProfileSegments threw in TypeScript: ${ts.error}`);
  const flat = ts.value === null ? null : ts.value.flatMap((p) => [p.x, p.y]);
  compareWith(6, spec, flat, `curveProfileSegments ${k}`);
}
check(!firstDiff, `2,000 curve profiles sampled read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- the reader: parseBlend, blendMaterials and blendUvSums, with the same values or the same error ----------------------

/** Compares the module's reader result with read.ts's: the same value, or the same error message, to the bit. */
function compareReader(op: number, input: unknown, ts: { value: unknown } | { error: string }, what: string): void {
  let rust: unknown;
  try {
    rust = wasm.strict(op, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    compared++;
    const msg = (e as Error).message;
    if (!("error" in ts) || ts.error !== msg) {
      if (!firstDiff) firstDiff = `${what}: wasm threw ${JSON.stringify(msg)}, TypeScript ${"error" in ts ? `threw ${JSON.stringify(ts.error)}` : "returned a value"}`;
    }
    return;
  }
  compared++;
  if ("error" in ts) {
    if (!firstDiff) firstDiff = `${what}: wasm returned a value, TypeScript threw ${JSON.stringify(ts.error)}`;
    return;
  }
  const d = differ(rust, ts.value);
  if (d && !firstDiff) firstDiff = `${what}: ${d}`;
}

const SAMPLES = process.env.BLEND_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/blend");

/** Every .blend under a folder, in order. */
function blendFilesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...blendFilesUnder(path));
    else if (entry.name.endsWith(".blend")) out.push(path);
  }
  return out;
}

const sampleFiles = existsSync(SAMPLES) ? blendFilesUnder(SAMPLES) : [];
check(sampleFiles.length > 0 || process.env.BLEND_SAMPLES === undefined, `${sampleFiles.length} public samples found under ${SAMPLES}`);

const handedBefore = handed;
for (const file of sampleFiles) {
  const data = new Uint8Array(readFileSync(file));
  const name = relative(SAMPLES, file);
  compareReader(0, [data], run(() => parseBlendTs(data)), `parseBlend ${name}`);
  compareReader(1, [data], run(() => blendMaterialsTs(data)), `blendMaterials ${name}`);
  compareReader(2, [data], run(() => blendUvSumsTs(data)), `blendUvSums ${name}`);
}
console.log(`     ${handed - handedBefore} of ${sampleFiles.length * 3} sample comparisons handed to the TypeScript`);
check(!firstDiff, `${sampleFiles.length} public samples read the same (parseBlend, blendMaterials, blendUvSums)${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// Cut and byte-changed copies of the smaller samples: the reader's refusals and its odd-but-read files, to the same message.
const MUTANTS_PER_FILE = 120;
const small = sampleFiles.filter((f) => statSync(f).size < 3_000_000).slice(0, 6);
let mutants = 0;
for (const file of small) {
  const data = new Uint8Array(readFileSync(file));
  for (let k = 0; k < MUTANTS_PER_FILE; k++) {
    let m: Uint8Array;
    if (k % 2 === 0) {
      m = data.slice(0, int(data.length));
    } else {
      m = data.slice();
      for (let flips = 1 + int(4); flips > 0; flips--) m[int(m.length)] = int(256);
    }
    mutants++;
    compareReader(0, [m], run(() => parseBlendTs(m)), `parseBlend mutant ${k} of ${relative(SAMPLES, file)}`);
  }
}
check(!firstDiff, `${mutants.toLocaleString("en")} cut or changed copies read the same, or fail with the same message${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// The largest sample, timed: the module against the TypeScript on the same bytes.
if (sampleFiles.length > 0) {
  const biggest = sampleFiles.reduce((a, b) => (statSync(b).size > statSync(a).size ? b : a));
  const data = new Uint8Array(readFileSync(biggest));
  const t0 = performance.now();
  const ts = run(() => parseBlendTs(data));
  const t1 = performance.now();
  compareReader(0, [data], ts, `parseBlend ${relative(SAMPLES, biggest)} (timed)`);
  const t2 = performance.now();
  console.log(`     ${relative(SAMPLES, biggest)} (${data.length.toLocaleString("en")} bytes): TypeScript ${Math.round(t1 - t0)} ms, module ${Math.round(t2 - t1)} ms`);
  check(!firstDiff, `the largest sample reads the same${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";

  // Routing: index.ts gives read.ts's result with the module in use and without it.
  const probe = new Uint8Array(readFileSync(sampleFiles[0]!));
  const want = run(() => parseBlendTs(probe));
  const routedOn = run(() => parseBlend(probe));
  const wantMats = run(() => blendMaterialsTs(probe));
  const routedMatsOn = run(() => blendMaterials(probe));
  await wasm.use(null);
  check(!wasm.inUse(), "wasm.use(null) takes the module out");
  const routedOff = run(() => parseBlend(probe));
  const routedMatsOff = run(() => blendMaterials(probe));
  const same = (a: { value: unknown } | { error: string }, b: { value: unknown } | { error: string }): boolean =>
    "value" in a && "value" in b ? !differ(a.value, b.value) : "error" in a && "error" in b && a.error === b.error;
  check(same(routedOn, want) && same(routedMatsOn, wantMats), "index.ts routes parseBlend and blendMaterials to the module when it is in use");
  check(same(routedOff, want) && same(routedMatsOff, wantMats), "index.ts routes parseBlend and blendMaterials to read.ts after wasm.use(null)");
  const uvWant = run(() => blendUvSumsTs(probe));
  check(same(run(() => blendUvSums(probe)), uvWant), "index.ts's blendUvSums gives read.ts's result with the module out");
  await wasm.use(bytes);
}

check(compared > 0, `${compared.toLocaleString("en")} comparisons ran`);
if (handed) console.log(`     ${handed} handed to the TypeScript`);

if (failures) {
  console.log(`\n${failures} FAILED`);
  process.exit(1);
}
console.log("\nall ok");
