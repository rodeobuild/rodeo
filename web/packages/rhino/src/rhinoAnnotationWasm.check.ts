// Checks the annotation batch in rhino.wasm (op 68, rust/src/annotation.rs's jobs_value) against the TypeScript's
// per-kind functions (annotationJobTs: linearShapes, radialShapes, angularShapes, ordinateShapes, leaderShapes with
// displayMmOf), to the bit. Seeded made-up jobs: every kind, named and listed points with keys missing, styles with
// numbers from zero to large, every display index in range and some out of it or fractional, and the file's
// millimetres per unit. Then the timing of a few hundred jobs, and the public samples read whole with the module on
// and off (every object field, compared), when RHINO_SAMPLES points at them. Run from web/:
//   npx tsx packages/rhino/src/rhinoAnnotationWasm.check.ts </dev/null

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import rhino3dm from "rhino3dm";
import { differ } from "@rodeo.build/format";
import { annotationJobArgs, annotationJobTs, ANNOTATION_KIND, type AnnotationJob, type AnnotationKind } from "./rhinoAnnotation.ts";
import { parse3dm } from "./read.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(readFileSync(new URL("../rhino.wasm", import.meta.url)));

// a seeded generator (mulberry32), so every run makes the same jobs
let seed = 20261219;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const CANDIDATE_KEYS = ["defpt", "defpt1", "defpt2", "arrowpt1", "arrowpt2", "dimlinept", "textpt", "basept", "centerpt", "radiuspt", "kneept", "leaderpt", "dimline", "extpt"];

/** a number the drawing might give: zero, small, or spread over a few thousand units */
function num(): number {
  const k = rnd();
  if (k < 0.1) return 0;
  if (k < 0.3) return Math.round(rnd() * 20) / 4;
  return (rnd() - 0.5) * 4000;
}

function point(): { X: number; Y: number } {
  return { X: num(), Y: num() };
}

function job(i: number): AnnotationJob {
  const kinds = Object.keys(ANNOTATION_KIND) as AnnotationKind[];
  const kind = i % 7 === 6 ? "leader" : pick(kinds.filter((k) => k !== "leader"));
  let points: AnnotationJob["points"];
  if (kind === "leader") {
    points = Array.from({ length: Math.floor(rnd() * 5) }, point);
  } else {
    const named: Record<string, { X: number; Y: number } | undefined> = {};
    for (const key of CANDIDATE_KEYS) if (rnd() < 0.8) named[key] = point();
    points = named;
  }
  const a = rnd() * Math.PI * 2;
  const display = rnd() < 0.05 ? 1.5 : rnd() < 0.05 ? 40 : Math.floor(rnd() * 12) - 1;
  return {
    kind,
    points,
    plane: { x: [Math.cos(a), Math.sin(a)], y: [-Math.sin(a), Math.cos(a)] },
    style: {
      arrow: Math.abs(num()) / 100,
      extensionOffset: num() / 50,
      extensionExtension: num() / 50,
      textHeight: Math.abs(num()) / 20,
      textGap: num() / 100,
      leaderArrow: Math.abs(num()) / 100,
      landing: Math.abs(num()) / 30,
      hasLanding: rnd() < 0.5,
      fileMm: pick([1, 304.8, 25.4, 0.001]),
      lengthFactor: pick([1, 0.0254, 25.4, 2]),
    },
    display,
    mm: pick([1, 304.8, 25.4, 0.001]),
    text: pick(["", "<>", "Span <> m", "x", "%<Length>%", "<> mm"]),
  };
}

// ---- the batch against the TypeScript, job by job -------------------------------------------------------------------

const N = 1200;
const jobs = Array.from({ length: N }, (_, i) => job(i));
const expect = jobs.map((j) => annotationJobTs(j));
const got = wasm.strict(68, [jobs.map(annotationJobArgs)]) as unknown[];
const d = differ(got, expect);
check(Array.isArray(got) && got.length === N && d === "", `annotation batch: ${N} seeded jobs (every kind, missing keys, display indexes in and out of range), ${d || "none differ"}`);
const shapes = expect.reduce((n, xs) => n + xs.length, 0);
check(shapes > N, `the jobs make ${shapes} shapes (more than one each)`);

// a job of each kind alone, through the same batch
for (const kind of Object.keys(ANNOTATION_KIND) as AnnotationKind[]) {
  const one = jobs.filter((j) => j.kind === kind).slice(0, 50);
  const dOne = differ(wasm.strict(68, [one.map(annotationJobArgs)]), one.map((j) => annotationJobTs(j)));
  check(dOne === "", `annotation batch, ${kind} alone (${one.length} jobs): ${dOne || "none differ"}`);
}

// a list with no jobs and with one job
check(differ(wasm.strict(68, [[]]), []) === "", "annotation batch: no jobs gives an empty list");
check(differ(wasm.strict(68, [[annotationJobArgs(jobs[0])]]), [expect[0]]) === "", "annotation batch: one job alone");

// ---- timing: a few hundred annotations, the TypeScript against the module ----------------------------------------

const timed = jobs.slice(0, 300);
const best = (f: () => unknown): number => {
  let b = Infinity;
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    f();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
};
const tsMs = best(() => timed.map((j) => annotationJobTs(j)));
const modMs = best(() => wasm.strict(68, [timed.map(annotationJobArgs)]));
console.log(`  300 annotation jobs: TypeScript ${tsMs.toFixed(2)} ms, module (flatten, call and read back) ${modMs.toFixed(2)} ms`);

// ---- whole public files, the module on and off, every object field compared -----------------------------------------

const samples = process.env.RHINO_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/3dm");
function files(dir: string): string[] {
  const out: string[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of names) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (name.toLowerCase().endsWith(".3dm") && statSync(p).size <= 20 * 1024 * 1024) out.push(p);
  }
  return out;
}
const rhino = await rhino3dm();
const found = files(samples);
if (found.length === 0) console.log(`  no public .3dm files at ${samples}: the whole-file comparison is skipped`);
/** the value with each object's source id replaced by its number of first appearance (the same ids, numbered alike) */
function numberSources(x: unknown, ids = new Map<string, number>()): unknown {
  if (Array.isArray(x)) return x.map((v) => numberSources(v, ids));
  if (x === null || typeof x !== "object" || ArrayBuffer.isView(x)) return x;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(x)) {
    if (k === "source" && typeof v === "string") {
      if (!ids.has(v)) ids.set(v, ids.size);
      out[k] = `#${ids.get(v)}`;
    } else out[k] = numberSources(v, ids);
  }
  return out;
}
let read = 0;
// the annotation objects in each file, counted by rhino3dm: how much of the samples the comparison below reads them in
let annotations = 0;
let annotated = 0;
for (const path of found) {
  const f = rhino.File3dm.fromByteArray(new Uint8Array(readFileSync(path)));
  const objs = f.objects();
  let n = 0;
  for (let i = 0; i < objs.count; i++) {
    const g = objs.get(i).geometry();
    if (g instanceof rhino.DimLinear || g instanceof rhino.DimRadial || g instanceof rhino.DimAngular || g instanceof rhino.DimOrdinate || g instanceof rhino.Leader) n++;
  }
  if (n) annotated++;
  annotations += n;
  (f as unknown as { delete(): void }).delete();
}
console.log(`  ${annotations} annotation objects in ${annotated} of ${found.length} public files`);
for (const path of found) {
  const bytes = new Uint8Array(readFileSync(path));
  await wasm.use(readFileSync(new URL("../rhino.wasm", import.meta.url)));
  let withModule: unknown;
  let withoutModule: unknown;
  try {
    withModule = parse3dm(bytes, rhino);
  } catch (e) {
    withModule = `threw: ${String(e).slice(0, 120)}`;
  }
  await wasm.use(null);
  try {
    withoutModule = parse3dm(bytes, rhino);
  } catch (e) {
    withoutModule = `threw: ${String(e).slice(0, 120)}`;
  }
  await wasm.use(readFileSync(new URL("../rhino.wasm", import.meta.url)));
  // an object's source id is a fresh id each time a file is read, so each run's ids are numbered in the order they appear
  const dw = differ(numberSources(withModule), numberSources(withoutModule));
  read++;
  check(dw === "", `whole file ${read} (${bytes.length} bytes), module on against off: ${dw || "every field the same"}`);
}
if (found.length) console.log(`  ${read} public files read whole both ways, ${annotations} annotation objects among them`);

console.log(failures === 0 ? "all annotation batch checks passed" : `${failures} annotation batch check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
