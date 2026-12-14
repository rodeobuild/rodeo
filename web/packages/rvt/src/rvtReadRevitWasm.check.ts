// Checks readRevit's operation 41 (rust/src/file.rs, on the five streams rvt.ts hands over) and the name tests (ops 62, 63)
// against the TypeScript (rvt.ts's readRevitTs): the same values to the bit, or the same error. The routed readRevit is
// compared as the program calls it, with the module warm (a fallback to the TypeScript is a failure here).
// On the public samples under RVT_SAMPLES (default ~/Desktop/openvwx-scratch/version-samples/rvt and rvt-flat, recursively),
// whole, cut short and with 64 bytes changed, and on made-up buffers (seeded). RVT_SAMPLE_STRIDE reads every nth sample
// (default 6, so the run fits 120 s), RVT_SAMPLE_FROM/RVT_SAMPLE_TO read a slice of the sorted list (for a full run in parts),
// RVT_WASM_ROUNDS sets the made-up rounds. Run from web/:
//   npx tsx packages/rvt/src/rvtReadRevitWasm.check.ts </dev/null
// The timings at the end: readRevit's module (warm) against the TypeScript on the largest family, the largest project and a
// 6 MB project, best of three.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { differ, HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { isRevitModelName, isRevitName, readRevit, readRevitTs, revitFileTs, revitStreamsOf, type RevitStreams } from "./rvt.ts";
import { revitInputOf, WARM_FAMILY, WARM_PROJECT } from "./warm.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
let compared = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const wasmBytes = readFileSync(new URL("../rvt.wasm", import.meta.url));
await wasm.use(wasmBytes);
check(wasm.inUse(), `rvt.wasm starts (${wasmBytes.length.toLocaleString("en")} bytes)`);
// the warm-up's calls, run here once as the editor's warm-up runs them (markWarm): op 41 is then warm, so readRevit routes to it
wasm.strict(41, revitInputOf(WARM_FAMILY, "Warm.rfa"));
wasm.strict(41, revitInputOf(WARM_PROJECT, "Warm.rvt"));
check(wasm.warm(41), "readRevit's op 41 is warm after the warm-up's calls");

/** A result or an error as a plain value; a trap is its own kind. */
function run(f: () => unknown): { value?: unknown; error?: string; trap?: string } {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof HandedToTypeScript) throw e;
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e as Error).message };
  }
}

/** A value with its typed arrays as plain arrays, so a module's Uint8Array and a TypeScript one compare by their values. */
function plain(x: unknown): unknown {
  if (ArrayBuffer.isView(x)) return Array.from(x as unknown as ArrayLike<number>);
  if (Array.isArray(x)) return x.map(plain);
  if (x !== null && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, plain(v)]));
  return x;
}

let shown = 0;
function record(label: string, got: unknown, want: unknown, loose = false): void {
  compared++;
  const d = loose ? differ(plain(got), plain(want)) : differ(got, want);
  if (d) {
    failures++;
    if (shown++ < 40) console.log(`FAIL ${label}: ${d}`);
  }
}

/** A probe: operation 41 straight from the module on the streams, against the TypeScript function. */
function probe(label: string, ts: () => unknown, op: number, input: unknown[]): void {
  const want = run(ts);
  try {
    record(label, run(() => wasm.strict(op, input)), want, true);
  } catch (e) {
    if (!(e instanceof HandedToTypeScript)) throw e;
    handed++;
  }
}

/** A routed call, as the program makes it (module warm): no NO_WASM, and the TypeScript's value. */
function routed(label: string, routedFn: () => unknown, tsFn: () => unknown): void {
  const original = wasm.call;
  let fellBack = false;
  wasm.call = (op: number, input: unknown) => {
    const v = original.call(wasm, op, input);
    if (v === NO_WASM) fellBack = true;
    return v;
  };
  try {
    record(label, run(routedFn), run(tsFn), true);
  } finally {
    wasm.call = original;
  }
  if (fellBack) {
    failures++;
    console.log(`FAIL ${label}: the module gave NO_WASM`);
  }
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const randInt = (r: () => number, lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));

/**
 * readRevit on one buffer, three ways: operation 41 straight from the module on the five streams (a buffer that isn't a
 * Revit file throws in the TypeScript first, so readRevit's error is compared instead), and readRevit as the program
 * calls it (routed).
 */
function revitCase(label: string, bytes: Uint8Array, name: string): void {
  let streams: RevitStreams | null = null;
  try {
    streams = revitStreamsOf(bytes);
  } catch {
    streams = null;
  }
  if (streams === null) {
    record(`${label} (not Revit)`, run(() => readRevit(bytes, name)), run(() => readRevitTs(bytes, name)), true);
    return;
  }
  probe(`${label} (op 41)`, () => readRevitTs(bytes, name), 41, revitInputOf(streams, name));
  routed(`${label} (readRevit)`, () => readRevit(bytes, name), () => readRevitTs(bytes, name));
}

// ---- the public samples -------------------------------------------------------------------------------------------------

const sampleRoots = process.env.RVT_SAMPLES ? [process.env.RVT_SAMPLES] : ["rvt", "rvt-flat"].map((d) => join(homedir(), "Desktop/openvwx-scratch/version-samples", d));
const samples: string[] = [];
function walk(dir: string): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(rvt|rfa|rte|rft)$/i.test(name)) samples.push(p);
  }
}
for (const root of sampleRoots) walk(root);
samples.sort();
const stride = Math.max(1, Number(process.env.RVT_SAMPLE_STRIDE ?? 6));
const from = Number(process.env.RVT_SAMPLE_FROM ?? 0);
const to = Number(process.env.RVT_SAMPLE_TO ?? samples.length);
const chosen = samples.slice(from, to).filter((_, i) => i % stride === 0);
console.log(`samples: ${samples.length} Revit files, reading ${chosen.length} (every ${stride}th of ${from} to ${to})`);

let largest = { path: "", bytes: new Uint8Array(0) };
let largestFamily = { path: "", bytes: new Uint8Array(0) };
let sixMb = { path: "", bytes: new Uint8Array(0) };
for (const path of chosen) {
  const bytes = new Uint8Array(readFileSync(path));
  const name = basename(path);
  if (bytes.length > largest.bytes.length) largest = { path, bytes };
  if (/\.rfa$/i.test(name) && bytes.length > largestFamily.bytes.length) largestFamily = { path, bytes };
  if (Math.abs(bytes.length - 6.3e6) < Math.abs(sixMb.bytes.length - 6.3e6) || sixMb.bytes.length === 0) sixMb = { path, bytes };
  revitCase(`readRevit ${path}`, bytes, name);
  const r = rng(bytes.length ^ 0x2b);
  const cut = bytes.slice(0, randInt(r, 0, bytes.length));
  const changed = bytes.slice();
  for (let k = 0; k < 64; k++) changed[randInt(r, 0, changed.length - 1)] = randInt(r, 0, 255);
  revitCase(`readRevit cut ${path}`, cut, name);
  revitCase(`readRevit changed ${path}`, changed, name);
}
check(true, `public samples: ${chosen.length} read whole, cut and changed`);

// ---- made-up buffers, seeded ----------------------------------------------------------------------------------------------

const SIG = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
{
  const r = rng(0x4e5a11);
  const rounds = Number(process.env.RVT_WASM_ROUNDS ?? 200);
  for (let i = 0; i < rounds; i++) {
    const b = new Uint8Array(randInt(r, 0, 3000));
    for (let k = 0; k < b.length; k++) b[k] = r() < 0.7 ? 0 : randInt(r, 0, 255);
    if (i % 3 === 0 && b.length >= 8) b.set(SIG);
    const name = pick(r, ["x.rvt", "x.rfa", "", "Project.RVT", "a.txt"]);
    revitCase(`readRevit made-up ${i}`, b, name);
  }
  // the TypeScript's own streams, as made up: a family and a project whose streams the module reads, with one changed
  // (a damaged BasicFileInfo, a short PartAtom, a bad zip, a TransmissionData with no XML)
  const variants: [string, RevitStreams][] = [
    ["warm family", WARM_FAMILY],
    ["warm project", WARM_PROJECT],
    ["family, no basic", { ...WARM_FAMILY, basic: null }],
    ["project, no zip", { ...WARM_PROJECT, projectInfo: null }],
    ["project, zip cut", { ...WARM_PROJECT, projectInfo: WARM_PROJECT.projectInfo?.subarray(0, 60) ?? null }],
    ["family, empty atom", { ...WARM_FAMILY, partAtom: new Uint8Array(0) }],
    ["transmission cut", { ...WARM_FAMILY, transmission: WARM_FAMILY.transmission?.subarray(0, 9) ?? null }],
    ["preview cut", { ...WARM_PROJECT, preview: WARM_PROJECT.preview?.subarray(0, 40) ?? null }],
  ];
  for (const [what, s] of variants) {
    for (const name of ["Warm.rfa", "Warm.rvt", "Warm.rte", "Warm.rft", "Warm"]) {
      probe(`variant ${what} as ${name}`, () => revitFileTs(s, name), 41, revitInputOf(s, name));
    }
  }
}
check(true, "made-up streams: the module answers as the TypeScript does");

// the name tests (ops 62, 63)
{
  const r = rng(0x9a3e);
  const NAME_CHARS = [..."abcXYZ019 .-_é"];
  for (let i = 0; i < 300; i++) {
    const s = Array.from({ length: randInt(r, 0, 12) }, () => pick(r, NAME_CHARS)).join("") + pick(r, [".rvt", ".RVT", ".rfa", ".rte", ".rft", "", ".rvtx", ".rvt "]);
    probe(`isRevitName ${JSON.stringify(s)}`, () => isRevitName(s), 62, [s]);
    probe(`isRevitModelName ${JSON.stringify(s)}`, () => isRevitModelName(s), 63, [s]);
  }
}
check(true, "name tests: 300 made-up names");

console.log(`${compared.toLocaleString("en")} comparisons, ${handed} handed to the TypeScript, ${failures} failures`);

// ---- timing: readRevit as the program calls it (module warm) against the TypeScript, best of three --------------------

function best(f: () => unknown): number {
  let t = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    f();
    t = Math.min(t, performance.now() - t0);
  }
  return t;
}
for (const [what, { path, bytes }] of [
  ["largest family", largestFamily],
  ["6 MB project", sixMb],
  ["largest project", largest],
] as const) {
  if (!bytes.length) continue;
  const name = basename(path);
  const ts = best(() => readRevitTs(bytes, name));
  const mod = best(() => readRevit(bytes, name));
  console.log(`timing ${what} ${name} (${bytes.length.toLocaleString("en")} bytes): module ${mod.toFixed(2)} ms, TypeScript ${ts.toFixed(2)} ms`);
}

if (failures) process.exitCode = 1;
console.log(failures === 0 ? "ok: readRevit and the name tests agree with the TypeScript" : `${failures} failures`);
