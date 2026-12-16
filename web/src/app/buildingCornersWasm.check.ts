// Checks cornersOf in the module (vwx op 1094, packages/vwx/rust/src/building_corners.rs) against the TypeScript
// (packages/vwx/src/buildingCorners.ts, cornersOfTs), to the bit (differ: numbers by Object.is). Run from web/:
//   node --expose-gc --import tsx src/app/buildingCornersWasm.check.ts
// Parts: (1) every element of both Revit samples (dosymep 2025, omar-studio-34), read as the import reads them: each
// element that the write compares, its own frame and its turned and mirrored frames (a quarter turn each, and mirrored),
// by cornersInBatches and cornersOfBatch against cornersOfTs; (2) made-up jobs, seeded: corners on a grid (collinear,
// duplicated, -0), faces of 0 to 2 numbers and of a length not a multiple of 3, empty bodies and frames, turns of every
// kind, and large coordinates; every job alone and in batches, strict, so a hand-over to the TypeScript is counted (and
// must come only where the input is not finite); (3) timings, the module against the TypeScript on both samples' own frames.
// A trap, a difference, or a hand-over where the module should answer counts as a failure.

import { flatFaces, facesOf } from "@rodeo.build/format";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { wasm } from "@rodeo.build/vwx/wasm";
import { cornersInBatches, cornersOfBatch, cornersOfModule, cornersOfTs, type CornerJob, type CornerOut } from "@rodeo.build/vwx/buildingCorners";
import type { Body, BuildingModel } from "@rodeo.build/vwx/building";
import { readWith } from "@rodeo.build/rvt/rvtModel";
import { revitBuilding } from "@rodeo.build/rvt/rvtBuilding";
import { revitGrids, revitLevels } from "./revitImport.ts";

await wasm.use(readFileSync(new URL("../../packages/vwx/vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

let failures = 0;
let compared = 0;
let handed = 0;
const fail = (msg: string) => {
  failures++;
  if (failures <= 20) console.log("FAIL", msg);
};

/**
 * The module's answers against the TypeScript's as the editor reads them: each frame by differ, each body's corners
 * number by number (Object.is, the length first). Nothing is converted: the module's corners are views on its buffer
 * (Float64Array) and TypeScript's are number lists, and the check says so rather than making both plain arrays.
 */
function differOuts(got: readonly CornerOut[], want: readonly CornerOut[]): string {
  if (got.length !== want.length) return `${got.length} answers against ${want.length}`;
  for (let i = 0; i < got.length; i++) {
    const d = differ(got[i]!.frame, want[i]!.frame, `answer ${i} frame`);
    if (d) return d;
    const [g, w] = [got[i]!.corners, want[i]!.corners];
    if (g.length !== w.length) return `answer ${i}: ${g.length} bodies against ${w.length}`;
    for (let b = 0; b < g.length; b++) {
      if (g[b]!.length !== w[b]!.length) return `answer ${i} body ${b}: ${g[b]!.length} numbers against ${w[b]!.length}`;
      for (let k = 0; k < g[b]!.length; k++) if (!Object.is(g[b]![k], w[b]![k])) return `answer ${i} body ${b} number ${k}: ${g[b]![k]} is not ${w[b]![k]}`;
    }
  }
  return "";
}

/** Compares the module (strict: a hand-over is counted) with the TypeScript on these jobs; `label` names them. */
function compareJobs(label: string, jobs: CornerJob[]): void {
  const want = jobs.map((j) => cornersOfTs(j.bodies, j.frame));
  let got: CornerOut[] | typeof NO_WASM;
  try {
    got = cornersOfModule(jobs, true);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    fail(`${label}: ${(e as Error).message}`);
    return;
  }
  if (got === NO_WASM) {
    handed++;
    return;
  }
  compared++;
  const diff = differOuts(got, want);
  if (diff !== "") fail(`${label}: ${diff}`);
}

/** The element list the import compares (buildingWrite's items), and the ones it does (every one with a type and a placement). */
function readyJobs(model: BuildingModel): CornerJob[] {
  const items = [...model.openings.filter((o) => o.bodies.some((b) => facesOf(b).length)), ...model.objects];
  const ready = items.filter((item) => Boolean(item.typeKey && item.placement && item.bodies.length && !item.bodies.some((b) => b.box || !facesOf(b).length)));
  return ready.map((item) => ({ bodies: item.bodies, frame: { ...item.placement!, mirror: false } }));
}

/** The frames an element is compared in: its own, a quarter turn at a time, and each of those mirrored. */
function framesAround(job: CornerJob): CornerJob[] {
  const { at, turn } = job.frame;
  const out: CornerJob[] = [];
  for (const mirror of [false, true]) for (let k = 0; k < 4; k++) out.push({ bodies: job.bodies, frame: { at, turn: turn + (k * Math.PI) / 2, mirror } });
  return out;
}

async function revitModel(file: string): Promise<BuildingModel> {
  const rvt = await import("../../vendor/rvt-rs/rvt.js");
  rvt.initSync({ module: readFileSync(new URL("../../vendor/rvt-rs/rvt_bg.wasm", import.meta.url)) });
  const bytes = new Uint8Array(readFileSync(file));
  const name = file.split("/").pop()!;
  const read = readWith(rvt, bytes);
  const grids = revitGrids(rvt, bytes);
  const levels = read.model.building_storeys.length ? undefined : revitLevels(rvt, bytes);
  return revitBuilding(read, name, grids, levels, () => rvt.modelToIfcStep(read.model));
}

const samples = [
  join(homedir(), "Desktop/openvwx-scratch/version-samples/rvt/2025/dosymep_rac_basic_sample_project.rvt"),
  join(homedir(), "Desktop/openvwx-scratch/version-samples/rvt/found-2026-12-07b/omar-studio-34.rvt"),
];

// (1) the Revit samples
const sampleJobs: CornerJob[][] = [];
for (const file of samples) {
  const jobs = readyJobs(await revitModel(file));
  sampleJobs.push(jobs);
  const name = file.split("/").pop()!;
  // the batch as the import runs it (runs of cornersInBatches), against the TypeScript, element by element
  const runs = [...cornersInBatches(jobs)];
  const want = jobs.map((j) => cornersOfTs(j.bodies, j.frame));
  compared += jobs.length;
  if (runs.length !== jobs.length) fail(`${name}: ${runs.length} answers for ${jobs.length} elements`);
  const diff = differOuts(runs, want);
  if (diff !== "") fail(`${name} own frames: ${diff}`);
  // every element's turned and mirrored frames, routed (cornersOfBatch) and strict
  let turned = 0;
  for (const job of jobs)
    for (const f of framesAround(job)) {
      turned++;
      compareJobs(`${name} turned ${f.frame.turn} mirror ${f.frame.mirror}`, [f]);
    }
  console.log(`ok   ${name}: ${jobs.length} elements, own frames in runs, ${turned} turned frames`);
}

// (2) made-up jobs
let seed = 12345;
const rnd = (): number => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32);
const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!;
const coord = (): number => pick([0, 1, 2, 500, -500, 1500.5, 2.25, -0, 3000, 2999.9999, 0.49999999999999994, -65536, 65535.5, 70000, 1e9]);
const turns = [0, Math.PI / 2, Math.PI, -0, 1e6, 0.7, -2.1, Math.PI / 4];
function makeBody(): Body {
  const nf = pick([0, 1, 2, 3, 4, 6, 7]);
  const faces: number[][] = [];
  for (let f = 0; f < nf; f++) {
    const len = pick([0, 1, 2, 3, 4, 5, 6, 9, 12, 13, 18, 30]);
    const face: number[] = [];
    for (let k = 0; k < len; k++) face.push(coord());
    faces.push(face);
  }
  return { ...flatFaces(faces) };
}
function makeJob(finite: boolean): CornerJob {
  const nb = pick([1, 1, 2, 3]);
  const bodies: Body[] = [];
  for (let b = 0; b < nb; b++) bodies.push(makeBody());
  // a finite job has at least one point (no points leaves the box's corner at infinity: the hand-over case)
  if (finite && !bodies.some((b) => facesOf(b).some((f) => f.length >= 3))) bodies[0] = { ...flatFaces([...facesOf(bodies[0]!), [coord(), coord(), coord()]]) };
  const at = { x: finite ? pick([0, 100, -0, 1000.5, 2999.5]) : pick([0, 100, 1e300]), y: pick([0, -0, 200, 3.5]), z: pick([0, 450, -250]) };
  return { bodies, frame: { at, turn: pick(turns), mirror: rnd() < 0.5 } };
}
// finite jobs: the module answers them all (no hand-over); each alone, then in batches
const finiteJobs: CornerJob[] = [];
for (let i = 0; i < 600; i++) finiteJobs.push(makeJob(true));
const handedBeforeFinite = handed;
for (const j of finiteJobs) compareJobs("made-up finite job", [j]);
for (let i = 0; i < finiteJobs.length; i += 50) compareJobs(`made-up finite batch ${i}`, finiteJobs.slice(i, i + 50));
const finiteHanded = handed - handedBeforeFinite;
if (finiteHanded !== 0) fail(`${finiteHanded} finite made-up jobs handed to the TypeScript`);
if (handedBeforeFinite !== 0) fail(`${handedBeforeFinite} Revit element frames handed to the TypeScript`);
// the empty cases: no bodies, bodies with no points, a frame at zero (all hand over; the routed answer is the TypeScript's)
const empties: CornerJob[] = [
  { bodies: [], frame: { at: { x: 0, y: 0, z: 0 }, turn: 0, mirror: false } },
  { bodies: [{ ...flatFaces([])}], frame: { at: { x: 0, y: 0, z: 0 }, turn: 0, mirror: false } },
  { bodies: [{ ...flatFaces([[1, 2]])}], frame: { at: { x: 0, y: 0, z: 0 }, turn: 0, mirror: false } },
  { bodies: [{ ...flatFaces([[0, 0, 0, 0, 0, 0, 0, 0, 0]])}], frame: { at: { x: 0, y: 0, z: 0 }, turn: 0, mirror: true } },
  { bodies: [{ ...flatFaces([[5, 5, 5]])}], frame: { at: { x: 5, y: 5, z: 5 }, turn: 0, mirror: false } },
  { bodies: [{ ...flatFaces([[1, 0, 0, 2, 0, 0, 3, 0, 0, 1, 0, 0]])}], frame: { at: { x: 0, y: 0, z: 0 }, turn: 0, mirror: false } },
  { bodies: [{ ...flatFaces([[1, 1, 1, 2, 2, 2, 3, 3, 3, 1, 1, 1]])}], frame: { at: { x: 0, y: 0, z: 0 }, turn: 0.3, mirror: false } },
];
for (const j of empties) compareJobs("empty", [j]);
// the routed answer (module or its hand-over) is the TypeScript's for every kind of job, the non-finite ones too
const mixed: CornerJob[] = [...empties, ...finiteJobs.slice(0, 40), ...[1e300, NaN, Infinity].map((x) => ({ bodies: [{ ...flatFaces([[x, 0, 0, 1, 2, 3, 4, 5, 6]])}], frame: { at: { x: 0, y: 0, z: 0 }, turn: 0, mirror: false } }))];
const routed = cornersOfBatch(mixed);
const wantMixed = mixed.map((j) => cornersOfTs(j.bodies, j.frame));
compared++;
const dMixed = differOuts(routed, wantMixed);
if (dMixed !== "") fail(`routed mixed batch: ${dMixed}`);
console.log(`ok   made-up: ${compared} compared, ${handed} handed to the TypeScript (the empty and non-finite ones)`);

// (3) timings: own frames of both samples, the module (warm) against the TypeScript, each best of 3
const time = (f: () => unknown): number => {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    f();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
};
for (let s = 0; s < samples.length; s++) {
  const jobs = sampleJobs[s]!;
  const ts = time(() => jobs.map((j) => cornersOfTs(j.bodies, j.frame)));
  const mod = time(() => [...cornersInBatches(jobs)]);
  console.log(`time ${samples[s]!.split("/").pop()}: TypeScript ${ts.toFixed(0)} ms, module (runs) ${mod.toFixed(0)} ms`);
}

console.log(failures === 0 ? `ok   buildingCorners wasm: ${compared} compared` : `FAIL buildingCorners wasm: ${failures} failures`);
if (failures) process.exit(1);
