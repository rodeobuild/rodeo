// step.wasm's writers against the TypeScript, to the bit: exportStep (op 50) and exportIges (op 51), the probes of
// bodies.ts (objectBodies op 52, facePlane op 53, closes op 54), the ops giving NO_WASM without the module,
// the invalid-version refusal, and timings on a big model. Made-up models from a seeded generator
// cover every branch of the writers (names with every kind of character, lone surrogates, colours of every kind,
// degenerate and non-finite triangles, empty layers and objects, every version, trimmed or not, dates before 1970), and
// the public STEP and IGES samples under ~/Desktop/openvwx-scratch/version-samples (recursively) are read with the
// package's own readers (STEP_SAMPLES, IGES_SAMPLES; at most SAMPLE_LIMIT files each, default 15).
// Run from web/: npx tsx packages/step/src/stepWriteWasm.check.ts

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { extname, join } from "node:path";
import { differ, HandedToTypeScript, NO_WASM, facesOf } from "@rodeo.build/format";
import { loadOcct } from "@rodeo.build/brep";
import type { MeshFile, MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import type { Model3D } from "@rodeo.build/vwx/scene3d";
import { closes, facePlane, gatherModel, objectBodies } from "./bodies.ts";
import { readIges, readStep } from "./read.ts";
import { exportIgesTs } from "./igesWrite.ts";
import { exportStep, exportStepTs, STEP_VERSIONS, type StepVersion } from "./write.ts";
import { wasm } from "./wasm.ts";

let failed = 0;
let handedOver = 0;
let compared = 0;
const fail = (what: string): void => {
  failed++;
  console.log(`FAIL ${what}`);
};
const same = (what: string, a: unknown, b: unknown): void => {
  compared++;
  const d = differ(a, b);
  if (d) fail(`${what}: ${d}`);
};

/** The module's answer for op, or null when it handed the input to the TypeScript (counted). */
function strict(op: number, input: unknown): unknown | null {
  try {
    return wasm.strict(op, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript || (e instanceof Error && e.message.includes("unpaired surrogate"))) {
      handedOver++;
      return null;
    }
    throw e;
  }
}

// ---- made-up models ------------------------------------------------------------------------------------------------

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type V3 = [number, number, number];

/** A box's 12 triangles, counter-clockwise from outside; `skip` leaves faces out. */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, skip: number[] = []): number[] {
  const c = (i: number): V3 => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  const quads = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  return quads.filter((_, i) => !skip.includes(i)).flatMap(([a, b, d, e]) => [...c(a), ...c(b), ...c(d), ...c(a), ...c(d), ...c(e)]);
}

const NAMES = ["", "Wall", 'A&B <"x\'>', "Ünïcode ✓", "astral 𝒳", "a".repeat(300), "tab\tnew\nline", "back\\slash", "$dollar,(paren);", "Mür"];
const COLOURS = ["#ff0000", "#00FF00", "#123456", "#abc", "red", "", "#zzzzzz", "#808080", "#ffffff", "#0a0B0c"];

/** Random coordinates on a small grid (so corners weld and edges meet), with rare scales, NaN and infinities. */
function coord(r: () => number, weird: boolean): number {
  const k = r();
  if (weird && k < 0.01) return Number.NaN;
  if (weird && k < 0.02) return Number.POSITIVE_INFINITY;
  if (weird && k < 0.03) return 1e21 * (r() - 0.5);
  if (weird && k < 0.05) return (r() - 0.5) * 1e-7;
  return Math.round(r() * 8) * 0.5 + (k < 0.5 ? 0 : 1e-6);
}

/** Triangles of one of the geometry kinds. */
function geometry(r: () => number): number[] {
  const kind = Math.floor(r() * 5);
  const weird = r() < 0.3;
  if (kind === 0) {
    const s = 1 + Math.floor(r() * 4);
    const skip = r() < 0.5 ? [] : [Math.floor(r() * 6)];
    return box(0, 0, 0, s, s * 1.5, s * 0.7, skip);
  }
  if (kind === 1) {
    // a grid of quads, open where it stops
    const n = 1 + Math.floor(r() * 4);
    const m = 1 + Math.floor(r() * 4);
    const z = (x: number, y: number): number => (weird ? coord(r, true) : (x * y) % 3);
    const out: number[] = [];
    for (let i = 0; i < n; i++)
      for (let j = 0; j < m; j++) {
        const p = (x: number, y: number): V3 => [x, y, z(x, y)];
        out.push(...p(i, j), ...p(i + 1, j), ...p(i + 1, j + 1), ...p(i, j), ...p(i + 1, j + 1), ...p(i, j + 1));
      }
    return out;
  }
  if (kind === 2) {
    // a random soup of triangles on a small lattice
    const n = Math.floor(r() * 12);
    const out: number[] = [];
    for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) out.push(coord(r, weird));
    return out;
  }
  if (kind === 3) {
    // degenerate triangles: repeated corners, collinear corners
    return [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 2, 0, 0, 3, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 0, 0, 0, 3, 3, 3, 0, 0, 0, 1, 2, 0];
  }
  // a box, scaled to a random size, the odd face skipped
  const s = 0.5 + r() * 40;
  return box(-s, 0, 0, s, s, s * r(), r() < 0.3 ? [Math.floor(r() * 6)] : []);
}

/** A made-up model: 0 to 3 layers, each of 0 to 3 objects of 0 to 3 pieces. */
function makeModel(seed: number): Model3D {
  const r = rng(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const layers = [];
  const nl = Math.floor(r() * 4);
  for (let l = 0; l < nl; l++) {
    const objects = [];
    const no = Math.floor(r() * 4);
    for (let o = 0; o < no; o++) {
      const pieces = [];
      const np = Math.floor(r() * 4);
      for (let p = 0; p < np; p++) pieces.push({ color: pick(COLOURS), opacity: 1, triangles: new Float32Array(geometry(r)) });
      objects.push({ id: `o${l}.${o}`, name: pick(NAMES), className: "None", pieces });
    }
    layers.push({ id: `L${l}`, name: r() < 0.2 ? "" : pick(NAMES.slice(1)), elevation: 0, objects });
  }
  return { layers } as unknown as Model3D;
}

/** A lone surrogate in a name (the module hands it to the TypeScript). */
function loneSurrogate(seed: number): Model3D {
  const m = makeModel(seed) as unknown as { layers: { objects: { name: string }[] }[] };
  m.layers.push({ name: "L-bad", objects: [{ name: "bad\uD800name", pieces: [{ color: "#ff0000", triangles: new Float32Array(box(0, 0, 0, 1, 1, 1)) }] }] } as never);
  return m as unknown as Model3D;
}

// ---- the checks ----------------------------------------------------------------------------------------------------

const WHEN = [new Date(Date.UTC(2026, 11, 9, 12, 4, 5, 678)), new Date(Date.UTC(1969, 6, 20, 20, 17, 40)), new Date(Date.UTC(2000, 0, 1)), new Date(Date.UTC(9999, 11, 31, 23, 59, 59, 999))];

function compareWriters(what: string, m: Model3D, title: string, now: Date, version: StepVersion, trimmed: boolean): void {
  const gathered = gatherModel(m);
  const ts = exportStepTs(m, trimmed, title, now, version);
  const mod = strict(50, [gathered, trimmed, title, now.getTime(), version]) as { parts: string[]; solids: number; surfaces: number; faces: number } | null;
  if (mod === null) return;
  same(`${what} step ${version} parts`, mod.parts, ts.parts);
  same(`${what} step ${version} counts`, [mod.solids, mod.surfaces, mod.faces], [ts.solids, ts.surfaces, ts.faces]);
}

function compareIges(what: string, m: Model3D, title: string, now: Date, trimmed: boolean): void {
  const gathered = gatherModel(m);
  const ts = exportIgesTs(m, trimmed, title, now);
  // the answer: three counts (u32 little-endian), then the file's bytes
  const mod = strict(51, [gathered, trimmed, title, now.getTime()]) as Uint8Array | null;
  if (mod === null) return;
  const counts = new DataView(mod.buffer, mod.byteOffset, 12);
  same(`${what} iges file`, new TextDecoder("latin1").decode(mod.subarray(12)), ts.text);
  same(`${what} iges counts`, [0, 4, 8].map((k) => counts.getUint32(k, true)), [ts.solids, ts.surfaces, ts.faces]);
}

/** The probes of bodies.ts against the module: objectBodies, facePlane and closes of each object's bodies. */
function compareProbes(what: string, m: Model3D): void {
  for (const layer of m.layers)
    for (const obj of layer.objects) {
      const pieces = obj.pieces.map((p) => ({ color: p.color, triangles: p.triangles }));
      const ts = objectBodies(obj.pieces);
      const mod = strict(52, [pieces]) as { pts: number[][]; bodies: { v: number[]; color: string }[][] } | null;
      if (mod === null) continue;
      same(`${what} objectBodies`, mod, ts);
      for (const body of ts.bodies) {
        same(`${what} closes`, strict(54, [body.map((f) => f.v)]), closes(body));
        for (const f of body) {
          const want = facePlane(f, ts.pts);
          const got = strict(53, [f.v, ts.pts]);
          same(`${what} facePlane`, got === null ? want : got, want);
        }
      }
    }
}

// ---- samples -------------------------------------------------------------------------------------------------------

const SAMPLE_LIMIT = Number(process.env.SAMPLE_LIMIT ?? 15);

function filesUnder(dir: string, exts: string[]): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p, exts));
    else if (exts.includes(extname(name).toLowerCase())) out.push(p);
  }
  return out;
}

/** A read file as the writers take it: each part's faces, fanned into triangles, one layer, one object a part. */
function modelOfFile(file: MeshFile): Model3D {
  // the parts of the tree (a file's shapes are there when it has one), else its flat parts
  const all: { faces: number[][] }[] = [];
  const visit = (n: MeshTreeNode): void => {
    all.push(...n.parts.map((p) => ({ faces: facesOf(p) })));
    for (const g of n.groups) visit(g);
  };
  if (file.tree) visit(file.tree.top);
  if (!all.length) all.push(...file.parts.map((p) => ({ faces: facesOf(p) })));
  const objects = all
    .filter((p) => p.faces.length)
    .map((p, i) => {
      const tris: number[] = [];
      for (const f of p.faces) for (let k = 1; k + 1 < f.length / 3; k++) tris.push(...f.slice(0, 3), ...f.slice(3 * k, 3 * k + 3), ...f.slice(3 * k + 3, 3 * k + 6));
      return { id: `p${i}`, name: `part ${i}`, className: "None", pieces: [{ color: "#808080", opacity: 1, triangles: new Float32Array(tris) }] };
    });
  return { layers: [{ id: "L", name: "Layer", elevation: 0, objects }] } as unknown as Model3D;
}

async function sampleModels(kind: "step" | "iges"): Promise<{ name: string; model: Model3D }[]> {
  const dir = process.env[kind === "step" ? "STEP_SAMPLES" : "IGES_SAMPLES"] ?? join(homedir(), `Desktop/openvwx-scratch/version-samples/${kind}`);
  const files = filesUnder(dir, kind === "step" ? [".stp", ".step", ".p21"] : [".igs", ".iges"]).slice(0, SAMPLE_LIMIT);
  const out: { name: string; model: Model3D }[] = [];
  for (const f of files) {
    try {
      const bytes = new Uint8Array(readFileSync(f));
      const file = kind === "step" ? await readStep(bytes, loadOcct) : await readIges(bytes, loadOcct);
      out.push({ name: f, model: modelOfFile(file) });
    } catch (e) {
      console.log(`skip ${f}: ${(e as Error).message.slice(0, 80)}`);
    }
  }
  return out;
}

// ---- timings -------------------------------------------------------------------------------------------------------

function bigModel(boxes: number): Model3D {
  const r = rng(7);
  const tris: number[] = [];
  for (let i = 0; i < boxes; i++) {
    const x = (i % 100) * 3;
    const y = Math.floor(i / 100) * 3;
    tris.push(...box(x, y, 0, x + 1 + r(), y + 1 + r(), 1 + r() * 2));
  }
  return { layers: [{ id: "L", name: "Big", elevation: 0, objects: [{ id: "o", name: "big", className: "None", pieces: [{ color: "#ff0000", opacity: 1, triangles: new Float32Array(tris) }] }] }] } as unknown as Model3D;
}

function time(f: () => unknown, runs = 2): number {
  let best = Infinity;
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    f();
    best = Math.min(best, performance.now() - t);
  }
  return best;
}

// ---- main ----------------------------------------------------------------------------------------------------------

await wasm.use(readFileSync(new URL("../step.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("step.wasm did not load");

// the refusal of another version, as before
try {
  exportStep(makeModel(1), false, "x", WHEN[0], "ap999" as StepVersion);
  fail("an unknown version was written");
} catch (e) {
  same("unknown version", (e as Error).message, "Rodeo doesn't write STEP ap999 (it writes ap203, ap214, ap242)");
}

const MODELS = Number(process.env.MODELS ?? 120);
for (let seed = 1; seed <= MODELS; seed++) {
  const m = makeModel(seed);
  const now = WHEN[seed % WHEN.length];
  const title = seed % 5 === 0 ? "" : seed % 7 === 0 ? "Title & <x>" : `drawing ${seed}`;
  for (const version of STEP_VERSIONS) for (const trimmed of [false, true]) compareWriters(`seed ${seed}`, m, title, now, version, trimmed);
  for (const trimmed of [false, true]) compareIges(`seed ${seed}`, m, title, now, trimmed);
  if (seed <= 40) compareProbes(`seed ${seed}`, m);
}
// the lone surrogate goes to the TypeScript: the module hands it over
compareWriters("lone surrogate", loneSurrogate(3), "t", WHEN[0], "ap214", false);
console.log(`made-up models: ${MODELS}, comparisons so far ${compared}, handed to the TypeScript ${handedOver}`);

// without the module, its ops give NO_WASM
await wasm.use(null);
same("no module returns NO_WASM", wasm.call(50, []), NO_WASM);
await wasm.use(readFileSync(new URL("../step.wasm", import.meta.url)));

// the public samples, read with the package's readers
const steps = await sampleModels("step");
const igess = await sampleModels("iges");
for (const s of steps) {
  for (const version of ["ap214", "ap242"] as const) compareWriters(s.name, s.model, "sample", WHEN[2], version, false);
  compareWriters(s.name, s.model, "sample", WHEN[2], "ap203", true);
  compareProbes(s.name, s.model);
}
for (const s of igess) {
  compareIges(s.name, s.model, "sample", WHEN[2], false);
  compareIges(s.name, s.model, "sample", WHEN[2], true);
  compareProbes(s.name, s.model);
}
console.log(`samples: ${steps.length} STEP, ${igess.length} IGES; comparisons ${compared}, handed to the TypeScript ${handedOver}`);

// timings: the biggest sample and a big made-up model, warm, the gathering and the copy in and out included
const big = bigModel(Number(process.env.BIG_BOXES ?? 8000));
const bigTris = big.layers[0].objects[0].pieces[0].triangles.length / 9;
console.log(`big model: ${bigTris} triangles`);
/** op 50 as a routed exportStep would call it: the gathering, the copy in and out, and the text joined. */
const stepModule = (m: Model3D, title: string, now: Date): number => (wasm.strict(50, [gatherModel(m), false, title, now.getTime(), "ap214"]) as { parts: string[] }).parts.join("").length;
const stepTs = time(() => exportStepTs(big, false, "big", WHEN[0], "ap214").text.length);
const stepRs = time(() => stepModule(big, "big", WHEN[0]));
console.log(`time exportStep ${stepRs.toFixed(0)} ms in Rust (op 50, gathering included), ${stepTs.toFixed(0)} ms in TypeScript (ap214, big model)`);
const igesGathered = gatherModel(big);
const igesTs = time(() => exportIgesTs(big, false, "big", WHEN[0]).text.length);
const igesRs = time(() => (wasm.strict(51, [igesGathered, false, "big", WHEN[0].getTime()]) as Uint8Array).length);
console.log(`time exportIges ${igesRs.toFixed(0)} ms in Rust (module op 51, gathering excluded), ${igesTs.toFixed(0)} ms in TypeScript (big model)`);
if (steps.length) {
  const largest = steps.reduce((a, b) => (JSON.stringify(a.model).length >= JSON.stringify(b.model).length ? a : b));
  const lt = time(() => exportStepTs(largest.model, false, "s", WHEN[2], "ap214").text.length);
  const lr = time(() => stepModule(largest.model, "s", WHEN[2]));
  console.log(`time exportStep on the largest STEP sample (${largest.name}): ${lr.toFixed(0)} ms in Rust, ${lt.toFixed(0)} ms in TypeScript`);
}

console.log(failed ? `FAIL ${failed} of ${compared} comparisons` : `ok ${compared} comparisons, all to the bit (${handedOver} handed to the TypeScript)`);
if (failed) process.exit(1);
